import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { randomToken } from '../crypto.ts';
import { log, redact } from '../redact.ts';
import type { Store } from '../store.ts';
import { ProviderError } from './types.ts';

// Quelle: developers.openai.com/siwc/token-sharing-open-source (Sign-in, Token reference, Accounts and sessions)
const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
const DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration';
export const API_BASE = 'https://api.openai.com/v1';
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', PLAN_SCOPE];
const REGISTRATION_CLIENT = 'dynamic_agent_client';
const APP_NAME = 'Duo Chat';
const LOGIN_TIMEOUT_MS = 10 * 60_000;

export interface OpenAICredential {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expiresAt: number;
  scopes: string[];
  label: string | null;
  /** Gesetzt, wenn der Anbieter die Erneuerung endgültig abgelehnt hat. */
  dead?: boolean;
}

interface Pending { state: string; nonce: string; verifier: string; redirectUri: string; clientId: string | null; server: Server; timer: NodeJS.Timeout }

export type FetchLike = typeof fetch;

function claims(idToken: string): Record<string, any> {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    throw new ProviderError('auth', 'OpenAI hat ein unlesbares ID-Token geliefert.');
  }
}

const page = (title: string, text: string) =>
  `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<body style="font:17px/1.5 system-ui;max-width:30rem;margin:20vh auto;padding:0 1.5rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`;

export class OpenAIOAuth {
  private pending: Pending | null = null;
  private refreshing: Promise<OpenAICredential> | null = null;
  private readonly store: Store;
  private readonly port: number;
  private readonly fetch: FetchLike;

  constructor(store: Store, port: number, fetchImpl: FetchLike = fetch) {
    this.store = store;
    this.port = port;
    this.fetch = fetchImpl;
  }

  credential(): OpenAICredential | null { return this.store.loadCredential<OpenAICredential>('openai'); }

  /** Eigene, dauerhafte Kennung dieses Servers. Kein Zugangsdatum. */
  private hostId(): string {
    let id = this.store.getMeta('openai_host_id');
    if (!id) {
      id = randomUUID();
      this.store.setMeta('openai_host_id', id);
    }
    return id;
  }

  /** Startet Anmeldung oder Erneuerung mit PKCE und liefert die Adresse für den Browser. */
  async start(onConnected: () => void): Promise<string> {
    this.cancel();
    const known = this.credential();
    const verifier = randomToken(48);
    const state = randomToken();
    const nonce = randomToken();
    const redirectUri = `http://127.0.0.1:${this.port}/auth/callback`;

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', redirectUri);
      if (req.method !== 'GET' || url.pathname !== '/auth/callback') { res.writeHead(404).end(); return; }
      this.finish(url.searchParams, onConnected).then(
        () => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page('ChatGPT ist verbunden', 'Du kannst dieses Fenster schließen und zu Duo Chat zurückkehren.')),
        (err) => {
          log.error('ChatGPT-Anmeldung fehlgeschlagen', err);
          res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(page('Anmeldung nicht abgeschlossen', 'Starte sie in Duo Chat unter „Einstellungen“ erneut. Der Grund steht im Server-Protokoll.'));
        },
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => reject(new ProviderError('network', `Port ${this.port} ist belegt. Setze DUO_OAUTH_PORT auf einen freien Port.`)));
      server.listen(this.port, '127.0.0.1', resolve);
    });
    const timer = setTimeout(() => this.cancel(), LOGIN_TIMEOUT_MS);
    timer.unref();
    this.pending = { state, nonce, verifier, redirectUri, clientId: known?.clientId ?? null, server, timer };

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: known?.clientId ?? REGISTRATION_CLIENT,
      redirect_uri: redirectUri,
      scope: SCOPES.join(' '),
      resource: API_BASE,
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ext_agent_host_id: this.hostId(),
    });
    if (!known) params.set('agent_name_hint', APP_NAME);
    return `${AUTHORIZE_URL}?${params}`;
  }

  cancel() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.server.close();
    this.pending = null;
  }

  private async finish(query: URLSearchParams, onConnected: () => void) {
    const p = this.pending;
    if (!p || query.get('state') !== p.state) throw new ProviderError('auth', 'Unbekannter oder abgelaufener Anmeldeversuch.');
    this.cancel();
    if (query.get('error')) throw new ProviderError('auth', `OpenAI meldet: ${query.get('error')}`);
    const code = query.get('code');
    const clientId = query.get('client_id') ?? p.clientId;
    if (!code || !clientId || clientId === REGISTRATION_CLIENT) throw new ProviderError('auth', 'Der Rücksprung enthält keine ausgestellte Client-Kennung.');
    const token = await this.token({
      grant_type: 'authorization_code', client_id: clientId, code, code_verifier: p.verifier, redirect_uri: p.redirectUri, resource: API_BASE,
    });
    const id = claims(token.id_token);
    const audience = Array.isArray(id.aud) ? id.aud : [id.aud];
    if (id.nonce !== p.nonce || !audience.includes(clientId) || !(id.exp * 1000 > Date.now())) {
      throw new ProviderError('auth', 'Das ID-Token passt nicht zu dieser Anmeldung.');
    }
    this.save(clientId, token, null);
    onConnected();
  }

  private async token(form: Record<string, string>): Promise<Record<string, any>> {
    let res: Response;
    try {
      res = await this.fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ProviderError('network', 'Der Anmeldedienst von OpenAI ist nicht erreichbar.');
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      const reason = typeof body.error === 'string' ? body.error : (body.error?.code ?? `HTTP ${res.status}`);
      throw new ProviderError(res.status >= 500 ? 'network' : 'auth', redact(`OpenAI lehnt die Anmeldung ab (${reason}).`));
    }
    if (!body.access_token || !body.id_token && form.grant_type === 'authorization_code') throw new ProviderError('auth', 'OpenAI hat kein vollständiges Token geliefert.');
    return body;
  }

  private save(clientId: string, token: Record<string, any>, previous: OpenAICredential | null): OpenAICredential {
    const idToken = token.id_token ?? previous?.idToken ?? '';
    const credential: OpenAICredential = {
      clientId,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? previous?.refreshToken ?? '',
      idToken,
      expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000,
      scopes: typeof token.scope === 'string' ? token.scope.split(' ') : (previous?.scopes ?? []),
      label: (idToken ? claims(idToken).email : null) ?? previous?.label ?? null,
    };
    this.store.saveCredential('openai', credential);
    return credential;
  }

  /** Gültiges Zugriffstoken. Erneuerungen laufen nacheinander, weil das Refresh-Token wechselt. */
  async accessToken(): Promise<string> {
    const current = this.credential();
    if (!current) throw new ProviderError('auth', 'ChatGPT ist nicht verbunden.');
    if (current.dead) throw new ProviderError('auth', 'Die ChatGPT-Anmeldung ist abgelaufen. Erneuere die Verbindung.');
    if (!current.scopes.includes(PLAN_SCOPE)) throw new ProviderError('not_approved', 'Die Berechtigung zur Nutzung deines ChatGPT-Tarifs fehlt.');
    if (current.expiresAt - Date.now() > 60_000) return current.accessToken;
    this.refreshing ??= this.refresh(current).finally(() => { this.refreshing = null; });
    return (await this.refreshing).accessToken;
  }

  private async refresh(current: OpenAICredential): Promise<OpenAICredential> {
    try {
      const token = await this.token({
        grant_type: 'refresh_token', client_id: current.clientId, refresh_token: current.refreshToken, resource: API_BASE,
      });
      // Während der Erneuerung getrennt: nichts wieder anlegen.
      if (!this.credential()) throw new ProviderError('auth', 'ChatGPT wurde getrennt.');
      return this.save(current.clientId, token, current);
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'auth' && this.credential()) {
        this.store.saveCredential('openai', { ...current, dead: true });
      }
      throw err;
    }
  }

  /** Widerruft beim Anbieter und löscht danach in jedem Fall die lokalen Daten. */
  async disconnect(): Promise<boolean> {
    this.cancel();
    const current = this.credential();
    this.store.deleteCredential('openai');
    if (!current?.refreshToken) return false;
    try {
      const discovery = (await (await this.fetch(DISCOVERY_URL, { signal: AbortSignal.timeout(15_000) })).json()) as Record<string, any>;
      const endpoint = new URL(discovery.revocation_endpoint);
      if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.openai.com')) return false;
      const res = await this.fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: current.refreshToken, token_type_hint: 'refresh_token', client_id: current.clientId }),
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
