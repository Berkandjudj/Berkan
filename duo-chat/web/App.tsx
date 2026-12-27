import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  ACCOUNT_LABEL, PROVIDERS, otherProvider,
  type AppState, type Blocker, type ChatConfig, type ChatDetail, type ChatSummary, type ContextPreview, type Job, type Message,
  type StreamEvent,
} from '../shared/types.ts';
import { ApiError, api, loadDraft, newKey, saveDraft, type Draft } from './api.ts';
import { AccountsSheet, IN_LINK, ModelMenu, choiceLabel, isLinked, shownProviders } from './settings.tsx';
import { FailurePanel, Transcript, jobStatusText } from './transcript.tsx';
import { CopyButton, Icon, Sheet } from './ui.tsx';

type Open = null | 'accounts' | 'drawer' | 'model' | { sharing: true } | { truncation: ContextPreview } | { blocked: Blocker[] } | { remove: ChatSummary };
const OPEN_STATUS = ['running', 'pausing', 'paused'];
const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('POST', '/api/login', { password });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Anmeldung fehlgeschlagen.');
    }
  };
  return (
    <main className="login">
      <h1>Duo Chat</h1>
      <form onSubmit={submit}>
        <label htmlFor="pw">App-Passwort</label>
        <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        {error && <p role="alert" className="note error">{error}</p>}
        <button className="btn primary" disabled={!password}>Anmelden</button>
      </form>
    </main>
  );
}

/** Hält einen Chat über den Ereignisstrom aktuell. Nach jeder Neuverbindung kommt ein voller Stand. */
function useChat(chatId: string | null, onMissing: () => void) {
  const [chat, setChat] = useState<ChatDetail | null>(null);
  const [online, setOnline] = useState(true);
  const missing = useRef(onMissing);
  missing.current = onMissing;
  useEffect(() => {
    setChat(null);
    if (!chatId) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const open = () => {
      // Inzwischen kann ein anderer Chat offen sein.
      if (closed) return;
      source = new EventSource(`/api/chats/${chatId}/events`);
      const handle = (e: MessageEvent) => {
        const ev = JSON.parse(e.data) as StreamEvent;
        if (ev.type === 'text') {
          setChat((c) => c && { ...c, messages: c.messages.map((m) => (m.id === ev.messageId ? { ...m, text: m.text.slice(0, ev.offset) + ev.delta } : m)) });
        } else if (ev.type === 'snapshot') setChat(ev.chat);
        else setChat((c) => c && { ...c, jobs: upsert(c.jobs, ev.job), messages: ev.message ? upsert(c.messages, ev.message) : c.messages });
      };
      for (const type of ['snapshot', 'status', 'text']) source.addEventListener(type, handle);
      source.onopen = () => setOnline(true);
      source.onerror = () => {
        setOnline(false);
        if (source.readyState !== EventSource.CLOSED || closed) return;
        api('GET', `/api/chats/${chatId}`).then(open, (err) => {
          if (closed) return;
          if (err.code === 'not_found') missing.current();
          else if (err.code !== 'login') retry = setTimeout(open, 3000);
        });
      };
    };
    open();
    return () => { closed = true; clearTimeout(retry); source.close(); };
  }, [chatId]);
  return { chat, setChat, online };
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const safely = (fn: () => Promise<unknown>) => { setNotice(null); fn().catch((err) => { if (err?.code !== 'login') setNotice(err instanceof ApiError ? err.message : 'Das hat nicht geklappt.'); }); };

  const refreshChats = useCallback(async () => {
    const list = await api<ChatSummary[]>('GET', '/api/chats');
    setChats(list);
    return list;
  }, []);
  const select = useCallback((id: string) => { history.replaceState(null, '', `#${id}`); setChatId(id); setOpen(null); }, []);
  const emptyChat = useRef(false);
  const create = useCallback(async () => {
    if (emptyChat.current) { setOpen(null); document.getElementById('text')?.focus(); return; }
    const chat = await api<ChatDetail>('POST', '/api/chats');
    await refreshChats();
    select(chat.id);
  }, [refreshChats, select]);

  const boot = useCallback(async () => {
    setFatal(null);
    try {
      setState(await api<AppState>('GET', '/api/state'));
      setNeedLogin(false);
      const list = await refreshChats();
      const wanted = list.find((c) => c.id === location.hash.slice(1)) ?? list[0];
      if (wanted) select(wanted.id);
      else await create();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'login')) setFatal(err instanceof ApiError ? err.message : 'Die App konnte nicht starten.');
    }
  }, [create, refreshChats, select]);

  const booted = useRef(false);
  useEffect(() => {
    const login = () => setNeedLogin(true);
    window.addEventListener('duo-login', login);
    if (!booted.current) { booted.current = true; void boot(); }
    return () => window.removeEventListener('duo-login', login);
  }, [boot]);

  // Kontostand auffrischen, wenn man aus der Anmeldung im anderen Fenster zurückkehrt.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') api<AppState>('GET', '/api/state').then(setState, () => {}); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => { document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh); };
  }, []);

  const { chat, setChat, online } = useChat(needLogin ? null : chatId, () => void boot());
  // Im Link stellt das Verknüpfen auch die Modellwahl des offenen Chats um.
  const applyState = (s: AppState) => {
    setState(s);
    if (IN_LINK && chatId) api<ChatDetail>('GET', `/api/chats/${chatId}`).then((c) => setChat((now) => (now?.id === c.id ? c : now)), () => {});
  };

  emptyChat.current = !!chat && !chat.jobs.length;

  if (needLogin) return <Login onDone={boot} />;
  if (fatal) return <main className="login"><h1>Duo Chat</h1><p className="note error">{fatal}</p><button type="button" className="btn primary" onClick={boot}>Erneut versuchen</button></main>;
  if (!state) return <main className="login" aria-busy="true"><h1>Duo Chat</h1></main>;

  const chatList = (
    <ul className="chat-list">
      {chats.map((c) => (
        <li key={c.id} className={c.id === chatId ? 'current' : ''}>
          <button type="button" aria-current={c.id === chatId ? 'page' : undefined} onClick={() => select(c.id)}>{c.title}</button>
          <button type="button" className="btn small quiet" aria-label={`„${c.title}“ löschen`} onClick={() => setOpen({ remove: c })}><Icon name="trash" /></button>
        </li>
      ))}
    </ul>
  );

  const remove = async (c: ChatSummary) => {
    await api('DELETE', `/api/chats/${c.id}`);
    saveDraft(c.id, null);
    const list = await refreshChats();
    if (c.id !== chatId) setOpen(null);
    else if (list[0]) select(list[0].id);
    else { emptyChat.current = false; await create(); }
  };

  const side = (
    <>
      <button type="button" className="btn quiet new" onClick={() => safely(create)}><Icon name="plus" />Neuer Chat</button>
      <nav aria-label="Unterhaltungen">{chatList}</nav>
      <button type="button" className="btn quiet accounts" aria-label="Konten" onClick={() => setOpen('accounts')}>
        {PROVIDERS.map((p) => {
          const c = state.connections[p];
          const ok = c.account.state === 'connected';
          return <span key={p} className={isLinked(c) ? 'on' : ''}><strong>{ACCOUNT_LABEL[p]}</strong>{c.simulated && ok ? 'Beispiel' : ok ? 'Verknüpft' : c.account.state === 'expired' ? 'Abgelaufen' : 'Nicht verknüpft'}</span>;
        })}
      </button>
    </>
  );

  return (
    <div className="app">
      <aside className="side"><h1>Duo Chat</h1>{side}</aside>
      <main className="main">
        <header className="bar">
          <button type="button" className="round" aria-label="Menü" onClick={() => setOpen('drawer')}><Icon name="menu" /></button>
          <strong>Duo Chat</strong>
          <button type="button" className="round" aria-label="Neuer Chat" onClick={() => safely(create)}><Icon name="plus" /></button>
        </header>
        {notice && <p className="banner" role="alert">{notice}</p>}
        {!online && <p className="banner" role="status">Verbindung zum Server unterbrochen. Neuer Versuch läuft.</p>}
        {chat && <Chat key={chat.id} chat={chat} state={state} setState={setState} setChat={setChat} open={open} setOpen={setOpen} onChanged={refreshChats} />}
      </main>

      {open === 'accounts' && (
        <AccountsSheet state={state} onState={applyState} onClose={() => setOpen(null)}
          onLogout={async () => { await api('POST', '/api/logout'); setOpen(null); setNeedLogin(true); }} />
      )}
      {open === 'drawer' && <Sheet kind="drawer" title="Duo Chat" onClose={() => setOpen(null)}>{side}</Sheet>}
      {open && typeof open === 'object' && 'remove' in open && (
        <Sheet title="Unterhaltung löschen?" onClose={() => setOpen(null)}>
          <p>„{open.remove.title}“ wird mit allen Beiträgen von diesem Server gelöscht. Was die Anbieter bereits erhalten haben, bleibt davon unberührt.</p>
          <div className="row"><button type="button" className="btn danger" onClick={() => safely(() => remove(open.remove))}>Endgültig löschen</button><button type="button" className="btn quiet" onClick={() => setOpen(null)}>Abbrechen</button></div>
        </Sheet>
      )}
    </div>
  );
}

function Chat({ chat, state, setState, setChat, open, setOpen, onChanged }: {
  chat: ChatDetail; state: AppState; setState: (s: AppState) => void;
  setChat: (fn: (c: ChatDetail | null) => ChatDetail | null) => void; open: Open; setOpen: (o: Open) => void; onChanged: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<Draft>(() => loadDraft(chat.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [context, setContext] = useState<ContextPreview | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const { config, jobs, messages } = chat;
  const job = jobs.at(-1);
  const active = job && OPEN_STATUS.includes(job.status) ? job : null;
  const closing = !!active && active.status !== 'paused' && (active.phase === 'final' || active.phase === 'direct');

  const change = (text: string) => { const next = { ...draft, text }; setDraft(next); saveDraft(chat.id, next); };

  // Ein Ausfall kann Anmeldung, Freigabe oder Limit eines Kontos ändern.
  useEffect(() => {
    if (job?.status === 'paused' || job?.status === 'done') api<AppState>('GET', '/api/state').then(setState, () => {});
  }, [job?.id, job?.status]);

  // Vorab zeigen, was wegen der Länge nicht mitgeht.
  const finished = messages.filter((m) => m.status === 'complete').length;
  const sharedCount = messages.filter((m) => m.shared).length;
  useEffect(() => {
    if (active || !jobs.length) { setContext(null); return; }
    api<ContextPreview>('GET', `/api/chats/${chat.id}/context`).then(setContext, () => {});
  }, [chat.id, active === null, jobs.length, finished, sharedCount]);

  useLayoutEffect(() => {
    const el = scroller.current!;
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, job?.status]);

  // Das Ergebnis öffnet sich von selbst, sobald es entsteht.
  const resultId = [...messages].reverse().find((m) => m.jobId === job?.id && (m.kind === 'final' || m.kind === 'direct'))?.id;
  const seen = useRef(resultId);
  useEffect(() => {
    if (!resultId || resultId === seen.current) return;
    seen.current = resultId;
    stick.current = false;
    document.getElementById(`m-${resultId}`)?.scrollIntoView({ block: 'start' });
  }, [resultId]);

  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft.text]);

  const latest = useRef(config);
  latest.current = config;
  const setConfig = (change: (now: ChatConfig) => ChatConfig) => {
    const next = change(latest.current);
    latest.current = next;
    setChat((c) => (c?.id === chat.id ? { ...c, config: next } : c));
    api('PUT', `/api/chats/${chat.id}/config`, next).catch((err) => setError(err.message));
  };

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError('?', 'Das hat nicht geklappt.', null);
      if (e.code === 'sharing_ack') setOpen({ sharing: true });
      else if (e.code === 'truncation') setOpen({ truncation: e.details });
      else if (e.code === 'blocked') setOpen({ blocked: e.details });
      else if (e.code !== 'login') setError(e.message);
      api<AppState>('GET', '/api/state').then(setState, () => {});
    } finally {
      setBusy(false);
    }
  };

  const send = (acceptedOmissions?: string[]) => run(async () => {
    if (!draft.text.trim()) return;
    stick.current = true;
    if (active) await api('POST', `/api/jobs/${active.id}/additions`, { clientKey: draft.key, text: draft.text });
    else await api('POST', `/api/chats/${chat.id}/jobs`, { clientKey: draft.key, text: draft.text, config: latest.current, ...(acceptedOmissions ? { acceptedOmissions } : {}) });
    saveDraft(chat.id, null);
    setDraft({ text: '', key: newKey() });
    setOpen(null);
    void onChanged();
  });
  const act = (name: string, body?: unknown) => run(() => api<Job>('POST', `/api/jobs/${job!.id}/${name}`, body));
  const share = useCallback((m: Message) => { api('PUT', `/api/messages/${m.id}/shared`, { shared: !m.shared }).catch((err) => setError(err.message)); }, []);

  const direct = config.mode === 'direct';
  const missing = shownProviders(config).filter((p) => state.connections[p].account.state !== 'connected');
  const touch = matchMedia('(pointer: coarse)').matches;
  const placeholder = closing ? 'Antwort wird geschrieben' : active ? 'Etwas ergänzen' : 'Stelle eine Frage';

  return (
    <>
      <div className="scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        <div className="column">
          {!jobs.length && (
            <div className="empty">
              <h2>Was möchtest du wissen?</h2>
              {IN_LINK && state.demo
                ? <><p>Du siehst gerade Beispielantworten. Verknüpfe Claude für echte Antworten.</p><button type="button" className="btn primary" onClick={() => setOpen('accounts')}>Claude verknüpfen</button></>
                : missing.length > 0
                  ? <><p>Verknüpfe zuerst {missing.length === 2 ? 'deine beiden Konten' : `dein ${ACCOUNT_LABEL[missing[0]!]}-Konto`}.</p><button type="button" className="btn primary" onClick={() => setOpen('accounts')}>Konten verknüpfen</button></>
                  : <p>{direct ? `${ACCOUNT_LABEL[config.directProvider]} antwortet dir direkt.` : 'ChatGPT und Claude besprechen deine Frage und geben dir eine gemeinsame Antwort.'}</p>}
            </div>
          )}
          <Transcript jobs={jobs} messages={messages} onShare={share} />
          {job && <FailurePanel job={job} busy={busy} onRetry={() => act('resume')} onSolo={(provider) => act('solo', { provider })} onSettings={() => setOpen('accounts')} />}
          {jobs.length > 0 && !active && <div className="row exports">
            {/* Im Link ohne Server sind Downloads gesperrt, dort bleibt das Kopieren. */}
            {!import.meta.env.VITE_BROWSER_DEMO && <a className="btn small quiet" href={`/api/chats/${chat.id}/export.md`} download>Als Markdown exportieren</a>}
            <CopyButton label="Verlauf kopieren" text={() => fetch(`/api/chats/${chat.id}/export.md`).then((r) => { if (!r.ok) throw new Error(); return r.text(); })} />
          </div>}
        </div>
      </div>

      <footer className="dock">
        <div className="column">
          {active && (
            <div className="live">
              <p role="status">{jobStatusText(active, messages)}</p>
              {active.status === 'running' && !closing && <button type="button" className="btn small quiet" disabled={busy} onClick={() => act('pause')}>Pause</button>}
              {(active.status === 'pausing' || (active.status === 'paused' && !active.pause?.failures.length)) && <button type="button" className="btn small primary" disabled={busy} onClick={() => act('resume')}>Weiter</button>}
              {active.config.mode === 'dialog' && !active.summarize && !closing && <button type="button" className="btn small quiet" disabled={busy} aria-label="Jetzt zusammenfassen" onClick={() => act('summarize')}>Zusammenfassen</button>}
              {active.pause && !active.pause.failures.length && <p className="hint">{active.pause.text}</p>}
            </div>
          )}
          {!active && !!context?.omitted.length && (
            <p className="note">{context.omitted.length === 1 ? 'Eine ältere Nachricht passt' : `${context.omitted.length} ältere Nachrichten passen`} nicht mehr in die nächste Anfrage. <button type="button" className="link" onClick={() => setOpen({ truncation: context })}>Ansehen</button></p>
          )}
          {error && <p role="alert" className="note error">{error}</p>}
          <div className="composer">
            <label className="sr" htmlFor="text">Nachricht</label>
            <textarea id="text" ref={input} rows={1} value={draft.text} placeholder={placeholder} onChange={(e) => change(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) { e.preventDefault(); if (!closing) void send(); } }} />
            <div className="tools">
              <button type="button" className="choice" aria-label={`Modell: ${choiceLabel(state, config)}`} onClick={() => setOpen('model')}><span>{choiceLabel(state, config)}</span><Icon name="down" /></button>
              {active && <button type="button" className="round dark" aria-label="Stopp" onClick={() => void api('POST', `/api/jobs/${active.id}/stop`).catch((err) => setError(err.message))}><Icon name="stop" /></button>}
              {(!active || (!closing && draft.text.trim())) && <button type="button" className="round dark" aria-label="Senden" disabled={busy || !draft.text.trim()} onClick={() => void send()}><Icon name="up" /></button>}
            </div>
          </div>
          {state.demo && <p className="hint center small">Beispielantworten. Nichts geht an OpenAI oder Anthropic.</p>}
        </div>
      </footer>

      {open === 'model' && <ModelMenu state={state} config={config} active={!!active} onConfig={setConfig} onState={setState} onClose={() => setOpen(null)} onAccounts={() => setOpen('accounts')} />}
      {open && typeof open === 'object' && 'sharing' in open && (
        <Sheet title="Beide Anbieter lesen mit" onClose={() => setOpen(null)}>
          <p>Im gemeinsamen Dialog erhalten OpenAI (ChatGPT) und Anthropic (Claude) deine Aufgabe, deine Ergänzungen und den freigegebenen Verlauf.</p>
          <p>Jeder Anbieter erhält außerdem die Beiträge des anderen Modells. Schicke nichts, was nur einer von beiden sehen darf.</p>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => void run(async () => { setState(await api<AppState>('POST', '/api/sharing-ack')); setOpen(null); }).then(() => send())}>Verstanden, Dialog starten</button>
            <button type="button" className="btn quiet" onClick={() => setOpen(null)}>Abbrechen</button>
          </div>
        </Sheet>
      )}
      {open && typeof open === 'object' && 'truncation' in open && (
        <Sheet title="Ältere Nachrichten entfallen" onClose={() => setOpen(null)}>
          <p>Mitgeschickt werden höchstens {open.truncation.limitChars.toLocaleString('de-DE')} Zeichen früherer Nachrichten. Diese gehen nicht mit:</p>
          <ul className="omitted">{open.truncation.omitted.map((m) => <li key={m.id}><strong>{m.author === 'user' ? 'Du' : ACCOUNT_LABEL[m.author]}:</strong> {m.excerpt}</li>)}</ul>
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || !draft.text.trim()} onClick={() => void send(open.truncation.omitted.map((m) => m.id))}>Ohne diese senden</button>
            <button type="button" className="btn quiet" onClick={() => setOpen(null)}>Abbrechen</button>
          </div>
        </Sheet>
      )}
      {open && typeof open === 'object' && 'blocked' in open && (
        <Sheet title={active ? 'Es kann noch nicht weitergehen' : 'Der Dialog kann nicht starten'} onClose={() => setOpen(null)}>
          <ul className="omitted">{open.blocked.map((b) => <li key={b.provider + b.code}>{b.text}</li>)}</ul>
          <div className="row">
            {open.blocked.some((b) => b.code === 'model' || b.code === 'effort')
              ? <button type="button" className="btn primary" onClick={() => setOpen('model')}>Modell wählen</button>
              : <button type="button" className="btn primary" onClick={() => setOpen('accounts')}>Konten öffnen</button>}
            {!active && !direct && new Set(open.blocked.map((b) => b.provider)).size === 1 && (
              <button type="button" className="btn" onClick={() => { setConfig((now) => ({ ...now, mode: 'direct', directProvider: otherProvider(open.blocked[0]!.provider) })); setOpen(null); }}>
                Nur mit {ACCOUNT_LABEL[otherProvider(open.blocked[0]!.provider)]} weitermachen
              </button>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}
