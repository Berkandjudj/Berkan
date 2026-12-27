import OpenAI from 'openai';
import type { ConnectStep } from '../../shared/types.ts';
import { redact } from '../redact.ts';
import type { Store } from '../store.ts';
import { API_BASE, OpenAIOAuth, PLAN_SCOPE, type FetchLike } from './openai-oauth.ts';
import { ProviderError, type AccountStatus, type CatalogModel, type DisconnectResult, type ProviderAdapter, type ProviderEvent, type StreamRequest } from './types.ts';

/** Fehlerkennungen aus developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery */
export function mapOpenAIError(code: string | null | undefined, status: number | undefined, message: string): ProviderError {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return new ProviderError('rate_limit', 'Das Nutzungslimit für diese App ist erreicht. Details stehen in ChatGPT unter Einstellungen, Nutzung.');
    case 'subscription_sharing_user_not_eligible':
      return new ProviderError('not_approved', 'OpenAI gibt die Tarifnutzung für dieses Konto oder diesen Arbeitsbereich nicht frei.');
    case 'chatpass_v2_scope_not_authorized':
    case 'chatpass_v2_invalid_authorization_context':
    case 'subscription_sharing_route_not_supported':
      return new ProviderError('not_approved', `OpenAI hat diese Anfrage nicht freigegeben (${code}).`);
    case 'subscription_sharing_invalid_user':
      return new ProviderError('auth', 'OpenAI erkennt die Anmeldung nicht an. Erneuere die Verbindung.');
    case 'subscription_sharing_unsupported_capability':
      return new ProviderError('model_unavailable', 'Dieses Modell oder eine gewählte Einstellung wird über deinen Tarif nicht unterstützt.');
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return new ProviderError('provider', 'OpenAI kann die Nutzung gerade nicht prüfen. Versuche es später erneut.');
    case 'model_not_found':
      return new ProviderError('model_unavailable', 'Dieses Modell ist für dein Konto nicht verfügbar.');
  }
  if (status === 401) return new ProviderError('auth', 'OpenAI erkennt die Anmeldung nicht an. Erneuere die Verbindung.');
  if (status === 403) return new ProviderError('not_approved', 'OpenAI hat diese Anfrage nicht freigegeben.');
  if (status === 429) return new ProviderError('rate_limit', 'OpenAI meldet ein Nutzungslimit.');
  return new ProviderError(status === undefined ? 'network' : 'provider', redact(`OpenAI meldet einen Fehler: ${message}`).slice(0, 300));
}

const toProviderError = (err: unknown): unknown =>
  err instanceof OpenAI.APIUserAbortError ? err
    : err instanceof OpenAI.APIError ? mapOpenAIError(err.code, err.status, err.message)
      : err;

export class OpenAIAdapter implements ProviderAdapter {
  readonly id = 'openai' as const;
  readonly simulated = false;
  readonly needsTerms = true;
  readonly oauth: OpenAIOAuth;
  private readonly fetch: FetchLike;

  constructor(store: Store, oauthPort: number, fetchImpl: FetchLike = fetch) {
    this.fetch = fetchImpl;
    this.oauth = new OpenAIOAuth(store, oauthPort, fetchImpl);
  }

  async status(): Promise<AccountStatus> {
    const c = this.oauth.credential();
    if (!c) {
      return { state: 'disconnected', label: null, text: 'Nicht angemeldet.', release: { state: 'unknown', text: 'Erst nach der Anmeldung prüfbar.' } };
    }
    const planScope = c.scopes.includes(PLAN_SCOPE);
    return {
      state: c.dead ? 'expired' : 'connected',
      label: c.label,
      text: c.dead ? 'Die Anmeldung ist abgelaufen oder wurde widerrufen.' : 'Mit „Sign in with ChatGPT“ angemeldet.',
      release: planScope
        ? { state: 'granted', text: `OpenAI hat die Tarifnutzung erteilt (${PLAN_SCOPE}).` }
        : { state: 'missing', text: `Angemeldet, aber ohne Tarifnutzung. Es fehlt die Berechtigung ${PLAN_SCOPE}.` },
    };
  }

  async connect(onConnected: () => void): Promise<ConnectStep> {
    return {
      kind: 'url',
      url: await this.oauth.start(onConnected),
      text: 'Melde dich im neuen Fenster bei ChatGPT an. Der Link gilt zehn Minuten.',
    };
  }

  async disconnect(): Promise<DisconnectResult> {
    const revoked = await this.oauth.disconnect();
    return {
      revoked,
      text: revoked
        ? 'Lokale Zugangsdaten gelöscht und bei OpenAI widerrufen.'
        : 'Lokale Zugangsdaten gelöscht. Der Widerruf bei OpenAI ist nicht bestätigt. Entferne „Duo Chat“ zusätzlich in deinen ChatGPT-Einstellungen.',
    };
  }

  async listModels(): Promise<CatalogModel[]> {
    const token = await this.oauth.accessToken();
    let res: Response;
    try {
      res = await this.fetch(`${API_BASE}/models`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new ProviderError('network', 'OpenAI ist nicht erreichbar.');
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) throw mapOpenAIError(body.error?.code, res.status, body.error?.message ?? `HTTP ${res.status}`);
    const rows: Record<string, any>[] = Array.isArray(body.models) ? body.models : Array.isArray(body.data) ? body.data : [];
    return rows
      .filter((m) => m.visibility === undefined || m.visibility === 'list')
      .map((m) => ({
        id: String(m.slug ?? m.id ?? ''),
        label: String(m.display_name ?? m.slug ?? m.id ?? ''),
        description: typeof m.description === 'string' ? m.description : null,
        // Nur anbieten, was der Katalog selbst nennt.
        efforts: Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map((l: any) => (typeof l === 'string' ? l : l?.effort)).filter((l: unknown) => typeof l === 'string')
          : [],
      }))
      .filter((m) => m.id);
  }

  async *stream(req: StreamRequest): AsyncIterable<ProviderEvent> {
    const token = await this.oauth.accessToken();
    // Die App arbeitet nur mit dem OAuth-Token des Tarifs, nie mit einem API-Schlüssel.
    if (token.startsWith('sk-')) throw new ProviderError('extra_billing', 'Ein API-Schlüssel wurde abgelehnt. Diese App nutzt keine bezahlte API.');
    const client = new OpenAI({
      apiKey: token, baseURL: API_BASE, organization: null, project: null, maxRetries: 0, logLevel: 'off', fetch: this.fetch,
    });
    try {
      const events = await client.responses.create(
        {
          model: req.model,
          instructions: req.system,
          input: [{ role: 'user', content: req.prompt }],
          store: false,
          stream: true,
          ...(req.effort ? { reasoning: { effort: req.effort as any } } : {}),
        },
        { signal: req.signal },
      );
      for await (const ev of events) {
        switch (ev.type) {
          case 'response.output_text.delta':
          case 'response.refusal.delta':
            yield { type: 'text', delta: ev.delta };
            break;
          case 'response.created':
            yield ev.response.model ? { type: 'model', model: ev.response.model } : { type: 'alive' };
            break;
          case 'response.completed':
            yield { type: 'done', model: ev.response.model };
            return;
          case 'response.failed':
            throw mapOpenAIError(ev.response.error?.code, 0, ev.response.error?.message ?? 'Antwort abgebrochen');
          case 'response.incomplete':
            throw new ProviderError('incomplete', 'OpenAI hat die Antwort vorzeitig beendet.');
          case 'error':
            throw mapOpenAIError(ev.code, 0, ev.message);
          default:
            yield { type: 'alive' };
        }
      }
    } catch (err) {
      throw toProviderError(err);
    }
    throw new ProviderError('incomplete', 'Die Verbindung zu OpenAI endete ohne Abschlussmeldung.');
  }
}
