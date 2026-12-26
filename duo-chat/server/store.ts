import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ChatConfig, ChatDetail, ChatSummary, Job, Message, PauseReason, ProviderId,
} from '../shared/types.ts';
import { open, seal } from './crypto.ts';

type Row = Record<string, any>;

const toJob = (r: Row): Job => ({
  id: r.id, chatId: r.chat_id, config: JSON.parse(r.config_json), slotA: r.slot_a, status: r.status,
  phase: r.phase, round: r.round, summarize: !!r.summarize, soloProvider: r.solo_provider,
  pause: r.pause_json ? JSON.parse(r.pause_json) : null, contextIds: JSON.parse(r.context_json),
  createdAt: r.created_at,
});

const toMessage = (r: Row): Message => ({
  id: r.id, chatId: r.chat_id, jobId: r.job_id, seq: r.seq, author: r.author, target: r.target, slot: r.slot,
  kind: r.kind, stepKey: r.step_key, attempt: r.attempt, round: r.round, replyToId: r.reply_to_id,
  status: r.status, text: r.text, modelRequested: r.model_requested, modelServed: r.model_served,
  connectionId: r.connection_id, errorCode: r.error_code, errorText: r.error_text, shared: !!r.shared,
  createdAt: r.created_at, finishedAt: r.finished_at,
});

export interface ConnectionRow {
  provider: ProviderId;
  connectionId: string | null;
  confirmedAt: number | null;
  limitReached: boolean;
  limitUntil: number | null;
  limitText: string | null;
  checkedAt: number | null;
}

export type NewMessage = Pick<Message, 'chatId' | 'jobId' | 'author' | 'target' | 'kind'> &
  Partial<Message> & { clientKey?: string };

const JOB_COLUMNS = {
  status: 'status', phase: 'phase', round: 'round', summarize: 'summarize', soloProvider: 'solo_provider', pause: 'pause_json',
} as const;
const MESSAGE_COLUMNS = {
  status: 'status', text: 'text', modelServed: 'model_served', errorCode: 'error_code', errorText: 'error_text',
  finishedAt: 'finished_at', shared: 'shared',
} as const;

const toSql = (v: unknown): string | number | null =>
  v === null || v === undefined ? null : typeof v === 'boolean' ? Number(v) : typeof v === 'object' ? JSON.stringify(v) : (v as string | number);

export class Store {
  readonly db: DatabaseSync;
  private readonly secretKey: string;

  constructor(file: string, secretKey: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.secretKey = secretKey;
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 3000;');
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    this.db.exec('PRAGMA user_version = 1');
    if (file !== ':memory:') chmodSync(file, 0o600);
  }

  close() { this.db.close(); }

  private all(sql: string, ...args: any[]): Row[] { return this.db.prepare(sql).all(...args) as Row[]; }
  private get(sql: string, ...args: any[]): Row | undefined { return this.db.prepare(sql).get(...args) as Row | undefined; }
  private run(sql: string, ...args: any[]) { return this.db.prepare(sql).run(...args); }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // Chats
  listChats(): ChatSummary[] {
    return this.all('SELECT id, title, updated_at FROM chats ORDER BY updated_at DESC, rowid DESC')
      .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
  }
  createChat(config: ChatConfig): ChatDetail {
    const id = randomUUID();
    const now = Date.now();
    this.run('INSERT INTO chats VALUES (?, ?, ?, ?, ?)', id, 'Leere Unterhaltung', JSON.stringify(config), now, now);
    return this.getChat(id)!;
  }
  getChat(id: string): ChatDetail | null {
    const r = this.get('SELECT * FROM chats WHERE id = ?', id);
    if (!r) return null;
    return {
      id: r.id, title: r.title, updatedAt: r.updated_at, config: JSON.parse(r.config_json),
      jobs: this.all('SELECT * FROM jobs WHERE chat_id = ? ORDER BY created_at, rowid', id).map(toJob),
      messages: this.all('SELECT * FROM messages WHERE chat_id = ? ORDER BY seq', id).map(toMessage),
    };
  }
  setChatConfig(id: string, config: ChatConfig) {
    this.run('UPDATE chats SET config_json = ? WHERE id = ?', JSON.stringify(config), id);
  }
  setChatTitle(id: string, title: string) { this.run('UPDATE chats SET title = ? WHERE id = ?', title, id); }
  touchChat(id: string) { this.run('UPDATE chats SET updated_at = ? WHERE id = ?', Date.now(), id); }
  deleteChat(id: string) {
    this.run('DELETE FROM chats WHERE id = ?', id);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  // Aufträge
  getJob(id: string): Job | null {
    const r = this.get('SELECT * FROM jobs WHERE id = ?', id);
    return r ? toJob(r) : null;
  }
  jobByClientKey(key: string): Job | null {
    const r = this.get('SELECT * FROM jobs WHERE client_key = ?', key);
    return r ? toJob(r) : null;
  }
  openJob(chatId: string): Job | null {
    const r = this.get("SELECT * FROM jobs WHERE chat_id = ? AND status IN ('running', 'pausing', 'paused')", chatId);
    return r ? toJob(r) : null;
  }
  unfinishedJobs(): Job[] {
    return this.all("SELECT * FROM jobs WHERE status IN ('running', 'pausing')").map(toJob);
  }
  insertJob(job: Omit<Job, 'createdAt' | 'pause' | 'round' | 'summarize' | 'soloProvider'>, clientKey: string) {
    this.run(
      `INSERT INTO jobs (id, chat_id, client_key, config_json, slot_a, status, phase, context_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      job.id, job.chatId, clientKey, JSON.stringify(job.config), job.slotA, job.status, job.phase,
      JSON.stringify(job.contextIds), Date.now(),
    );
  }
  updateJob(id: string, patch: Partial<Pick<Job, keyof typeof JOB_COLUMNS>>): Job {
    const keys = Object.keys(patch) as (keyof typeof JOB_COLUMNS)[];
    this.run(`UPDATE jobs SET ${keys.map((k) => `${JOB_COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => toSql(patch[k])), id);
    return this.getJob(id)!;
  }
  pauseJob(id: string, pause: PauseReason): Job { return this.updateJob(id, { status: 'paused', pause }); }

  // Beiträge
  insertMessage(m: NewMessage): Message {
    const id = m.id ?? randomUUID();
    const seq = (this.get('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM messages WHERE chat_id = ?', m.chatId) as Row).n;
    this.run(
      `INSERT INTO messages (id, chat_id, job_id, seq, client_key, author, target, slot, kind, step_key, attempt, round,
         reply_to_id, status, text, model_requested, connection_id, shared, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, m.chatId, m.jobId, seq, m.clientKey ?? null, m.author, m.target, m.slot ?? null, m.kind, m.stepKey ?? null,
      m.attempt ?? 1, m.round ?? 0, m.replyToId ?? null, m.status ?? 'complete', m.text ?? '', m.modelRequested ?? null,
      m.connectionId ?? null, Number(m.shared ?? true), Date.now(), m.finishedAt ?? null,
    );
    return this.getMessage(id)!;
  }
  getMessage(id: string): Message | null {
    const r = this.get('SELECT * FROM messages WHERE id = ?', id);
    return r ? toMessage(r) : null;
  }
  messageByClientKey(key: string): Message | null {
    const r = this.get('SELECT * FROM messages WHERE client_key = ?', key);
    return r ? toMessage(r) : null;
  }
  jobMessages(jobId: string): Message[] {
    return this.all('SELECT * FROM messages WHERE job_id = ? ORDER BY seq', jobId).map(toMessage);
  }
  messagesByIds(ids: string[]): Message[] {
    return ids.map((id) => this.getMessage(id)).filter((m): m is Message => m !== null);
  }
  updateMessage(id: string, patch: Partial<Pick<Message, keyof typeof MESSAGE_COLUMNS>>): Message {
    const keys = Object.keys(patch) as (keyof typeof MESSAGE_COLUMNS)[];
    this.run(`UPDATE messages SET ${keys.map((k) => `${MESSAGE_COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => toSql(patch[k])), id);
    return this.getMessage(id)!;
  }

  // Verbindungen
  getConnection(provider: ProviderId): ConnectionRow {
    const r = this.get('SELECT * FROM connections WHERE provider = ?', provider);
    return {
      provider, connectionId: r?.connection_id ?? null, confirmedAt: r?.confirmed_at ?? null,
      limitReached: !!r?.limit_reached, limitUntil: r?.limit_until ?? null, limitText: r?.limit_text ?? null,
      checkedAt: r?.checked_at ?? null,
    };
  }
  saveConnection(provider: ProviderId, patch: Partial<Omit<ConnectionRow, 'provider'>>) {
    const c = { ...this.getConnection(provider), ...patch };
    this.run(
      'INSERT OR REPLACE INTO connections VALUES (?, ?, ?, ?, ?, ?, ?)',
      provider, c.connectionId, c.confirmedAt, Number(c.limitReached), c.limitUntil, c.limitText, c.checkedAt,
    );
  }
  saveCredential(provider: ProviderId, value: unknown) {
    this.run('INSERT OR REPLACE INTO credentials VALUES (?, ?)', provider, seal(this.secretKey, `credential:${provider}`, JSON.stringify(value)));
  }
  loadCredential<T>(provider: ProviderId): T | null {
    const r = this.get('SELECT blob FROM credentials WHERE provider = ?', provider);
    return r ? (JSON.parse(open(this.secretKey, `credential:${provider}`, r.blob)) as T) : null;
  }
  deleteCredential(provider: ProviderId) {
    this.run('DELETE FROM credentials WHERE provider = ?', provider);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  // Modellprüfungen gelten nur für die Verbindung, mit der sie gemacht wurden.
  saveModelCheck(provider: ProviderId, modelId: string, connectionId: string, ok: boolean, reason: string | null) {
    this.run('INSERT OR REPLACE INTO model_checks VALUES (?, ?, ?, ?, ?, ?)', provider, modelId, connectionId, Number(ok), reason, Date.now());
  }
  modelChecks(provider: ProviderId, connectionId: string | null): Map<string, { ok: boolean; reason: string | null }> {
    const rows = this.all('SELECT * FROM model_checks WHERE provider = ? AND connection_id = ?', provider, connectionId ?? '');
    return new Map(rows.map((r) => [r.model_id as string, { ok: !!r.ok, reason: r.reason as string | null }]));
  }

  // Sitzungen und Merker
  addSession(tokenHash: string, expiresAt: number) {
    this.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    this.run('INSERT INTO sessions VALUES (?, ?)', tokenHash, expiresAt);
  }
  hasSession(tokenHash: string) {
    return !!this.get('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?', tokenHash, Date.now());
  }
  deleteSession(tokenHash: string) { this.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash); }
  getMeta(key: string): string | null { return this.get('SELECT value FROM meta WHERE key = ?', key)?.value ?? null; }
  setMeta(key: string, value: string) { this.run('INSERT OR REPLACE INTO meta VALUES (?, ?)', key, value); }
}
