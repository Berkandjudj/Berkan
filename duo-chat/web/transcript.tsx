import { memo, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PROVIDER_LABEL, otherProvider, planSteps, type Job, type Message, type ProviderId } from '../shared/types.ts';
import { CopyButton } from './ui.tsx';

const nameOf = (p: Message['author'] | Message['target']) => (p === 'user' ? 'Du' : p === 'both' ? 'beide' : PROVIDER_LABEL[p]);

export function jobStatusText(job: Job, messages: Message[]): string {
  const writing = messages.filter((m) => m.jobId === job.id && m.status === 'running').map((m) => PROVIDER_LABEL[m.author as ProviderId]);
  const who = writing.length === 2 ? 'Beide schreiben gleichzeitig' : writing.length ? `${writing[0]} schreibt` : 'Nächster Beitrag startet';
  if (job.status === 'done') return job.soloProvider ? 'Fertig, als Einzelantwort' : 'Fertig';
  if (job.status === 'stopped') return 'Gestoppt';
  if (job.status === 'paused') return 'Pausiert';
  const phase = job.phase === 'opening' ? 'Einstieg' : job.phase === 'discussion' ? `Runde ${job.round} von ${job.config.rounds}` : job.phase === 'final' ? 'Abschluss' : 'Antwort';
  return job.status === 'pausing' ? `${phase}: Pause nach diesem Beitrag` : `${phase}: ${who}`;
}

/** Zeigt jeden geplanten Zug als Feld in der Farbe des Modells. */
export function TurnTrack({ job, messages }: { job: Job; messages: Message[] }) {
  if (job.config.mode === 'direct') return null;
  const own = messages.filter((m) => m.jobId === job.id);
  const ended = job.status === 'done' || job.status === 'stopped' || job.summarize || job.soloProvider !== null;
  return (
    <ol className="track" aria-hidden="true">
      {planSteps(job).map((s) => {
        const m = own.filter((x) => x.stepKey === s.key).at(-1);
        const state = m?.status ?? (ended && (s.kind !== 'final' || job.status === 'stopped') ? 'skipped' : 'open');
        return <li key={s.key} className={`voice-${s.provider} ${state} ${s.kind}`} />;
      })}
    </ol>
  );
}

const Text = memo(function Text({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        // Keine fremden Bilder laden: sie könnten Inhalte nach außen melden.
        disallowedElements={['img']}
        components={{ a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>, table: ({ children }) => <div className="table"><table>{children}</table></div> }}
      >
        {text}
      </Markdown>
    </div>
  );
});

const STATUS: Record<Message['status'], string> = { running: 'schreibt', complete: 'fertig', failed: 'fehlgeschlagen', stopped: 'gestoppt' };

interface ItemProps { m: Message; number: number; reply: { id: string; number: number } | null; job: Job; onShare: (m: Message) => void }

const Item = memo(function Item({ m, number, reply, job, onShare }: ItemProps) {
  const result = m.kind === 'final' || m.kind === 'direct';
  const goTo = () => document.getElementById(`m-${reply!.id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  const heading = m.kind === 'final' ? (job.soloProvider ? `Einzelantwort von ${nameOf(m.author)}` : 'Gemeinsames Ergebnis') : m.kind === 'direct' ? `Antwort von ${nameOf(m.author)}` : null;
  const shareable = m.status === 'complete' && (result || m.author === 'user');
  return (
    <article id={`m-${m.id}`} tabIndex={-1} aria-label={`Beitrag ${number}, ${nameOf(m.author)}`}
      className={`item ${m.author === 'user' ? 'user' : `voice-${m.author}`} slot-${m.slot ?? 'none'} ${result ? 'result' : ''} ${m.status}`}>
      {heading && <h3>{heading}</h3>}
      <header>
        <strong>{nameOf(m.author)} an {m.target === 'user' ? 'dich' : nameOf(m.target)}</strong>
        <span className="state">{m.kind === 'addition' ? 'Ergänzung' : STATUS[m.status]}</span>
      </header>
      {m.author !== 'user' && (
        <p className="meta">
          {number}. Beitrag{m.round > 0 && `, Runde ${m.round}`}. Modell <code>{m.modelServed ?? m.modelRequested}</code>
          {reply && m.kind === 'turn' && <button type="button" className="link" onClick={goTo}>Antwortet auf Beitrag {reply.number}</button>}
        </p>
      )}
      {m.author === 'user' ? <p className="plain">{m.text}</p> : m.text ? <Text text={m.text} /> : m.status === 'running' && <p className="wait">Wartet auf die ersten Worte</p>}
      {m.errorText && <p className="note error">{m.errorText}{m.text && ' Der Text oben ist unvollständig und geht nicht ins Gespräch ein.'}</p>}
      {m.text && m.status !== 'running' && (
        <footer>
          <CopyButton text={m.text} />
          {shareable && (
            <button type="button" className="btn small quiet" aria-pressed={m.shared} onClick={() => onShare(m)}>
              {m.shared ? 'Für Rückfragen freigegeben' : 'Von Rückfragen ausgeschlossen'}
            </button>
          )}
        </footer>
      )}
    </article>
  );
});

export function Transcript({ jobs, messages, onShare }: { jobs: Job[]; messages: Message[]; onShare: (m: Message) => void }) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  // Ein fehlgeschlagener Versuch verschwindet, sobald ein neuer läuft.
  const visible = messages.filter((m) => m.status !== 'failed' || !messages.some((x) => x.jobId === m.jobId && x.stepKey === m.stepKey && x.attempt > m.attempt));
  const numbers = new Map(visible.map((m, i) => [m.id, i + 1]));
  const item = (m: Message, job: Job) => (
    <Item key={m.id} m={m} job={job} number={numbers.get(m.id)!} onShare={onShare}
      reply={m.replyToId && numbers.has(m.replyToId) ? { id: m.replyToId, number: numbers.get(m.replyToId)! } : null} />
  );
  return jobs.map((job, i) => {
    const own = visible.filter((m) => m.jobId === job.id);
    const talk = own.filter((m) => ['opening', 'turn', 'addition'].includes(m.kind));
    const latest = i === jobs.length - 1;
    const open = opened[job.id] ?? latest;
    return (
      <section key={job.id} className="job">
        {own.filter((m) => m.kind === 'task').map((m) => item(m, job))}
        {talk.length > 0 && !latest && (
          <button type="button" className="btn small quiet fold" aria-expanded={open} onClick={() => setOpened({ ...opened, [job.id]: !open })}>
            {open ? 'Dialog einklappen' : `Dialog mit ${talk.length} Beiträgen anzeigen`}
          </button>
        )}
        {open && talk.map((m) => item(m, job))}
        {own.filter((m) => m.kind === 'final' || m.kind === 'direct').map((m) => item(m, job))}
        {job.status === 'stopped' && <p className="hint center">Gestoppt. Es gibt keinen Schlussbeitrag.</p>}
      </section>
    );
  });
}

export function FailurePanel({ job, busy, onRetry, onSolo, onSettings }: { job: Job; busy: boolean; onRetry: () => void; onSolo: (p: ProviderId) => void; onSettings: () => void }) {
  const failures = job.pause?.failures ?? [];
  if (job.status !== 'paused' || !failures.length) return null;
  const broken = new Set(failures.map((f) => f.provider));
  const alternative = broken.size === 1 && job.config.mode === 'dialog' ? otherProvider(failures[0]!.provider) : null;
  return (
    <section className="failure" aria-label="Unterbrechung">
      <h3>{job.pause!.text}</h3>
      {failures.map((f) => <p key={f.stepKey}>{PROVIDER_LABEL[f.provider]}: {f.text}</p>)}
      <p className="hint">Fertige Beiträge bleiben erhalten. Eine Wiederholung zählt als neue Anfrage auf deinen Tarif.</p>
      <div className="row">
        <button type="button" className="btn primary" disabled={busy} onClick={onRetry}>Fehlenden Beitrag wiederholen</button>
        {alternative && <button type="button" className="btn" disabled={busy} onClick={() => onSolo(alternative)}>Einzelantwort von {PROVIDER_LABEL[alternative]} verwenden</button>}
        <button type="button" className="btn quiet" onClick={onSettings}>Konten prüfen</button>
      </div>
    </section>
  );
}
