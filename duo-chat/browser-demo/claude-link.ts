import type { ConnectStep, ProviderId } from '../shared/types.ts';
import { sameModel } from '../server/connections.ts';
import type { Store } from '../server/store.ts';
import { SimulatedAdapter } from '../server/providers/simulated.ts';
import { ProviderError, type AccountStatus, type CatalogModel, type DisconnectResult, type ProviderAdapter, type ProviderEvent, type StreamRequest } from '../server/providers/types.ts';

// Offizielle Funktion von claude.ai-Seiten: fragt Claude über das Konto des Betrachters, nach dessen Zustimmung.
interface SampleResult { text: string; truncated: boolean; modelApplied?: string }
type Sample = (input: { role: 'user'; content: string }[], options: {
  onText?: (u: { delta: string }) => void; signal?: AbortSignal; cache: false; model?: string; effort?: string;
}) => Promise<SampleResult>;
declare global { interface Window { claude?: { use(name: string): Promise<unknown> } } }

/** Modelle kommen aus dem Bauschritt (DUO_CLAUDE_MODELS), nicht aus dem Quelltext. Der Link kennt nur drei Stufen. */
declare const __LINK_MODELS__: CatalogModel[];
const EFFORTS = ['low', 'medium', 'high'];
export const AUTO_MODEL = 'claude-auto';
export const LINK_MODELS: CatalogModel[] = [
  ...__LINK_MODELS__.map((m) => ({ ...m, efforts: m.efforts.filter((e) => EFFORTS.includes(e)) })),
  { id: AUTO_MODEL, label: 'Automatisch', description: 'Claude wählt das Modell selbst', efforts: [] },
];

export function readSampleError(e: { code?: string; reason?: string } | null): ProviderError {
  switch (e?.code) {
    case 'not_granted': return new ProviderError('not_approved', 'Du hast Claude für diese Seite nicht erlaubt. Lade die Seite neu und melde dich noch einmal an.');
    case 'session_expired': return new ProviderError('auth', 'Deine Claude-Anmeldung ist abgelaufen. Melde dich bei Claude neu an.');
    case 'rate_limited': return e.reason === 'usage_limit'
      ? new ProviderError('rate_limit', 'Dein Claude-Nutzungslimit ist erreicht.')
      : new ProviderError('provider', 'Gerade gab es zu viele Anfragen. Versuche es gleich noch einmal.');
    case 'sampling_disabled': case 'not_declared': case 'capability_disabled': case 'capability_removed':
      return new ProviderError('not_approved', 'Claude steht für dein Konto auf dieser Seite nicht zur Verfügung.');
    case 'prompt_too_large': return new ProviderError('context_too_long', 'Der Text ist zu lang für eine Anfrage.');
    case 'refused': return new ProviderError('provider', 'Claude hat diese Anfrage abgelehnt.');
    default: return new ProviderError('network', 'Claude hat die Antwort nicht abgeschlossen.');
  }
}

/** Spielt Beispiele ab, bis Claude verknüpft ist. Danach antwortet Claude echt und ChatGPT ist aus. */
export class LinkAdapter implements ProviderAdapter {
  readonly id: ProviderId;
  readonly needsTerms = false;
  private readonly store: Store;
  private readonly example: SimulatedAdapter;

  constructor(id: ProviderId, store: Store) {
    this.id = id;
    this.store = store;
    this.example = new SimulatedAdapter(id, store);
  }

  private get linked() { return this.store.getMeta('claude_linked') === '1'; }
  get simulated() { return !this.linked; }

  async status(): Promise<AccountStatus> {
    if (!this.linked) return this.example.status();
    return this.id === 'anthropic'
      ? { state: 'connected', label: null, text: 'Dein eigenes Claude-Konto, über claude.ai.', release: { state: 'granted', text: 'Du hast Claude für diese Seite erlaubt. Antworten zählen auf deine Claude-Nutzung.' } }
      : { state: 'disconnected', label: null, text: 'ChatGPT geht nur auf dem eigenen Computer.', release: { state: 'unknown', text: 'In diesem Link nicht verfügbar.' } };
  }

  async listModels(): Promise<CatalogModel[]> { return this.linked ? LINK_MODELS : this.example.listModels(); }

  async connect(onConnected: () => void): Promise<ConnectStep> {
    if (this.id === 'openai') return this.example.connect(onConnected);
    // Erst eine echte Antwort belegt den Zugang. Dabei fragt claude.ai um Erlaubnis.
    await this.ask([{ role: 'user', content: 'Antworte nur mit dem Wort OK.' }], { cache: false });
    this.store.setMeta('claude_linked', '1');
    onConnected();
    return { kind: 'done' };
  }

  async disconnect(): Promise<DisconnectResult> {
    this.store.setMeta('claude_linked', '');
    return { revoked: false, text: 'Getrennt. Du siehst wieder Beispielantworten.' };
  }

  private async ask(...args: Parameters<Sample>): Promise<SampleResult> {
    const sample = (await window.claude?.use('sample').catch(() => null)) as Sample | null | undefined;
    if (!sample) throw new ProviderError('not_approved', 'Claude ist hier nicht erreichbar. Öffne den Link in claude.ai oder in der Claude-App.');
    try { return await sample(...args); } catch (err) { throw readSampleError(err as { code?: string }); }
  }

  async *stream(req: StreamRequest): AsyncIterable<ProviderEvent> {
    if (!this.linked) { yield* this.example.stream(req); return; }
    if (this.id === 'openai') throw new ProviderError('auth', 'ChatGPT geht in diesem Link nicht.');
    const queue: ProviderEvent[] = [];
    let wake = () => {};
    let end: { result: SampleResult } | { error: unknown } | null = null;
    const named = req.model !== AUTO_MODEL;
    this.ask([{ role: 'user', content: req.system }, { role: 'user', content: req.prompt }], {
      cache: false, signal: req.signal,
      onText: ({ delta }) => { queue.push({ type: 'text', delta }); wake(); },
      ...(named ? { model: req.model } : {}), ...(named && req.effort ? { effort: req.effort } : {}),
    }).then((result) => { end = { result }; wake(); }, (error) => { end = { error }; wake(); });
    for (;;) {
      while (queue.length) yield queue.shift()!;
      if (end) break;
      await new Promise<void>((r) => { wake = r; });
    }
    req.signal.throwIfAborted();
    const done = end as { result: SampleResult } | { error: unknown };
    if ('error' in done) throw done.error;
    if (done.result.truncated) throw new ProviderError('incomplete', 'Claude hat die maximale Antwortlänge erreicht.');
    if (named && !sameModel(req.model, done.result.modelApplied ?? '')) throw new ProviderError('model_switched', 'Dein Konto bietet dieses Modell hier nicht an. Claude hätte ein anderes benutzt.');
    yield { type: 'done', model: req.model };
  }
}
