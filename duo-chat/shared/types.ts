export type ProviderId = 'openai' | 'anthropic';
export const PROVIDERS: readonly ProviderId[] = ['openai', 'anthropic'];
export const PROVIDER_LABEL: Record<ProviderId, string> = { openai: 'OpenAI', anthropic: 'Claude' };
export const ACCOUNT_LABEL: Record<ProviderId, string> = { openai: 'ChatGPT', anthropic: 'Claude' };
export const otherProvider = (p: ProviderId): ProviderId => (p === 'openai' ? 'anthropic' : 'openai');

export type Slot = 'A' | 'B';
export type Mode = 'dialog' | 'direct';
export type LengthHint = 'kurz' | 'mittel' | 'ausführlich';
export type Rounds = 1 | 2 | 3;

export interface ModelSettings {
  modelId: string | null;
  effort: string | null;
  length: LengthHint;
}

export interface ChatConfig {
  mode: Mode;
  rounds: Rounds;
  /** Welches Modell im Dialog den Schlussbeitrag schreibt. */
  finalProvider: ProviderId;
  /** Welches Modell im Modus „Direkt“ antwortet. */
  directProvider: ProviderId;
  models: Record<ProviderId, ModelSettings>;
}

export type JobStatus = 'running' | 'pausing' | 'paused' | 'stopped' | 'done';
export type Phase = 'opening' | 'discussion' | 'final' | 'direct';

export type ErrorCode =
  | 'user'
  | 'addition'
  | 'restart'
  | 'timeout'
  | 'rate_limit'
  | 'extra_billing'
  | 'auth'
  | 'not_approved'
  | 'model_unavailable'
  | 'model_switched'
  | 'context_too_long'
  | 'incomplete'
  | 'network'
  | 'provider';

export interface PauseReason {
  code: ErrorCode;
  text: string;
  failures: { provider: ProviderId; stepKey: string; code: ErrorCode; text: string }[];
}

export interface Job {
  id: string;
  chatId: string;
  config: ChatConfig;
  slotA: ProviderId;
  status: JobStatus;
  phase: Phase;
  round: number;
  summarize: boolean;
  soloProvider: ProviderId | null;
  pause: PauseReason | null;
  /** Freigegebene frühere Nachrichten, die dieser Auftrag mitschickt. */
  contextIds: string[];
  createdAt: number;
}

export type MessageKind = 'task' | 'addition' | 'opening' | 'turn' | 'final' | 'direct';
export type MessageStatus = 'running' | 'complete' | 'failed' | 'stopped';

export interface Message {
  id: string;
  chatId: string;
  jobId: string;
  seq: number;
  author: ProviderId | 'user';
  target: ProviderId | 'user' | 'both';
  slot: Slot | null;
  kind: MessageKind;
  stepKey: string | null;
  attempt: number;
  round: number;
  replyToId: string | null;
  status: MessageStatus;
  text: string;
  modelRequested: string | null;
  modelServed: string | null;
  connectionId: string | null;
  errorCode: ErrorCode | null;
  errorText: string | null;
  /** Darf bei späteren Rückfragen mitgeschickt werden. */
  shared: boolean;
  createdAt: number;
  finishedAt: number | null;
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
}

export interface ChatDetail extends ChatSummary {
  config: ChatConfig;
  jobs: Job[];
  messages: Message[];
}

export interface ContextPreview {
  included: string[];
  omitted: { id: string; author: ProviderId | 'user'; excerpt: string }[];
  limitChars: number;
}

export type AccountState = 'connected' | 'disconnected' | 'expired';
export type ReleaseState = 'granted' | 'unconfirmed' | 'missing' | 'unknown';

export interface ModelView {
  id: string;
  label: string;
  description: string | null;
  /** Leer, wenn der Anbieter keine Stufen meldet. */
  efforts: string[];
  /** listed: Kennung bestätigt, Aufruf noch nicht geprüft. */
  state: 'verified' | 'listed' | 'blocked';
  reason: string | null;
  older?: boolean;
  /** Kann je nach Tarif bezahlte Zusatznutzung auslösen. Der Test braucht eine eigene Zustimmung. */
  extraCost?: boolean;
}

export interface ConnectionView {
  provider: ProviderId;
  simulated: boolean;
  /** Der Nutzer muss die Tarifbedingungen selbst bestätigen. */
  needsTerms: boolean;
  connectionId: string | null;
  account: { state: AccountState; label: string | null; text: string };
  release: { state: ReleaseState; text: string; confirmedAt: number | null };
  limit: { reached: boolean; until: number | null; text: string };
  models: ModelView[];
  modelsError: string | null;
  checkedAt: number | null;
}

export interface Blocker {
  provider: ProviderId;
  code: string;
  text: string;
}

export interface AppState {
  demo: boolean;
  sharingAck: boolean;
  loginEnabled: boolean;
  warnings: string[];
  connections: Record<ProviderId, ConnectionView>;
}

export type ConnectStep =
  | { kind: 'done' }
  | { kind: 'url'; url: string; text: string }
  /** Das offizielle Programm hat die Anmeldung selbst im Browser geöffnet. */
  | { kind: 'external'; command: string; text: string }
  | { kind: 'command'; command: string; text: string };

export type StreamEvent =
  | { type: 'snapshot'; chat: ChatDetail }
  | { type: 'status'; job: Job; message?: Message }
  | { type: 'text'; messageId: string; offset: number; delta: string };

export interface PlannedStep {
  key: string;
  kind: 'opening' | 'turn' | 'final' | 'direct';
  provider: ProviderId;
  slot: Slot | null;
  round: number;
}

/** Reihenfolge aller Beiträge eines Auftrags, ohne Rücksicht auf den Stand. */
export function planSteps(job: Pick<Job, 'config' | 'slotA' | 'soloProvider'>): PlannedStep[] {
  const { config, slotA } = job;
  if (config.mode === 'direct') {
    return [{ key: 'direct', kind: 'direct', provider: config.directProvider, slot: null, round: 0 }];
  }
  const slotB = otherProvider(slotA);
  const steps: PlannedStep[] = [
    { key: 'open:A', kind: 'opening', provider: slotA, slot: 'A', round: 0 },
    { key: 'open:B', kind: 'opening', provider: slotB, slot: 'B', round: 0 },
  ];
  for (let r = 1; r <= config.rounds; r++) {
    steps.push({ key: `r${r}:B`, kind: 'turn', provider: slotB, slot: 'B', round: r });
    steps.push({ key: `r${r}:A`, kind: 'turn', provider: slotA, slot: 'A', round: r });
  }
  const finalProvider = job.soloProvider ?? config.finalProvider;
  steps.push({
    key: 'final',
    kind: 'final',
    provider: finalProvider,
    slot: finalProvider === slotA ? 'A' : 'B',
    round: 0,
  });
  return steps;
}
