import { randomUUID } from 'node:crypto';
import {
  PROVIDER_LABEL, otherProvider, planSteps,
  type Blocker, type ChatConfig, type ChatDetail, type ContextPreview, type ErrorCode, type Job, type Message,
  type PlannedStep, type ProviderId, type StreamEvent,
} from '../shared/types.ts';
import type { Config } from './config.ts';
import { requireModel, type Adapters, type Connections } from './connections.ts';
import { buildPrompt } from './prompts.ts';
import { ProviderError } from './providers/types.ts';
import { log, redact } from './redact.ts';
import type { Store } from './store.ts';

/** Fachlicher Konflikt, den die Oberfläche erklärt. */
export class Conflict extends Error {
  readonly code: string;
  readonly details: unknown;
  constructor(code: string, message: string, details: unknown = null) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** Beiträge, die als Nächstes laufen. Zwei nur beim Einstieg. Folgt allein aus dem gespeicherten Stand. */
export function nextSteps(job: Job, messages: Message[]): PlannedStep[] {
  const done = new Set(messages.filter((m) => m.status === 'complete' && m.stepKey).map((m) => m.stepKey));
  const plan = planSteps(job);
  const last = plan.at(-1)!;
  if (done.has(last.key)) return [];
  if (!job.summarize && !job.soloProvider) {
    const openings = plan.filter((s) => s.kind === 'opening' && !done.has(s.key));
    if (openings.length) return openings;
    const turn = plan.find((s) => s.kind === 'turn' && !done.has(s.key));
    if (turn) return [turn];
  }
  return [last];
}

class Stopped extends Error {}
/** Vor dem Aufruf verhindert. Sagt nichts Neues über das Konto aus. */
class Blocked extends ProviderError {}
const BLOCKER_CODE: Record<string, ErrorCode> = { account: 'auth', limit: 'rate_limit', model: 'model_unavailable', effort: 'model_unavailable' };

interface Runner { stop: AbortController; finished: Promise<void> }

export class Orchestrator {
  private readonly runners = new Map<string, Runner>();
  private readonly live = new Map<string, string>();
  private readonly listeners = new Map<string, Set<(e: StreamEvent) => void>>();
  private readonly store: Store;
  private readonly adapters: Adapters;
  private readonly connections: Connections;
  private readonly config: Config;

  constructor(store: Store, adapters: Adapters, connections: Connections, config: Config) {
    this.store = store;
    this.adapters = adapters;
    this.connections = connections;
    this.config = config;
  }

  // Live-Ansicht

  chat(id: string): ChatDetail | null {
    const chat = this.store.getChat(id);
    if (!chat) return null;
    return { ...chat, messages: chat.messages.map((m) => ({ ...m, text: this.live.get(m.id) ?? m.text })) };
  }

  subscribe(chatId: string, fn: (e: StreamEvent) => void): () => void {
    const set = this.listeners.get(chatId) ?? new Set();
    this.listeners.set(chatId, set.add(fn));
    return () => {
      set.delete(fn);
      if (!set.size) this.listeners.delete(chatId);
    };
  }

  private emit(chatId: string, event: StreamEvent) {
    for (const fn of this.listeners.get(chatId) ?? []) fn(event);
  }

  private emitStatus(job: Job, message?: Message) {
    this.emit(job.chatId, { type: 'status', job, ...(message ? { message } : {}) });
  }

  // Auftrag anlegen

  /** Welche früheren Nachrichten mitgehen und welche wegen der Länge entfallen. */
  preview(chatId: string): ContextPreview {
    const chat = this.store.getChat(chatId);
    if (!chat) throw new Conflict('not_found', 'Diese Unterhaltung gibt es nicht mehr.');
    const released = chat.messages.filter((m) => m.shared && m.status === 'complete' && ['task', 'addition', 'final', 'direct'].includes(m.kind));
    const included: string[] = [];
    let used = 0;
    let cut = 0;
    for (let i = released.length - 1; i >= 0; i--) {
      used += released[i]!.text.length;
      if (used > this.config.historyLimit) { cut = i + 1; break; }
      included.unshift(released[i]!.id);
    }
    return {
      included,
      omitted: released.slice(0, cut).map((m) => ({ id: m.id, author: m.author, excerpt: m.text.replace(/\s+/g, ' ').slice(0, 80) })),
      limitChars: this.config.historyLimit,
    };
  }

  blockers(config: ChatConfig): Blocker[] {
    const providers: ProviderId[] = config.mode === 'direct' ? [config.directProvider] : ['openai', 'anthropic'];
    return providers.flatMap((p) => this.connections.blockers(p, config.models[p].modelId, config.models[p].effort));
  }

  createJob(chatId: string, input: { clientKey: string; text: string; acceptedOmissions?: string[]; config?: ChatConfig }): Job {
    const known = this.store.jobByClientKey(input.clientKey);
    if (known) {
      if (known.chatId !== chatId) throw new Conflict('duplicate', 'Dieser Auftrag gehört zu einer anderen Unterhaltung.');
      return known;
    }
    const chat = this.store.getChat(chatId);
    if (!chat) throw new Conflict('not_found', 'Diese Unterhaltung gibt es nicht mehr.');
    const text = this.checkText(input.text);
    if (this.store.openJob(chatId)) throw new Conflict('busy', 'In dieser Unterhaltung läuft schon ein Auftrag.');
    // Es gilt, was beim Senden auf dem Bildschirm stand, auch wenn ein anderes Gerät die Auswahl geändert hat.
    if (input.config) {
      this.store.setChatConfig(chatId, input.config);
      chat.config = input.config;
    }
    if (chat.config.mode === 'dialog' && !this.store.getMeta('sharing_ack')) {
      throw new Conflict('sharing_ack', 'Bestätige zuerst, dass beide Anbieter die Aufgabe und die Beiträge des anderen erhalten.');
    }
    const blockers = this.blockers(chat.config);
    if (blockers.length) throw new Conflict('blocked', 'Der Dialog kann nicht starten.', blockers);
    const context = this.preview(chatId);
    const accepted = new Set(input.acceptedOmissions ?? []);
    if (context.omitted.some((m) => !accepted.has(m.id))) {
      throw new Conflict('truncation', 'Ältere Nachrichten passen nicht mehr in die Anfrage.', context);
    }

    const dialog = chat.config.mode === 'dialog';
    const job = this.store.tx(() => {
      let slotA: ProviderId = 'openai';
      if (dialog) {
        const last = this.store.getMeta('last_slot_a') as ProviderId | null;
        slotA = last ? otherProvider(last) : 'openai';
        this.store.setMeta('last_slot_a', slotA);
      }
      const id = randomUUID();
      this.store.insertJob(
        { id, chatId, config: chat.config, slotA, status: 'running', phase: dialog ? 'opening' : 'direct', contextIds: context.included },
        input.clientKey,
      );
      this.store.insertMessage({ chatId, jobId: id, author: 'user', target: dialog ? 'both' : chat.config.directProvider, kind: 'task', text, finishedAt: Date.now() });
      if (!chat.jobs.length) this.store.setChatTitle(chatId, text.replace(/\s+/g, ' ').slice(0, 60));
      this.store.touchChat(chatId);
      return this.store.getJob(id)!;
    });
    this.emit(chatId, { type: 'snapshot', chat: this.chat(chatId)! });
    this.launch(job.id);
    return job;
  }

  private checkText(raw: string): string {
    const text = raw.trim();
    if (!text) throw new Conflict('empty', 'Die Nachricht ist leer.');
    if (text.length > this.config.messageLimit) {
      throw new Conflict('too_long', `Die Nachricht ist zu lang. Erlaubt sind ${this.config.messageLimit.toLocaleString('de-DE')} Zeichen.`);
    }
    return text;
  }

  // Eingriffe

  private job(id: string): Job {
    const job = this.store.getJob(id);
    if (!job) throw new Conflict('not_found', 'Diesen Auftrag gibt es nicht mehr.');
    return job;
  }

  pause(id: string): Job {
    const job = this.job(id);
    if (job.status !== 'running') return job;
    const next = this.store.updateJob(id, { status: 'pausing', pause: { code: 'user', text: 'Von dir pausiert.', failures: [] } });
    this.emitStatus(next);
    return next;
  }

  /** Setzt fort. Nach einem Ausfall ist das zugleich „Fehlenden Beitrag wiederholen“. */
  resume(id: string): Job {
    const job = this.job(id);
    if (job.status === 'pausing') {
      const next = this.store.updateJob(id, { status: 'running', pause: null });
      this.emitStatus(next);
      return next;
    }
    if (job.status !== 'paused') return job;
    this.requireReady(job);
    return this.restart(id, {});
  }

  summarize(id: string): Job {
    const job = this.job(id);
    if (job.config.mode === 'direct' || !['running', 'pausing', 'paused'].includes(job.status)) return job;
    if (job.status === 'paused') {
      this.requireReady({ ...job, summarize: true });
      return this.restart(id, { summarize: true });
    }
    const next = this.store.updateJob(id, { status: 'running', summarize: true, pause: null });
    this.emitStatus(next);
    return next;
  }

  /** „Einzelantwort verwenden“: das verfügbare Modell schließt allein ab. */
  solo(id: string, provider: ProviderId): Job {
    const job = this.job(id);
    if (job.config.mode === 'direct' || job.status !== 'paused' || !job.pause?.failures.length) {
      throw new Conflict('state', 'Eine Einzelantwort ist nur nach einem Ausfall möglich.');
    }
    this.requireReady({ ...job, soloProvider: provider });
    return this.restart(id, { soloProvider: provider });
  }

  private requireReady(job: Job) {
    const blockers = nextSteps(job, this.store.jobMessages(job.id)).flatMap((s) => {
      const settings = job.config.models[s.provider];
      return this.connections.blockers(s.provider, settings.modelId, settings.effort);
    });
    if (blockers.length) throw new Conflict('blocked', 'Es kann noch nicht weitergehen.', blockers);
  }

  private restart(id: string, patch: { summarize?: boolean; soloProvider?: ProviderId }): Job {
    const next = this.store.updateJob(id, { status: 'running', pause: null, ...patch });
    this.emitStatus(next);
    this.launch(id);
    return next;
  }

  addition(id: string, input: { clientKey: string; text: string }): Message {
    const known = this.store.messageByClientKey(input.clientKey);
    if (known) return known;
    const job = this.job(id);
    const text = this.checkText(input.text);
    const open = ['running', 'pausing', 'paused'].includes(job.status);
    const closing = job.status !== 'paused' && (job.phase === 'final' || job.phase === 'direct');
    if (!open || closing) throw new Conflict('closing', 'Die Antwort wird schon geschrieben. Schicke deine Nachricht danach als Rückfrage.');
    const message = this.store.insertMessage({ chatId: job.chatId, jobId: id, author: 'user', target: 'both', kind: 'addition', text, clientKey: input.clientKey, finishedAt: Date.now() });
    const next = job.status === 'paused'
      ? job
      : this.store.updateJob(id, { status: 'pausing', pause: { code: 'addition', text: 'Pausiert, weil du etwas ergänzt hast. Beide Modelle erhalten es vor ihrem nächsten Zug.', failures: [] } });
    this.emitStatus(next, message);
    return message;
  }

  async stop(id: string): Promise<Job> {
    const job = this.job(id);
    if (!['running', 'pausing', 'paused'].includes(job.status)) return job;
    const next = this.store.updateJob(id, { status: 'stopped', pause: null });
    this.emitStatus(next);
    const runner = this.runners.get(id);
    runner?.stop.abort(new Stopped());
    await runner?.finished;
    return next;
  }

  /** Auswahl des neuesten Chats, sonst die des zuletzt gelöschten. */
  lastConfig(): ChatConfig | null {
    const latest = this.store.listChats()[0];
    const kept = this.store.getMeta('last_config');
    return (latest && this.store.getChat(latest.id)?.config) ?? (kept ? JSON.parse(kept) as ChatConfig : null);
  }

  async deleteChat(chatId: string) {
    const open = this.store.openJob(chatId);
    if (open) await this.stop(open.id);
    // Auch nach dem Löschen des letzten Chats behält der nächste die gewählten Modelle.
    const chat = this.store.getChat(chatId);
    if (chat) this.store.setMeta('last_config', JSON.stringify(chat.config));
    this.store.deleteChat(chatId);
  }

  setShared(messageId: string, shared: boolean): Message {
    const m = this.store.getMessage(messageId);
    if (!m) throw new Conflict('not_found', 'Diese Nachricht gibt es nicht mehr.');
    const next = this.store.updateMessage(messageId, { shared });
    this.emitStatus(this.job(m.jobId), next);
    return next;
  }

  // Ablauf

  /** Nach einem Neustart nichts von selbst wiederholen. Angefangene Beiträge gelten als unterbrochen. */
  recover() {
    for (const job of this.store.unfinishedJobs()) {
      const failures: Job['pause'] & object = { code: 'restart', text: 'Der Server wurde neu gestartet. Fertige Beiträge sind erhalten.', failures: [] };
      for (const m of this.store.jobMessages(job.id).filter((x) => x.status === 'running')) {
        const text = 'Durch den Neustart unterbrochen.';
        this.store.updateMessage(m.id, { status: 'failed', errorCode: 'restart', errorText: text, finishedAt: Date.now() });
        failures.failures.push({ provider: m.author as ProviderId, stepKey: m.stepKey!, code: 'restart', text });
      }
      this.store.pauseJob(job.id, failures);
    }
  }

  private launch(id: string) {
    if (this.runners.has(id)) return;
    const stop = new AbortController();
    const finished = this.run(id, stop.signal)
      .catch((err) => {
        log.error('Ablauf abgebrochen', err);
        if (this.store.getJob(id)?.status !== 'stopped' && this.store.getJob(id)) {
          this.emitStatus(this.store.pauseJob(id, { code: 'provider', text: 'Interner Fehler. Der Verlauf ist gespeichert.', failures: [] }));
        }
      })
      .finally(() => this.runners.delete(id));
    this.runners.set(id, { stop, finished });
  }

  /** Wartet auf laufende Aufträge. Für Tests und geordnetes Beenden. */
  async idle() { await Promise.all([...this.runners.values()].map((r) => r.finished)); }

  private async run(id: string, stop: AbortSignal) {
    // Einen Takt warten, damit der Aufrufer zuerst seine Antwort erhält und der Runner registriert ist.
    await Promise.resolve();
    for (;;) {
      let job = this.job(id);
      if (job.status !== 'running') return;
      const steps = nextSteps(job, this.store.jobMessages(id));
      if (!steps.length) { this.emitStatus(this.store.updateJob(id, { status: 'done', pause: null })); return; }
      const first = steps[0]!;
      job = this.store.updateJob(id, { phase: first.kind === 'turn' ? 'discussion' : first.kind, round: first.round });
      this.emitStatus(job);

      const results = await Promise.all(steps.map((step) => this.execute(job, step, stop)));
      job = this.job(id);
      if (job.status === 'stopped') return;
      const failures = results.filter((r) => r !== null);
      if (failures.length) {
        const names = failures.map((f) => PROVIDER_LABEL[f.provider]).join(' und ');
        this.emitStatus(this.store.pauseJob(id, { code: failures[0]!.code, text: `Der Beitrag von ${names} fehlt.`, failures }));
        return;
      }
      if (job.status === 'pausing') {
        if (!nextSteps(job, this.store.jobMessages(id)).length) this.emitStatus(this.store.updateJob(id, { status: 'done', pause: null }));
        else this.emitStatus(this.store.updateJob(id, { status: 'paused' }));
        return;
      }
    }
  }

  private replyTo(step: PlannedStep, current: Message[]): Message | null {
    const complete = current.filter((m) => m.status === 'complete');
    if (step.kind !== 'turn') return complete.find((m) => m.kind === 'task') ?? null;
    const previous = step.key === 'r1:B' ? 'open:A' : step.slot === 'A' ? `r${step.round}:B` : `r${step.round - 1}:A`;
    return complete.find((m) => m.stepKey === previous) ?? null;
  }

  private async execute(job: Job, step: PlannedStep, stop: AbortSignal): Promise<NonNullable<Job['pause']>['failures'][number] | null> {
    const { provider } = step;
    const settings = job.config.models[provider];
    const current = this.store.jobMessages(job.id);
    const replyTo = this.replyTo(step, current);
    const attempt = 1 + Math.max(0, ...current.filter((m) => m.stepKey === step.key).map((m) => m.attempt));
    let message = this.store.insertMessage({
      chatId: job.chatId, jobId: job.id, author: provider, slot: step.slot, kind: step.kind, stepKey: step.key, attempt, round: step.round,
      target: step.kind === 'opening' || step.kind === 'turn' ? otherProvider(provider) : 'user',
      replyToId: replyTo?.id ?? null, status: 'running', modelRequested: settings.modelId,
      connectionId: this.store.getConnection(provider).connectionId,
      // Gesprächsbeiträge gehen nie in spätere Aufträge. Nur Ergebnisse sind dafür vorgesehen.
      shared: step.kind === 'final' || step.kind === 'direct',
    });
    this.live.set(message.id, '');
    this.emitStatus(job, message);

    const timeout = new AbortController();
    let timer = setTimeout(() => {}, 0);
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => timeout.abort(new ProviderError('timeout', `Keine Antwort seit ${Math.round(this.config.timeoutMs / 1000)} Sekunden.`)), this.config.timeoutMs);
    };
    const signal = AbortSignal.any([stop, timeout.signal]);
    let text = '';
    let savedAt = Date.now();
    try {
      const blocker = this.connections.blockers(provider, settings.modelId, settings.effort)[0];
      if (blocker) throw new Blocked(BLOCKER_CODE[blocker.code] ?? 'not_approved', blocker.text);
      const { system, prompt } = buildPrompt({ job, step, history: this.store.messagesByIds(job.contextIds), current, replyTo });
      if (system.length + prompt.length > this.config.promptLimit) {
        throw new ProviderError('context_too_long', 'Das Gespräch ist zu lang für eine weitere Anfrage. Es wurde nichts gekürzt.');
      }
      arm();
      const events = this.adapters[provider].stream({
        model: settings.modelId!, system, prompt, effort: settings.effort, length: settings.length, signal,
        meta: {
          kind: step.kind, stepKey: step.key, attempt, task: current.find((m) => m.kind === 'task')?.text ?? '',
          lastText: replyTo && replyTo.author !== 'user' ? replyTo.text : null,
          additions: current.filter((m) => m.kind === 'addition').map((m) => m.text),
        },
      });
      let served: string | null = null;
      for await (const ev of abortable(events, signal)) {
        arm();
        if (ev.type === 'model' || ev.type === 'done') requireModel(settings.modelId!, ev.model);
        if (ev.type === 'text') {
          this.emit(job.chatId, { type: 'text', messageId: message.id, offset: text.length, delta: ev.delta });
          text += ev.delta;
          this.live.set(message.id, text);
          if (Date.now() - savedAt > 500) { this.store.updateMessage(message.id, { text }); savedAt = Date.now(); }
        } else if (ev.type === 'done') served = ev.model;
      }
      signal.throwIfAborted();
      if (served === null || !text.trim()) throw new ProviderError('incomplete', 'Das Modell hat keinen vollständigen Text geliefert.');
      message = this.store.updateMessage(message.id, { status: 'complete', text, modelServed: served, finishedAt: Date.now() });
      this.connections.clearLimit(provider);
      this.finishMessage(job.id, message);
      return null;
    } catch (caught) {
      const reason = signal.aborted ? signal.reason : caught;
      if (reason instanceof Stopped) {
        this.finishMessage(job.id, this.store.updateMessage(message.id, { status: 'stopped', text, finishedAt: Date.now() }));
        return null;
      }
      const err = reason instanceof ProviderError ? reason : new ProviderError('network', 'Die Verbindung zum Anbieter ist abgebrochen.');
      if (!(reason instanceof ProviderError)) log.error(`Fehler bei ${provider}`, reason);
      // Text eines anderen Modells nie unter dem Namen des gewählten stehen lassen.
      if (err.code === 'model_switched') text = '';
      const errorText = redact(err.message);
      if (!(err instanceof Blocked)) this.connections.noteFailure(provider, err);
      this.finishMessage(job.id, this.store.updateMessage(message.id, { status: 'failed', text, errorCode: err.code, errorText, finishedAt: Date.now() }));
      return { provider, stepKey: step.key, code: err.code as ErrorCode, text: errorText };
    } finally {
      clearTimeout(timer);
      this.live.delete(message.id);
    }
  }

  private finishMessage(jobId: string, message: Message) {
    this.live.delete(message.id);
    this.emitStatus(this.job(jobId), message);
  }
}

/** Beendet das Warten sofort beim Abbruch, auch wenn ein Client das Signal ignoriert. */
async function* abortable<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncIterable<T> {
  const it = source[Symbol.asyncIterator]();
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {});
  try {
    for (;;) {
      const r = await Promise.race([it.next(), aborted]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    void Promise.resolve(it.return?.()).catch(() => {});
  }
}
