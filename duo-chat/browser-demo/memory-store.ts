import type { ChatConfig, ChatDetail, ChatSummary, Job, Message, PauseReason, ProviderId } from '../shared/types.ts';
import type { ConnectionRow, NewMessage, Store } from '../server/store.ts';

const STORAGE = 'duo-browser-demo-1';
const OPEN = ['running', 'pausing', 'paused'];
const copy = <T,>(v: T): T => structuredClone(v);

interface Data {
  chats: (Omit<ChatDetail, 'jobs' | 'messages'>)[];
  jobs: (Job & { clientKey: string })[];
  messages: (Message & { clientKey?: string })[];
  connections: Partial<Record<ProviderId, ConnectionRow>>;
  credentials: Partial<Record<ProviderId, unknown>>;
  meta: Record<string, string>;
  checks: Record<string, { ok: boolean; reason: string | null }>;
}

const empty = (): Data => ({ chats: [], jobs: [], messages: [], connections: {}, credentials: {}, meta: {}, checks: {} });

/** Ersatz für die SQLite-Ablage, damit die Simulation ohne Server im Browser läuft. */
class MemoryStore {
  private data: Data = empty();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    try { this.data = { ...empty(), ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') }; } catch { /* ohne Speicher weiter */ }
    addEventListener('pagehide', () => this.flush());
  }
  private flush() { try { localStorage.setItem(STORAGE, JSON.stringify(this.data)); } catch { /* ohne Speicher weiter */ } }
  private changed() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 300); }

  tx<T>(fn: () => T): T { return fn(); }

  listChats(): ChatSummary[] {
    return [...this.data.chats].sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
  }
  createChat(config: ChatConfig): ChatDetail {
    const id = crypto.randomUUID();
    this.data.chats.push({ id, title: 'Leere Unterhaltung', updatedAt: Date.now(), config: copy(config) });
    this.changed();
    return this.getChat(id)!;
  }
  getChat(id: string): ChatDetail | null {
    const chat = this.data.chats.find((c) => c.id === id);
    return chat ? copy({ ...chat, jobs: this.data.jobs.filter((j) => j.chatId === id), messages: this.data.messages.filter((m) => m.chatId === id) }) : null;
  }
  private patchChat(id: string, patch: object) { Object.assign(this.data.chats.find((c) => c.id === id) ?? {}, copy(patch)); this.changed(); }
  setChatConfig(id: string, config: ChatConfig) { this.patchChat(id, { config }); }
  setChatTitle(id: string, title: string) { this.patchChat(id, { title }); }
  touchChat(id: string) { this.patchChat(id, { updatedAt: Date.now() }); }
  deleteChat(id: string) {
    this.data.chats = this.data.chats.filter((c) => c.id !== id);
    this.data.jobs = this.data.jobs.filter((j) => j.chatId !== id);
    this.data.messages = this.data.messages.filter((m) => m.chatId !== id);
    this.changed();
  }

  private findJob(test: (j: Data['jobs'][number]) => boolean): Job | null { const j = this.data.jobs.find(test); return j ? copy(j) : null; }
  getJob(id: string) { return this.findJob((j) => j.id === id); }
  jobByClientKey(key: string) { return this.findJob((j) => j.clientKey === key); }
  openJob(chatId: string) { return this.findJob((j) => j.chatId === chatId && OPEN.includes(j.status)); }
  unfinishedJobs(): Job[] { return copy(this.data.jobs.filter((j) => j.status === 'running' || j.status === 'pausing')); }
  insertJob(job: Omit<Job, 'createdAt' | 'pause' | 'round' | 'summarize' | 'soloProvider'>, clientKey: string) {
    this.data.jobs.push({ ...copy(job), clientKey, round: 0, summarize: false, soloProvider: null, pause: null, createdAt: Date.now() });
    this.changed();
  }
  updateJob(id: string, patch: Partial<Job>): Job { Object.assign(this.data.jobs.find((j) => j.id === id)!, copy(patch)); this.changed(); return this.getJob(id)!; }
  pauseJob(id: string, pause: PauseReason): Job { return this.updateJob(id, { status: 'paused', pause }); }

  insertMessage(m: NewMessage): Message {
    const id = m.id ?? crypto.randomUUID();
    const seq = 1 + Math.max(0, ...this.data.messages.filter((x) => x.chatId === m.chatId).map((x) => x.seq));
    this.data.messages.push({
      slot: null, stepKey: null, attempt: 1, round: 0, replyToId: null, status: 'complete', text: '', modelRequested: null, modelServed: null,
      connectionId: null, errorCode: null, errorText: null, shared: true, finishedAt: null, ...copy(m), id, seq, createdAt: Date.now(),
    });
    this.changed();
    return this.getMessage(id)!;
  }
  getMessage(id: string): Message | null { const m = this.data.messages.find((x) => x.id === id); return m ? copy(m) : null; }
  messageByClientKey(key: string): Message | null { const m = this.data.messages.find((x) => x.clientKey === key); return m ? copy(m) : null; }
  jobMessages(jobId: string): Message[] { return copy(this.data.messages.filter((m) => m.jobId === jobId)); }
  messagesByIds(ids: string[]): Message[] { return ids.map((id) => this.getMessage(id)).filter((m): m is Message => m !== null); }
  updateMessage(id: string, patch: Partial<Message>): Message { Object.assign(this.data.messages.find((m) => m.id === id) ?? {}, copy(patch)); this.changed(); return this.getMessage(id)!; }

  getConnection(provider: ProviderId): ConnectionRow {
    return copy(this.data.connections[provider] ?? { provider, connectionId: null, confirmedAt: null, limitReached: false, limitUntil: null, limitText: null, checkedAt: null });
  }
  saveConnection(provider: ProviderId, patch: Partial<ConnectionRow>) { this.data.connections[provider] = { ...this.getConnection(provider), ...patch }; this.changed(); }
  saveCredential(provider: ProviderId, value: unknown) { this.data.credentials[provider] = value; this.changed(); }
  loadCredential<T>(provider: ProviderId): T | null { return (this.data.credentials[provider] as T) ?? null; }
  deleteCredential(provider: ProviderId) { delete this.data.credentials[provider]; this.changed(); }
  saveModelCheck(_provider: ProviderId, modelId: string, connectionId: string, ok: boolean, reason: string | null) { this.data.checks[`${connectionId} ${modelId}`] = { ok, reason }; this.changed(); }
  modelChecks(_provider: ProviderId, connectionId: string | null) {
    const own = Object.entries(this.data.checks).filter(([k]) => k.startsWith(`${connectionId} `));
    return new Map(own.map(([k, v]) => [k.slice(k.indexOf(' ') + 1), v]));
  }

  getMeta(key: string): string | null { return this.data.meta[key] ?? null; }
  setMeta(key: string, value: string) { this.data.meta[key] = value; this.changed(); }
}

/** Dieselben Methoden, die Ablauf und Konten von der echten Ablage nutzen. */
export const createMemoryStore = () => new MemoryStore() as unknown as Store;
