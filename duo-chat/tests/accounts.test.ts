import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, stripPaidApiEnv } from '../server/config.ts';
import { Connections, sameModel } from '../server/connections.ts';
import { AnthropicAdapter, judgeAuth, readClaudeMessage } from '../server/providers/anthropic.ts';
import { claudeEnv } from '../server/providers/claude-cli.ts';
import { formatModels, mergeModels, parseModels, parseStatusPage } from '../server/providers/claude-models.ts';
import { PLAN_SCOPE } from '../server/providers/openai-oauth.ts';
import { OpenAIAdapter } from '../server/providers/openai.ts';
import { ProviderError, type ProviderAdapter, type StreamRequest } from '../server/providers/types.ts';
import { redact } from '../server/redact.ts';
import { Store } from '../server/store.ts';
import { KEY, chatConfig, key, setup, tempDir, until } from './helpers.ts';

describe('Konten und Freigabe', () => {
  it('startet ohne verbundenes Konto keinen Aufruf', async () => {
    const t = await setup({ connect: ['openai'] });
    const chat = t.store.createChat(chatConfig());
    expect(() => t.orchestrator.createJob(chat.id, { clientKey: key(), text: 'x' })).toThrow(/nicht starten/);
    expect(t.calls).toHaveLength(0);
    expect(t.store.getChat(chat.id)!.messages).toHaveLength(0);
  });

  it('trennt ein Konto, ohne das andere abzumelden, auch über einen Neustart', async () => {
    const file = path.join(tempDir(), 'x.db');
    const t = await setup({ file });
    const before = t.connections.view('anthropic').connectionId;
    await t.connections.disconnect('openai');
    expect(t.connections.view('openai').account.state).toBe('disconnected');
    expect(t.connections.view('anthropic')).toMatchObject({ connectionId: before, account: { state: 'connected' } });
    t.close();
    const again = await setup({ file, connect: [] });
    expect(again.connections.view('openai').account.state).toBe('disconnected');
    expect(again.connections.view('anthropic')).toMatchObject({ connectionId: before, account: { state: 'connected' } });
  });

  it('verlangt den Hinweis zur Weitergabe vor dem ersten Dialog', async () => {
    const t = await setup();
    t.store.db.exec("DELETE FROM meta WHERE key = 'sharing_ack'");
    const chat = t.store.createChat(chatConfig());
    expect(() => t.orchestrator.createJob(chat.id, { clientKey: key(), text: 'x' })).toThrow(/beide Anbieter/);
  });

  it('legt Berechtigungen nur verschlüsselt ab', () => {
    const dir = tempDir();
    const store = new Store(path.join(dir, 'x.db'), KEY);
    store.saveCredential('openai', { token: 'GEHEIMES-TOKEN' });
    const raw = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'latin1')).join('');
    expect(raw).not.toContain('GEHEIMES-TOKEN');
    expect(raw).not.toContain(KEY);
    expect(store.loadCredential('openai')).toEqual({ token: 'GEHEIMES-TOKEN' });
    // Das Paket eines Anbieters lässt sich nicht dem anderen unterschieben.
    store.db.exec("INSERT INTO credentials SELECT 'anthropic', blob FROM credentials");
    expect(() => store.loadCredential('anthropic')).toThrow();
    store.close();
  });
});

describe('Sperre gegen automatische API-Umschaltung', () => {
  it('entfernt Variablen, die eine bezahlte API aktivieren', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/bin', ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', OPENAI_API_KEY: 'x', OPENAI_BASE_URL: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_OAUTH_TOKEN: 'x' };
    expect(stripPaidApiEnv(env)).toHaveLength(6);
    expect(Object.keys(env)).toEqual(['PATH']);
  });

  it('gibt dem Claude-Programm nur eine Positivliste weiter', () => {
    const env = claudeEnv(tempDir(), { PATH: '/bin', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', DUO_SECRET_KEY: 'x' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    expect(env).not.toHaveProperty('DUO_SECRET_KEY');
    expect(env).toMatchObject({ CLAUDE_CODE_MAX_RETRIES: '0', CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' });
  });

  it('bricht ab, wenn Claude Schlüssel, Zusatznutzung oder ein anderes Modell verwenden will', () => {
    const read = (m: unknown) => () => readClaudeMessage(m as any, { served: null });
    const init = { type: 'system', subtype: 'init', tools: [], mcp_servers: [], model: 'm', apiKeySource: 'none' };
    expect(read(init)()).toEqual({ type: 'alive' });
    expect(read({ ...init, apiKeySource: 'ANTHROPIC_API_KEY' })).toThrow(/API-Schlüssel/);
    expect(read({ ...init, tools: ['Bash'] })).toThrow(/Werkzeuge/);
    expect(read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', isUsingOverage: true } })).toThrow(/Zusatznutzung/);
    expect(read({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } })).toThrow(/Nutzungslimit/);
    expect(read({ type: 'system', subtype: 'model_refusal_fallback', fallback_model: 'y' })).toThrow(/anderes Modell/);
    // Gedankengänge erzeugen keinen sichtbaren Text.
    expect(read({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'geheim' } } })()).toEqual({ type: 'alive' });
  });

  it('liest nur aktive Modelle aus der offiziellen Liste und übergibt sie über .env', () => {
    const row = ([name, state]: string[]) => `| claude-${name} | ${state} | N/A |`;
    const page = ['| API model name | Current state | Deprecated |', ...[
      ['fable-9', 'Active'], ['opus-9-1', 'Active'], ['opus-9-2', 'Active'], ['opus-4-6', 'Active'], ['opus-3-20250101', 'Retired'],
      ['opus-4-5-20250101', 'Deprecated'], ['geheim-9', 'Active'], ['haiku-4-5-20250101', 'Active'],
    ].map(row)].join('\n');
    const models = parseStatusPage(page);
    expect(models.map((m) => [m.label, !!m.older, !!m.extraCost, m.efforts.length])).toEqual([
      ['Opus 9.2', false, false, 5], ['Opus 9.1', true, false, 5], ['Opus 4.6', true, false, 4], ['Haiku 4.5', false, false, 0], ['Fable 9', false, true, 5],
    ]);
    expect(parseModels(formatModels(models))).toEqual(models);
    expect(() => parseModels('nur ein Name')).toThrow(/DUO_CLAUDE_MODELS/);
    const reported = [{ id: 'claude-opus-9-2[1m]', label: 'Opus', description: null, efforts: [] }, { id: 'neu', label: 'Neu', description: null, efforts: [] }];
    expect(mergeModels(models, reported).map((m) => m.label)).toEqual([...models.map((m) => m.label), 'Neu']);
  });

  it('testet ein Modell mit möglichen Zusatzkosten nur nach Zustimmung und sperrt bei Abrechnung nur dieses', async () => {
    const store = new Store(path.join(tempDir(), 'x.db'), 'a'.repeat(64));
    let calls = 0;
    const model = { id: 'teuer', label: 'Teuer', description: null, efforts: [], extraCost: true };
    const adapter = {
      id: 'anthropic', simulated: false, needsTerms: false,
      status: async () => ({ state: 'connected', label: null, text: '', release: { state: 'granted', text: '' } }),
      listModels: async () => [model],
      async *stream() { calls++; throw new ProviderError('extra_billing', 'Zusatznutzung'); },
    } as unknown as ProviderAdapter;
    const connections = new Connections(store, { openai: adapter, anthropic: adapter });
    await connections.check('anthropic');
    await expect(connections.probe('anthropic', 'teuer')).rejects.toMatchObject({ code: 'extra_billing' });
    expect(calls).toBe(0);
    const view = await connections.probe('anthropic', 'teuer', true);
    expect(calls).toBe(1);
    expect(view.models[0]!.state).toBe('blocked');
    expect(view.limit.reached).toBe(false);
  });

  it('erkennt fremde Claude-Zugänge und nutzt sie nicht', () => {
    const own = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' };
    expect(judgeAuth(own, true).state).toBe('connected');
    expect(judgeAuth(own, false).state).toBe('disconnected');
    for (const authMethod of ['oauth_token', 'api_key', 'api_key_helper']) expect(judgeAuth({ ...own, authMethod }, true).state).toBe('disconnected');
    expect(judgeAuth({ ...own, apiProvider: 'bedrock' }, true).state).toBe('disconnected');
  });

  it('startet die Claude-Anmeldung per Knopf, ohne Schlüssel weiterzugeben oder mitzulesen', async () => {
    const dir = tempDir();
    const program = path.join(dir, 'programm');
    const login = async (script: string, env: NodeJS.ProcessEnv = { BROWSER: 'x' }) => {
      writeFileSync(program, `#!/bin/sh\n${script}\n`, { mode: 0o700 });
      let connected = 0;
      const adapter = new AnthropicAdapter(dir, { loginProgram: () => program, source: { PATH: process.env.PATH, ANTHROPIC_API_KEY: 'x', ...env } });
      const step = await adapter.connect(() => { connected++; });
      return { step, connected: () => connected };
    };
    const ok = await login(`echo "$@" > ${dir}/args; env > ${dir}/env`);
    expect(ok.step).toEqual({ kind: 'done' });
    expect(ok.connected()).toBe(1);
    expect(readFileSync(path.join(dir, 'args'), 'utf8')).toBe('auth login --claudeai\n');
    expect(readFileSync(path.join(dir, 'env'), 'utf8')).not.toContain('ANTHROPIC_API_KEY');
    await expect(login('exit 1')).rejects.toThrow(/nicht starten/);
    const slow = await login('sleep 1.6');
    expect(slow.step.kind).toBe('external');
    expect(slow.connected()).toBe(0);
    await until(() => slow.connected() === 1);
    if (process.platform === 'linux') expect((await login('exit 0', {})).step.kind).toBe('command');
  });

  it('meldet mit dem echten Claude-Programm ohne eigene Anmeldung „nicht verbunden“', async () => {
    const adapter = new AnthropicAdapter(tempDir());
    expect((await adapter.status()).state).toBe('disconnected');
    await expect(adapter.listModels()).rejects.toThrow();
  }, 40_000);
});

const jwt = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

/** Nachgebauter Anbieter hinter fetch. Der Ablauf bis zum Token läuft echt, nur das Netz fehlt. */
function fakeOpenAI(opts: { scope?: string; responses?: () => Response } = {}) {
  const requests: { url: string; auth: string | null; body: string }[] = [];
  let nonce = '';
  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = String(init.body ?? '');
    requests.push({ url, auth: new Headers(init.headers).get('authorization'), body });
    if (url.endsWith('/oauth/token')) {
      return Response.json({
        access_token: `access-${requests.length}`, refresh_token: `refresh-${requests.length}`, expires_in: 3600,
        id_token: jwt({ nonce, aud: 'client-1', exp: Date.now() / 1000 + 600, email: 'ich@example.org' }),
        scope: opts.scope ?? `openid ${PLAN_SCOPE}`,
      });
    }
    if (url.endsWith('/openid-configuration')) return Response.json({ revocation_endpoint: 'https://auth.openai.com/revoke' });
    if (url.endsWith('/revoke')) return new Response('', { status: 200 });
    if (url.endsWith('/models')) return Response.json({ models: [{ slug: 'modell-x', display_name: 'Modell X', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] }, { slug: 'intern', visibility: 'hide' }] });
    if (url.endsWith('/responses')) return opts.responses!();
    throw new Error(`unerwartet: ${url}`);
  }) as typeof fetch;
  return { requests, fetchImpl, setNonce: (n: string) => { nonce = n; } };
}

const sse = (...events: object[]) => new Response(events.map((e: any) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const request = (): StreamRequest => ({ model: 'modell-x', system: 'S', prompt: 'P', effort: null, length: 'kurz', signal: new AbortController().signal, meta: { kind: 'turn', stepKey: 'x', attempt: 1, task: '', lastText: null, additions: [] } });

let port = 24_100 + (process.pid % 500);
async function login(fake: ReturnType<typeof fakeOpenAI>) {
  const store = new Store(':memory:', KEY);
  const adapter = new OpenAIAdapter(store, ++port, fake.fetchImpl);
  const step = await adapter.connect(() => {});
  const url = new URL((step as { url: string }).url);
  fake.setNonce(url.searchParams.get('nonce')!);
  const redirect = url.searchParams.get('redirect_uri')!;
  const back = (state: string) => fetch(`${redirect}?code=c0de&client_id=client-1&state=${state}`);
  return { store, adapter, url, back };
}

describe('ChatGPT-Anmeldung (Anbieter nachgebaut)', () => {
  it('nutzt PKCE, prüft state und speichert erst danach', async () => {
    const fake = fakeOpenAI();
    const { store, adapter, url, back } = await login(fake);
    expect(url.origin + url.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect((await back('falsch')).status).toBe(400);
    expect(store.loadCredential('openai')).toBeNull();
    expect((await back(url.searchParams.get('state')!)).status).toBe(200);
    expect(await adapter.status()).toMatchObject({ state: 'connected', release: { state: 'granted' } });
    expect(await adapter.listModels()).toEqual([{ id: 'modell-x', label: 'Modell X', description: null, efforts: ['low'] }]);
  });

  it('unterscheidet Anmeldung und fehlende Tarifnutzung', async () => {
    const { adapter, url, back, store } = await login(fakeOpenAI({ scope: 'openid email' }));
    await back(url.searchParams.get('state')!);
    expect(await adapter.status()).toMatchObject({ state: 'connected', release: { state: 'missing' } });
    await expect(adapter.listModels()).rejects.toMatchObject({ code: 'not_approved' });
    const c = new Connections(store, { openai: adapter, anthropic: adapter as any });
    await c.check('openai');
    expect(c.accountBlockers('openai')[0]!.code).toBe('release');
  });

  it('verlangt bei echten Konten die Bestätigung der Bedingungen und einen Testaufruf', async () => {
    const fake = fakeOpenAI({ responses: () => sse({ type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed', response: { model: 'modell-x-2026-01-31' } }) });
    const { adapter, url, back, store } = await login(fake);
    await back(url.searchParams.get('state')!);
    const c = new Connections(store, { openai: adapter, anthropic: adapter as any });
    await c.check('openai');
    expect(c.view('openai').release.state).toBe('unconfirmed');
    await expect(c.probe('openai', 'modell-x')).rejects.toThrow(/Bestätige/);
    c.confirmRelease('openai', true);
    expect(c.blockers('openai', 'modell-x', null)[0]!.text).toMatch(/noch nicht geprüft/);
    await c.probe('openai', 'modell-x');
    expect(c.blockers('openai', 'modell-x', null)).toEqual([]);
    expect(c.blockers('openai', 'modell-x', 'high')[0]!.code).toBe('effort');
    expect(c.blockers('openai', 'erfunden', null)[0]!.code).toBe('model');
  });

  it('sendet nur mit dem Tarif-Token und wiederholt Fehler nicht selbst', async () => {
    const fake = fakeOpenAI({ responses: () => Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } }, { status: 429 }) });
    const { adapter, url, back } = await login(fake);
    await back(url.searchParams.get('state')!);
    await expect((async () => { for await (const _ of adapter.stream(request())); })()).rejects.toMatchObject({ code: 'rate_limit' });
    const sent = fake.requests.filter((r) => r.url.endsWith('/responses'));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.openai.com/v1/responses');
    expect(sent[0]!.auth).toMatch(/^Bearer access-/);
    expect(JSON.parse(sent[0]!.body)).toMatchObject({ store: false, stream: true });
    expect(JSON.parse(sent[0]!.body)).not.toHaveProperty('max_output_tokens');
  });

  it('wertet erst response.completed als Erfolg', async () => {
    const fake = fakeOpenAI({ responses: () => sse({ type: 'response.output_text.delta', delta: 'halb' }) });
    const { adapter, url, back } = await login(fake);
    await back(url.searchParams.get('state')!);
    await expect((async () => { for await (const _ of adapter.stream(request())); })()).rejects.toMatchObject({ code: 'incomplete' });
  });

  it('erneuert bei zwei gleichzeitigen Anfragen nur einmal', async () => {
    const fake = fakeOpenAI();
    const { adapter, url, back, store } = await login(fake);
    await back(url.searchParams.get('state')!);
    store.saveCredential('openai', { ...store.loadCredential<any>('openai'), expiresAt: 0 });
    fake.requests.length = 0;
    await Promise.all([adapter.oauth.accessToken(), adapter.oauth.accessToken()]);
    expect(fake.requests).toHaveLength(1);
  });

  it('löscht beim Trennen lokal und widerruft beim Anbieter', async () => {
    const fake = fakeOpenAI();
    const { adapter, url, back, store } = await login(fake);
    await back(url.searchParams.get('state')!);
    expect((await adapter.disconnect()).revoked).toBe(true);
    expect(store.loadCredential('openai')).toBeNull();
    expect(fake.requests.at(-1)!.body).toContain('token_type_hint=refresh_token');
  });
});

describe('Kleinteile', () => {
  it('vergleicht Modellkennungen streng, aber mit Datumsausgabe', () => {
    expect(sameModel('a-1', 'a-1-20260131')).toBe(true);
    expect(sameModel('a-1', 'a-1-2026-01-31')).toBe(true);
    expect(sameModel('a-1', 'a-1-mini')).toBe(false);
    expect(sameModel('a-1', '')).toBe(false);
  });
  it('entfernt Zugangsdaten aus Texten', () => {
    const out = redact(`Bearer abcdefghijkl refresh_token=geheim123456 sk-abcdefgh12345 ${jwt({ a: 1 }).replace('h.', 'eyJhbGciOiJ9.')}`);
    for (const s of ['abcdefghijkl', 'geheim123456', 'sk-abc', 'eyJhb']) expect(out).not.toContain(s);
  });
  it('lehnt unsichere Konfiguration ab', () => {
    expect(() => loadConfig({ DUO_MODE: 'live' })).toThrow(/DUO_SECRET_KEY/);
    expect(() => loadConfig({ DUO_ALLOWED_HOST: 'x.ts.net' })).toThrow(/Passwort/);
    expect(loadConfig({}).demo).toBe(true);
  });
});
