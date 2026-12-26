import { useState } from 'react';
import {
  ACCOUNT_LABEL, PROVIDERS, PROVIDER_LABEL,
  type AppState, type ConnectStep, type ConnectionView, type LengthHint, type ModelSettings, type ModelView, type ProviderId,
} from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { CopyButton, Select, Sheet } from './ui.tsx';

const EFFORT: Record<string, string> = { minimal: 'Minimal', none: 'Aus', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', xhigh: 'Sehr hoch', max: 'Maximal' };
const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const message = (err: unknown) => (err instanceof ApiError ? err.message : 'Das hat nicht geklappt.');

const DOCS: Record<ProviderId, { href: string; label: string }[]> = {
  openai: [
    { href: 'https://developers.openai.com/siwc/quickstart', label: 'Sign in with ChatGPT' },
    { href: 'https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms', label: 'Betrieb auf eigenem Server' },
  ],
  anthropic: [
    { href: 'https://support.claude.com/en/articles/15036540', label: 'Agent SDK mit Claude-Tarif' },
    { href: 'https://code.claude.com/docs/en/legal-and-compliance', label: 'Bedingungen für Anmeldungen' },
  ],
};

function Account({ c, onState }: { c: ConnectionView; onState: (s: AppState) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [step, setStep] = useState<ConnectStep | null>(null);
  const [confirmCut, setConfirmCut] = useState(false);
  const name = ACCOUNT_LABEL[c.provider];
  const connected = c.account.state === 'connected';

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
  const connect = () => act('connect', async () => {
    const r = await api<{ step: ConnectStep; state: AppState }>('POST', `/api/providers/${c.provider}/connect`);
    setStep(r.step);
    onState(r.state);
    return r.step.kind === 'done' ? 'Verbunden.' : null;
  });
  const check = () => act('check', async () => {
    const s = await api<AppState>('POST', `/api/providers/${c.provider}/check`);
    onState(s);
    const now = s.connections[c.provider];
    if (now.account.state === 'connected') setStep(null);
    return now.modelsError ?? `Geprüft. ${now.models.length} Modelle gefunden.`;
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

  const RELEASE = { granted: 'Freigegeben', unconfirmed: 'Bestätigung fehlt', missing: 'Nicht freigegeben', unknown: 'Unbekannt' };
  const ACCOUNT = { connected: 'Angemeldet', disconnected: 'Nicht angemeldet', expired: 'Abgelaufen' };
  return (
    <section className={`account voice-${c.provider}`} aria-label={`Konto ${name}`}>
      <h3>{name}</h3>
      <dl>
        <div><dt>Konto</dt><dd><strong>{ACCOUNT[c.account.state]}</strong>{c.account.label && <> als {c.account.label}</>}<p>{c.account.text}</p></dd></div>
        <div><dt>Modellnutzung</dt><dd><strong>{RELEASE[c.release.state]}</strong><p>{c.release.text}</p></dd></div>
        <div><dt>Nutzungslimit</dt><dd><strong>{c.limit.reached ? 'Erreicht' : 'Frei'}</strong><p>{c.limit.text}{c.limit.until ? ` Wieder frei ab ${time(c.limit.until)}.` : ''}</p></dd></div>
      </dl>
      {!c.simulated && (
        <>
          <p className="hint">Nachlesen: {DOCS[c.provider].map((d, i) => <span key={d.href}>{i > 0 && ', '}<a href={d.href} target="_blank" rel="noreferrer">{d.label}</a></span>)}</p>
          {connected && ['granted', 'unconfirmed'].includes(c.release.state) && (
            <label className="check">
              <input type="checkbox" checked={c.release.confirmedAt !== null} disabled={busy !== null} onChange={(e) => void confirm(e.target.checked)} />
              <span>Ich habe geprüft, dass mein Tarif diese private App auf meinem Server erlaubt.</span>
            </label>
          )}
        </>
      )}
      {step && step.kind !== 'done' && !connected && (
        <div className="connect-step">
          <p>{step.text}</p>
          {step.kind === 'command' && <p className="row"><code>{step.command}</code><CopyButton text={step.command} /></p>}
          {step.kind === 'url' && <p className="row"><a className="btn" href={step.url} target="_blank" rel="noreferrer">Anmeldung öffnen</a><CopyButton text={step.url} label="Link kopieren" /></p>}
        </div>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={busy !== null} onClick={connect}>{busy === 'connect' ? 'Startet' : c.account.state === 'disconnected' ? 'Verbinden' : 'Erneuern'}</button>
        <button type="button" className="btn" disabled={busy !== null} onClick={check}>{busy === 'check' ? 'Prüft' : 'Prüfen'}</button>
        {c.account.state !== 'disconnected' && !confirmCut && <button type="button" className="btn danger" disabled={busy !== null} onClick={() => setConfirmCut(true)}>Trennen</button>}
      </div>
      {confirmCut && (
        <div className="connect-step">
          <p>{name} trennen? Die Zugangsdaten dieses Kontos werden hier gelöscht. Das andere Konto bleibt verbunden.</p>
          <p className="row">
            <button type="button" className="btn danger" disabled={busy !== null} onClick={disconnect}>{name} trennen</button>
            <button type="button" className="btn quiet" onClick={() => setConfirmCut(false)}>Abbrechen</button>
          </p>
        </div>
      )}
      {note && <p role="status" className={note.error ? 'note error' : 'note'}>{note.text}</p>}
    </section>
  );
}

export function SettingsSheet({ state, onState, onClose, onLogout }: { state: AppState; onState: (s: AppState) => void; onClose: () => void; onLogout: () => void }) {
  return (
    <Sheet title="Einstellungen" onClose={onClose}>
      {state.demo && <p className="note">Du nutzt die Simulation. Hier verbindest du keine echten Konten. Die README beschreibt den Live-Betrieb.</p>}
      {state.warnings.map((w) => <p key={w} className="note error">{w}</p>)}
      {PROVIDERS.map((p) => <Account key={p} c={state.connections[p]} onState={onState} />)}
      <p className="hint">Die App nutzt nur Tarifzugänge. Sie aktiviert keine bezahlte API und löst keine Käufe aus.</p>
      {state.loginEnabled && <button type="button" className="btn" onClick={onLogout}>Von der App abmelden</button>}
    </Sheet>
  );
}

export function ModelSheet({ connection, settings, onChange, onState, onClose, onSettings }: {
  connection: ConnectionView; settings: ModelSettings; onChange: (s: ModelSettings) => void;
  onState: (s: AppState) => void; onClose: () => void; onSettings: () => void;
}) {
  const [probing, setProbing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { provider } = connection;
  const current = connection.models.find((m) => m.id === settings.modelId);
  const usable = connection.account.state === 'connected' && connection.release.state === 'granted';

  const choose = (m: ModelView) => onChange({ ...settings, modelId: m.id, effort: settings.effort && m.efforts.includes(settings.effort) ? settings.effort : null });
  const probe = async (m: ModelView) => {
    setProbing(m.id);
    setError(null);
    try {
      const s = await api<AppState>('POST', `/api/providers/${provider}/probe`, { modelId: m.id });
      onState(s);
      const now = s.connections[provider].models.find((x) => x.id === m.id);
      if (now?.state === 'verified') choose(now);
    } catch (err) {
      setError(message(err));
      onState(await api<AppState>('GET', '/api/state').catch(() => Promise.reject(err)));
    } finally {
      setProbing(null);
    }
  };

  return (
    <Sheet title={`Modell von ${PROVIDER_LABEL[provider]}`} onClose={onClose}>
      {!usable && (
        <div className="note error">
          <p>{connection.account.state !== 'connected' ? connection.account.text : connection.release.text}</p>
          <button type="button" className="btn" onClick={onSettings}>Einstellungen öffnen</button>
        </div>
      )}
      {settings.modelId && !current && <p className="note error">Dein bisheriges Modell „{settings.modelId}“ steht nicht mehr in der Liste deines Kontos. Wähle selbst ein anderes.</p>}
      {connection.modelsError && <p className="note error">{connection.modelsError}</p>}
      {usable && !connection.models.length && !connection.modelsError && <p className="hint">Dein Konto meldet keine Textmodelle.</p>}
      <fieldset className="models">
        <legend>Verfügbare Modelle</legend>
        {connection.models.map((m) => (
          <div key={m.id} className={`model ${m.state}`}>
            <label>
              <input type="radio" name="model" checked={m.id === settings.modelId} disabled={m.state !== 'verified'} onChange={() => choose(m)} />
              <span><strong>{m.label}</strong><code>{m.id}</code>
                {m.description && <small>{m.description}</small>}
                {m.state === 'listed' && <small>Kennung bestätigt, Aufruf noch nicht geprüft.</small>}
                {m.state === 'blocked' && <small>Gesperrt: {m.reason}</small>}
              </span>
            </label>
            {m.state !== 'verified' && <button type="button" className="btn small" disabled={!usable || probing !== null} onClick={() => void probe(m)}>{probing === m.id ? 'Prüft' : 'Prüfen'}</button>}
          </div>
        ))}
      </fieldset>
      {connection.models.some((m) => m.state === 'listed') && <p className="hint">„Prüfen“ schickt eine sehr kurze Testanfrage über deinen Tarif.</p>}
      {error && <p role="status" className="note error">{error}</p>}
      <div className="fields">
        {current && current.efforts.length > 0
          ? <Select label="Denkaufwand" value={settings.effort ?? ''} options={[{ value: '', label: 'Vorgabe des Modells' }, ...current.efforts.map((e) => ({ value: e, label: EFFORT[e] ?? e }))]} onChange={(v) => onChange({ ...settings, effort: v || null })} />
          : <p className="hint">Denkaufwand: Das gewählte Modell meldet keine Stufen.</p>}
        <Select<LengthHint> label="Ausgabelänge" value={settings.length} options={[{ value: 'kurz', label: 'Kurz' }, { value: 'mittel', label: 'Mittel' }, { value: 'ausführlich', label: 'Ausführlich' }]} onChange={(length) => onChange({ ...settings, length })} />
        <p className="hint">Die Länge geht als Vorgabe an das Modell. Eine feste Grenze gibt es nicht.</p>
      </div>
    </Sheet>
  );
}
