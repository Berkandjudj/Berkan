import { useEffect, useState } from 'react';
import {
  ACCOUNT_LABEL, PROVIDERS,
  type AppState, type ChatConfig, type ConnectStep, type ConnectionView, type LengthHint, type ModelView, type ProviderId,
} from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Chips, CopyButton, Icon, Sheet } from './ui.tsx';

/** Der Link ohne Server: Claude läuft dort über das eigene Konto, ChatGPT nur als Beispiel. */
export const IN_LINK = !!import.meta.env.VITE_BROWSER_DEMO;
const AT_COMPUTER = ['127.0.0.1', 'localhost'].includes(location.hostname);
const EFFORT: Record<string, string> = { minimal: 'Minimal', none: 'Aus', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', xhigh: 'Sehr hoch', max: 'Maximal' };
const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Das hat nicht geklappt.');

const DOCS: Record<ProviderId, { href: string; label: string }> = {
  openai: { href: 'https://developers.openai.com/siwc/quickstart', label: 'Bedingungen von OpenAI' },
  anthropic: { href: 'https://code.claude.com/docs/en/legal-and-compliance', label: 'Bedingungen von Anthropic' },
};

export const isLinked = (c: ConnectionView) => c.account.state === 'connected' && !c.simulated;
const usable = (c: ConnectionView) => c.account.state === 'connected' && c.release.state === 'granted';

function Account({ c, onState }: { c: ConnectionView; onState: (s: AppState) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [step, setStep] = useState<ConnectStep | null>(null);
  const [confirmCut, setConfirmCut] = useState(false);
  const name = ACCOUNT_LABEL[c.provider];
  const connected = c.account.state === 'connected';
  // Im Link steht Claude anfangs auf Beispielantworten und lässt sich echt verknüpfen.
  const example = IN_LINK && c.simulated;
  const waiting = !!step && step.kind !== 'done' && !connected;

  // Die Anmeldung endet in einem anderen Fenster. Deshalb kurz nachfragen, bis sie da ist.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { api<AppState>('GET', '/api/state').then(onState, () => {}); }, 2000);
    return () => clearInterval(t);
  }, [waiting]);

  const act = async (label: string, fn: () => Promise<string | null>) => {
    setBusy(label);
    setNote(null);
    try {
      const text = await fn();
      if (text) setNote({ text, error: false });
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(null);
    }
  };
  const connect = () => {
    // Das Fenster muss sofort beim Tippen aufgehen, sonst blockiert es der Browser.
    const tab = c.provider === 'openai' && !c.simulated && !IN_LINK ? window.open('', '_blank') : null;
    return act('connect', async () => {
      try {
        const r = await api<{ step: ConnectStep; state: AppState }>('POST', `/api/providers/${c.provider}/connect`);
        if (tab) { if (r.step.kind === 'url') { tab.opener = null; tab.location.href = r.step.url; } else tab.close(); }
        setStep(r.step);
        onState(r.state);
        return r.step.kind === 'done' ? `${name} ist verknüpft.` : null;
      } catch (err) {
        tab?.close();
        throw err;
      }
    });
  };
  const check = () => act('check', async () => {
    const s = await api<AppState>('POST', `/api/providers/${c.provider}/check`);
    onState(s);
    const now = s.connections[c.provider];
    if (now.account.state === 'connected') setStep(null);
    return now.modelsError ?? (now.account.state === 'connected' ? `Alles da. ${now.models.length} Modelle gefunden.` : now.account.text);
  });
  const disconnect = () => act('disconnect', async () => {
    const r = await api<{ result: { text: string }; state: AppState }>('POST', `/api/providers/${c.provider}/disconnect`);
    onState(r.state);
    setConfirmCut(false);
    setStep(null);
    return r.result.text;
  });
  const confirm = (confirmed: boolean) => act('confirm', async () => {
    onState(await api<AppState>('POST', `/api/providers/${c.provider}/confirm`, { confirmed }));
    return null;
  });

  const status = example ? 'Beispielantworten' : { connected: 'Verknüpft', disconnected: 'Nicht verknüpft', expired: 'Abgelaufen' }[c.account.state];
  const terms = c.needsTerms && (
    <label className="check">
      <input type="checkbox" checked={c.release.confirmedAt !== null} disabled={busy !== null} onChange={(e) => void confirm(e.target.checked)} />
      <span>Mein Tarif erlaubt diese private App. Ich habe die <a href={DOCS[c.provider].href} target="_blank" rel="noreferrer">{DOCS[c.provider].label}</a> geprüft.</span>
    </label>
  );
  const login = (primary: boolean) => (
    <button type="button" className={`btn ${primary ? 'primary' : ''}`} disabled={busy !== null || (c.needsTerms && c.release.confirmedAt === null)} onClick={connect}>
      {busy === 'connect' ? 'Startet' : connected && !example ? 'Neu anmelden' : `Mit ${name} anmelden`}
    </button>
  );
  return (
    <section className={`account voice-${c.provider}`} aria-label={`Konto ${name}`}>
      <header><h3>{name}</h3><span className={connected && !example ? 'on' : ''}>{status}</span></header>
      {connected && !example && c.account.label && <p className="hint">{c.account.label}</p>}
      {IN_LINK && c.provider === 'openai'
        ? <p className="hint">ChatGPT lässt sich in diesem Link nicht verknüpfen. Dafür muss Duo Chat auf deinem Computer laufen.</p>
        : (!connected || example) && (
          !c.simulated && !IN_LINK && !AT_COMPUTER
            ? <p className="hint">Öffne Duo Chat einmal im Browser des Computers, auf dem es läuft, und melde dich dort an. Danach bleibt {name} auch hier verknüpft.</p>
            : <>
                {example && <p className="hint">Nutzt dein eigenes Claude-Konto, mit dem du hier angemeldet bist. Claude fragt dich beim ersten Mal um Erlaubnis.</p>}
                {terms}
                {login(true)}
              </>
        )}
      {waiting && (
        <div className="connect-step">
          <p>{step.text}</p>
          {step.kind === 'url' && <p className="row"><a className="btn small" href={step.url} target="_blank" rel="noreferrer">Fenster erneut öffnen</a></p>}
          {step.kind === 'external' && <p className="hint">Kein Fenster zu sehen? Führe im Ordner der App <code>{step.command}</code> aus.</p>}
          {step.kind === 'command' && <p className="row"><code>{step.command}</code><CopyButton text={step.command} label="Kopieren" /></p>}
        </div>
      )}
      {connected && !example && terms}
      {connected && c.release.state === 'missing' && <p className="note error">{c.release.text}</p>}
      {c.limit.reached && <p className="note error">{c.limit.text}{c.limit.until ? ` Wieder frei ab ${time(c.limit.until)}.` : ''}</p>}
      {(connected || waiting || c.account.state === 'expired') && !example && !confirmCut && !(IN_LINK && c.provider === 'openai') && (
        <div className="row">
          <button type="button" className="btn small" disabled={busy !== null} onClick={check}>{busy === 'check' ? 'Prüft' : 'Prüfen'}</button>
          {c.account.state !== 'disconnected' && <button type="button" className="btn small danger" disabled={busy !== null} onClick={() => setConfirmCut(true)}>Trennen</button>}
        </div>
      )}
      {confirmCut && (
        <div className="connect-step">
          <p>{name} trennen? {IN_LINK ? 'Danach siehst du wieder Beispielantworten.' : 'Die Zugangsdaten werden hier gelöscht. Das andere Konto bleibt verknüpft.'}</p>
          <p className="row">
            <button type="button" className="btn small danger" disabled={busy !== null} onClick={disconnect}>{name} trennen</button>
            <button type="button" className="btn small quiet" onClick={() => setConfirmCut(false)}>Abbrechen</button>
          </p>
        </div>
      )}
      {note && <p role="status" className={note.error ? 'note error' : 'note'}>{note.text}</p>}
      {connected && !example && !(IN_LINK && c.provider === 'openai') && (
        <details>
          <summary>Details</summary>
          <dl>
            <div><dt>Konto</dt><dd>{c.account.text}</dd></div>
            <div><dt>Modellnutzung</dt><dd>{c.release.text}</dd></div>
            <div><dt>Limit</dt><dd>{c.limit.text}</dd></div>
          </dl>
          {!IN_LINK && AT_COMPUTER && login(false)}
        </details>
      )}
    </section>
  );
}

export function AccountsSheet({ state, onState, onClose, onLogout }: { state: AppState; onState: (s: AppState) => void; onClose: () => void; onLogout: () => void }) {
  return (
    <Sheet title="Konten" onClose={onClose}>
      {state.demo && !IN_LINK && <p className="note">Das ist die Simulation. Die Anmeldung hier ist nur ein Beispiel. Echte Konten verknüpfst du im Live-Betrieb.</p>}
      {state.warnings.map((w) => <p key={w} className="note error">{w}</p>)}
      {PROVIDERS.map((p) => <Account key={p} c={state.connections[p]} onState={onState} />)}
      <p className="hint">{IN_LINK ? 'Echte Claude-Antworten zählen auf deine Claude-Nutzung.' : 'Es laufen nur deine Tarife. Eine bezahlte API schaltet die App nie ein.'}</p>
      {state.loginEnabled && <button type="button" className="btn" onClick={onLogout}>Von der App abmelden</button>}
    </Sheet>
  );
}

const modelName = (c: ConnectionView, id: string | null) => c.models.find((m) => m.id === id)?.label ?? null;
export const shownProviders = (config: ChatConfig): ProviderId[] => (config.mode === 'direct' ? [config.directProvider] : [...PROVIDERS]);

/** Kurzer Text für den Knopf an der Eingabeleiste, etwa „Astra + Opus“. */
export function choiceLabel(state: AppState, config: ChatConfig): string {
  const names = shownProviders(config).map((p) => modelName(state.connections[p], config.models[p].modelId));
  if (names.some((n) => !n)) return 'Modell wählen';
  const p = config.directProvider;
  const effort = config.mode === 'direct' ? config.models[p].effort : null;
  return names.join(' + ') + (effort ? `, ${EFFORT[effort] ?? effort}` : '');
}

/** Ändert immer den neuesten Stand. Eine Modellprüfung kann dauern, inzwischen kann sich anderes geändert haben. */
type Change = (change: (now: ChatConfig) => ChatConfig) => void;

function Models({ c, config, onConfig, onState, onAccounts }: { c: ConnectionView; config: ChatConfig; onConfig: Change; onState: (s: AppState) => void; onAccounts: () => void }) {
  const [probing, setProbing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [costly, setCostly] = useState<ModelView | null>(null);
  const settings = config.models[c.provider];
  const current = c.models.find((m) => m.id === settings.modelId);
  const set = (patch: (s: typeof settings) => Partial<typeof settings>) => onConfig((now) => ({ ...now, models: { ...now.models, [c.provider]: { ...now.models[c.provider], ...patch(now.models[c.provider]) } } }));
  const choose = (m: ModelView) => set((s) => ({ modelId: m.id, effort: s.effort && m.efforts.includes(s.effort) ? s.effort : null }));
  // Ungeprüfte Modelle prüft der erste Tipp mit einer kurzen echten Anfrage.
  const pick = async (m: ModelView, acceptCost = false) => {
    setCostly(null);
    if (m.state === 'verified') return choose(m);
    if (m.extraCost && !acceptCost) return setCostly(m);
    setProbing(m.id);
    setError(null);
    try {
      const s = await api<AppState>('POST', `/api/providers/${c.provider}/probe`, { modelId: m.id, acceptCost });
      onState(s);
      const now = s.connections[c.provider].models.find((x) => x.id === m.id);
      if (now?.state === 'verified') choose(now);
    } catch (err) {
      setError(message(err));
      api<AppState>('GET', '/api/state').then(onState, () => {});
    } finally {
      setProbing(null);
    }
  };
  const row = (m: ModelView) => (
    <div key={m.id}>
      <label className="model">
        <input type="radio" className="sr" name={`model-${c.provider}`} checked={m.id === settings.modelId} disabled={probing !== null} onChange={() => void pick(m)} />
        <span>
          <strong>{m.label}</strong>
          <small>{probing === m.id ? 'Wird geprüft' : m.state === 'blocked' ? `Gesperrt: ${m.reason} Antippen prüft erneut.` : m.extraCost ? 'Kann je nach Abo extra kosten.' : m.state === 'listed' ? 'Erster Tipp schickt eine kurze Testanfrage.' : m.description}</small>
        </span>
        <Icon name="check" />
      </label>
      {costly?.id === m.id && (
        <div className="connect-step" role="alert">
          <p>{m.label} läuft je nach Abo über bezahlte Zusatznutzung. Schon die Testanfrage und jede Antwort können Geld kosten.</p>
          <p className="row">
            <button type="button" className="btn small" onClick={() => void pick(m, true)}>Trotzdem nutzen</button>
            <button type="button" className="btn small quiet" onClick={() => setCostly(null)}>Abbrechen</button>
          </p>
        </div>
      )}
    </div>
  );
  const older = c.models.filter((m) => m.older);
  if (!usable(c)) {
    return (
      <div className="models">
        <h3>{ACCOUNT_LABEL[c.provider]}</h3>
        <p className="hint">{c.account.state === 'connected' ? c.release.text : IN_LINK && c.provider === 'openai' ? 'In diesem Link nicht verfügbar.' : 'Noch nicht verknüpft.'}</p>
        <button type="button" className="btn" onClick={onAccounts}>{IN_LINK && c.provider === 'openai' ? 'Konten ansehen' : `${ACCOUNT_LABEL[c.provider]} verknüpfen`}</button>
      </div>
    );
  }
  return (
    <fieldset className={`models voice-${c.provider}`}>
      <legend>{ACCOUNT_LABEL[c.provider]}</legend>
      {settings.modelId && !current && <p className="note error">„{settings.modelId}“ steht nicht mehr in deinem Konto. Wähle ein anderes Modell.</p>}
      {c.modelsError && <p className="note error">{c.modelsError}</p>}
      {!c.models.length && !c.modelsError && <p className="hint">Dein Konto meldet keine Textmodelle.</p>}
      {c.models.filter((m) => !m.older).map(row)}
      {older.length > 0 && (
        <details open={!!current?.older || undefined}>
          <summary>Weitere Modelle ({older.length})</summary>
          {older.map(row)}
        </details>
      )}
      {error && <p role="status" className="note error">{error}</p>}
      {current && current.efforts.length > 0 && (
        <Chips label={`Denkstufe ${ACCOUNT_LABEL[c.provider]}`} value={settings.effort ?? ''} onChange={(v) => set(() => ({ effort: v || null }))}
          options={[{ value: '', label: 'Auto' }, ...current.efforts.map((e) => ({ value: e, label: EFFORT[e] ?? e }))]} />
      )}
    </fieldset>
  );
}

/** Der einzige Ort für alle Einstellungen eines Chats. */
export function ModelMenu({ state, config, active, onConfig, onState, onClose, onAccounts }: {
  state: AppState; config: ChatConfig; active: boolean; onConfig: Change; onState: (s: AppState) => void; onClose: () => void; onAccounts: () => void;
}) {
  const who = config.mode === 'dialog' ? 'both' : config.directProvider;
  const length = config.models[shownProviders(config)[0]!].length;
  return (
    <Sheet kind="menu" title="Modell" onClose={onClose}>
      {active && <p className="hint">Gilt ab der nächsten Aufgabe.</p>}
      <Chips<'both' | ProviderId> label="Wer antwortet" value={who} options={[{ value: 'both', label: 'Beide' }, { value: 'openai', label: 'ChatGPT' }, { value: 'anthropic', label: 'Claude' }]}
        onChange={(v) => onConfig((now) => (v === 'both' ? { ...now, mode: 'dialog' } : { ...now, mode: 'direct', directProvider: v }))} />
      {shownProviders(config).map((p) => <Models key={p} c={state.connections[p]} config={config} onConfig={onConfig} onState={onState} onAccounts={onAccounts} />)}
      <details>
        <summary>Mehr</summary>
        {config.mode === 'dialog' && <>
          <Chips label="Runden" value={config.rounds} options={([1, 2, 3] as const).map((r) => ({ value: r, label: String(r) }))} onChange={(rounds) => onConfig((now) => ({ ...now, rounds }))} />
          <Chips label="Ergebnis schreibt" value={config.finalProvider} options={PROVIDERS.map((p) => ({ value: p, label: ACCOUNT_LABEL[p] }))} onChange={(finalProvider) => onConfig((now) => ({ ...now, finalProvider }))} />
        </>}
        <Chips<LengthHint> label="Länge" value={length} options={[{ value: 'kurz', label: 'Kurz' }, { value: 'mittel', label: 'Mittel' }, { value: 'ausführlich', label: 'Lang' }]}
          onChange={(v) => onConfig((now) => ({ ...now, models: { openai: { ...now.models.openai, length: v }, anthropic: { ...now.models.anthropic, length: v } } }))} />
      </details>
    </Sheet>
  );
}
