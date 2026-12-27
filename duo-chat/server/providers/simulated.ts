import type { ConnectStep, ProviderId } from '../../shared/types.ts';
import { PROVIDER_LABEL, otherProvider } from '../../shared/types.ts';
import type { Store } from '../store.ts';
import { ProviderError, type AccountStatus, type CatalogModel, type DisconnectResult, type ProviderAdapter, type ProviderEvent, type StreamRequest } from './types.ts';

export interface SimulatedOptions {
  delayMs?: number;
  /** Ersetzt den Text. Darf werfen, um Ausfälle nachzustellen. */
  reply?: (req: StreamRequest) => string | Promise<string>;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

const quote = (text: string, max = 90) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

/** Anbieter ohne Netz. Legt eine Pseudo-Berechtigung verschlüsselt ab, damit Trennen und Neustart prüfbar sind. */
export class SimulatedAdapter implements ProviderAdapter {
  readonly id: ProviderId;
  readonly simulated = true;
  readonly needsTerms = false;
  private readonly store: Store;
  private readonly options: SimulatedOptions;

  constructor(id: ProviderId, store: Store, options: SimulatedOptions = {}) {
    this.id = id;
    this.store = store;
    this.options = options;
  }

  async status(): Promise<AccountStatus> {
    const connected = this.store.loadCredential(this.id) !== null;
    return {
      state: connected ? 'connected' : 'disconnected',
      label: connected ? 'Simuliertes Konto' : null,
      text: connected ? 'Simulation, kein echtes Konto.' : 'Nicht verbunden.',
      release: connected
        ? { state: 'granted', text: 'Simulation. Es geht nichts an einen Anbieter.' }
        : { state: 'unknown', text: 'Erst nach der Anmeldung prüfbar.' },
    };
  }

  async listModels(): Promise<CatalogModel[]> {
    return [
      { id: `simulation-${this.id}-1`, label: this.id === 'openai' ? 'Astra' : 'Opus', description: 'Beispieltext, kein echtes Modell', efforts: ['low', 'medium', 'high'] },
      { id: `simulation-${this.id}-2`, label: this.id === 'openai' ? 'GPT' : 'Sonnet', description: 'Beispieltext, ohne Denkstufen', efforts: [] },
    ];
  }

  async connect(onConnected: () => void): Promise<ConnectStep> {
    this.store.saveCredential(this.id, { simulated: true });
    onConnected();
    return { kind: 'done' };
  }

  async disconnect(): Promise<DisconnectResult> {
    this.store.deleteCredential(this.id);
    return { revoked: true, text: 'Simulierte Verbindung gelöscht.' };
  }

  async *stream(req: StreamRequest): AsyncIterable<ProviderEvent> {
    const text = this.options.reply ? await this.options.reply(req) : this.demoText(req);
    const delay = this.options.delayMs ?? 45;
    for (const word of text.match(/\S+\s*/g) ?? []) {
      if (delay) await wait(delay, req.signal);
      else req.signal.throwIfAborted();
      yield { type: 'text', delta: word };
    }
    yield { type: 'done', model: req.model };
  }

  private demoText({ meta }: StreamRequest): string {
    const other = PROVIDER_LABEL[otherProvider(this.id)];
    if (meta.stepKey === 'r1:A' && meta.attempt === 1) {
      if (meta.task.includes('[ausfall]')) throw new ProviderError('network', 'Simulierter Ausfall der Verbindung.');
      if (meta.task.includes('[limit]')) throw new ProviderError('rate_limit', 'Simuliertes Nutzungslimit erreicht.', Date.now() + 60_000);
    }
    const added = meta.additions.length ? ` Deine Ergänzung „${quote(meta.additions.at(-1)!, 60)}“ ist berücksichtigt.` : '';
    const reference = meta.lastText ? `„${quote(meta.lastText)}“` : 'deinen Punkt';
    switch (meta.kind) {
      case 'opening':
        return meta.stepKey === 'open:A'
          ? `Mein erster Ansatz für „${quote(meta.task, 60)}“: Wir klären zuerst das Ziel und bauen darauf auf. ${other}, welches Kriterium soll bei der Entscheidung am schwersten wiegen?`
          : `Entscheidend könnte sein, wie viel Zeit überhaupt zur Verfügung steht. Ich nehme an, dass sie knapp ist. Stimmt das?`;
      case 'turn':
        return `${other}, ich greife ${reference} auf.${added} Ich ergänze eine Bedingung: Das Ergebnis muss sich ohne Vorwissen umsetzen lassen. Das ist eine Vermutung, prüfen ließe sie sich mit einem kurzen Probelauf.`;
      case 'final':
        return `**Beispielergebnis aus der Simulation**\n\n1. Ziel festlegen\n2. Wichtigstes Kriterium zuerst prüfen\n3. Kurzen Probelauf machen\n\n${added.trim()} Offen bleibt, wie viel Zeit zur Verfügung steht. Für eine echte Antwort verbinde deine Konten.`;
      default:
        return `Das ist eine simulierte Einzelantwort auf „${quote(meta.task, 60)}“. Für eine echte Antwort verbinde dein Konto.`;
    }
  }
}
