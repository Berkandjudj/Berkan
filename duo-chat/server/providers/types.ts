import type { AccountState, ConnectStep, ErrorCode, LengthHint, ProviderId, ReleaseState } from '../../shared/types.ts';

export class ProviderError extends Error {
  readonly code: ErrorCode;
  /** Zeitpunkt, ab dem das Limit laut Anbieter wieder frei ist. */
  readonly until: number | null;
  constructor(code: ErrorCode, message: string, until: number | null = null) {
    super(message);
    this.code = code;
    this.until = until;
  }
}

export interface StreamRequest {
  model: string;
  system: string;
  prompt: string;
  effort: string | null;
  length: LengthHint;
  signal: AbortSignal;
  /** Nur für Protokoll und Simulation. Echte Anbieter erhalten allein system und prompt. */
  meta: { kind: string; stepKey: string; attempt: number; task: string; lastText: string | null; additions: string[] };
}

export type ProviderEvent =
  | { type: 'text'; delta: string }
  /** Lebenszeichen ohne sichtbaren Text, etwa während des Nachdenkens. */
  | { type: 'alive' }
  /** Der Anbieter nennt das Modell, das gerade antwortet. Kommt schon vor dem ersten Text. */
  | { type: 'model'; model: string }
  | { type: 'done'; model: string };

export interface AccountStatus {
  state: AccountState;
  label: string | null;
  text: string;
  /** Was sich technisch über die Freigabe zur Modellnutzung sagen lässt. */
  release: { state: Exclude<ReleaseState, 'unconfirmed'>; text: string };
}

export interface CatalogModel {
  id: string;
  label: string;
  description: string | null;
  efforts: string[];
  /** Ältere Version, im Menü eingeklappt. */
  older?: boolean;
  /** Kann je nach Tarif bezahlte Zusatznutzung auslösen. */
  extraCost?: boolean;
}

export interface DisconnectResult { revoked: boolean; text: string }

/** Gemeinsame Schnittstelle. Jeder Anbieter hält seine Zugangsdaten für sich. */
export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly simulated: boolean;
  /** Echte Tarifzugänge brauchen die ausdrückliche Bestätigung des Nutzers. */
  readonly needsTerms: boolean;
  status(): Promise<AccountStatus>;
  listModels(): Promise<CatalogModel[]>;
  stream(req: StreamRequest): AsyncIterable<ProviderEvent>;
  /** Startet Einrichtung oder Erneuerung. onConnected meldet eine Anmeldung, die später abschließt. */
  connect(onConnected: () => void): Promise<ConnectStep>;
  disconnect(): Promise<DisconnectResult>;
}
