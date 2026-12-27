import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppState, ChatConfig, StreamEvent } from '../shared/types.ts';
import type { Config } from './config.ts';
import type { Connections } from './connections.ts';
import { randomToken, sha256, verifyPassword } from './crypto.ts';
import { exportMarkdown } from './exporter.ts';
import { Conflict, type Orchestrator } from './orchestrator.ts';
import { ProviderError } from './providers/types.ts';
import { log } from './redact.ts';
import type { Store } from './store.ts';

const Provider = z.enum(['openai', 'anthropic']);
const Settings = z.object({ modelId: z.string().max(200).nullable(), effort: z.string().max(40).nullable(), length: z.enum(['kurz', 'mittel', 'ausführlich']) });
const ConfigBody = z.object({
  mode: z.enum(['dialog', 'direct']),
  rounds: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  finalProvider: Provider,
  directProvider: Provider,
  models: z.object({ openai: Settings, anthropic: Settings }),
});
const Key = z.string().min(8).max(100);
const SESSION_MS = 30 * 24 * 3600_000;

const DEFAULT_CONFIG: ChatConfig = {
  mode: 'dialog', rounds: 2, finalProvider: 'anthropic', directProvider: 'anthropic',
  models: { openai: { modelId: null, effort: null, length: 'mittel' }, anthropic: { modelId: null, effort: null, length: 'mittel' } },
};

// Nur in der Simulation vorbelegt. Echte Modelle wählt immer der Nutzer.
const DEMO_CONFIG: ChatConfig = {
  ...DEFAULT_CONFIG,
  models: {
    openai: { ...DEFAULT_CONFIG.models.openai, modelId: 'simulation-openai-1' },
    anthropic: { ...DEFAULT_CONFIG.models.anthropic, modelId: 'simulation-anthropic-1' },
  },
};

export interface AppDeps { config: Config; store: Store; connections: Connections; orchestrator: Orchestrator; warnings: string[] }

export function buildApp({ config, store, connections, orchestrator, warnings }: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  const hosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`]);
  if (config.allowedHost) hosts.add(config.allowedHost);
  let failedLogins: number[] = [];

  const sessionOf = (req: FastifyRequest) => /(?:^|;\s*)duo_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const loggedIn = (req: FastifyRequest) => {
    if (!config.passwordHash) return true;
    const token = sessionOf(req);
    return !!token && store.hasSession(sha256(token));
  };

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    // Nur bekannte Namen, damit keine fremde Website per DNS auf den lokalen Server zeigt.
    if (!hosts.has((req.headers.host ?? '').toLowerCase())) {
      return reply.code(403).send({ code: 'host', message: 'Dieser Hostname ist nicht freigegeben. Trage ihn als DUO_ALLOWED_HOST ein.' });
    }
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (req.headers['x-duo'] !== '1' || (origin && !(URL.canParse(origin) && hosts.has(new URL(origin).host)))) {
        return reply.code(403).send({ code: 'origin', message: 'Anfrage von einer fremden Seite abgelehnt.' });
      }
    }
    if (req.url !== '/api/login' && !loggedIn(req)) return reply.code(401).send({ code: 'login', message: 'Bitte anmelden.' });
  });

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof Conflict) {
      const status = err.code === 'not_found' ? 404 : err.code === 'too_long' ? 413 : err.code === 'empty' ? 400 : 409;
      return reply.code(status).send({ code: err.code, message: err.message, details: err.details });
    }
    if (err instanceof ProviderError) return reply.code(502).send({ code: err.code, message: err.message });
    if (err instanceof z.ZodError) return reply.code(400).send({ code: 'invalid', message: 'Ungültige Eingabe.' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ code: 'invalid', message: 'Ungültige Anfrage.' });
    log.error('Unerwarteter Fehler', err);
    return reply.code(500).send({ code: 'internal', message: 'Interner Fehler. Details stehen im Server-Protokoll.' });
  });

  const id = (req: FastifyRequest) => z.object({ id: z.string().max(100) }).parse(req.params).id;
  const provider = (req: FastifyRequest) => Provider.parse((req.params as { provider: string }).provider);

  const state = (): AppState => ({
    demo: config.demo,
    sharingAck: store.getMeta('sharing_ack') !== null,
    loginEnabled: !!config.passwordHash,
    warnings,
    connections: { openai: connections.view('openai'), anthropic: connections.view('anthropic') },
  });

  // Anmeldung an der App
  app.post('/api/login', async (req, reply) => {
    const { password } = z.object({ password: z.string().max(500) }).parse(req.body);
    failedLogins = failedLogins.filter((t) => t > Date.now() - 15 * 60_000);
    if (failedLogins.length >= 5) return reply.code(429).send({ code: 'login', message: 'Zu viele Versuche. Warte 15 Minuten.' });
    if (!config.passwordHash || !verifyPassword(password, config.passwordHash)) {
      failedLogins.push(Date.now());
      return reply.code(401).send({ code: 'login', message: 'Das Passwort stimmt nicht.' });
    }
    failedLogins = [];
    const token = randomToken();
    store.addSession(sha256(token), Date.now() + SESSION_MS);
    const secure = req.headers.host === config.allowedHost ? '; Secure' : '';
    reply.header('set-cookie', `duo_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`);
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => {
    const token = sessionOf(req);
    if (token) store.deleteSession(sha256(token));
    reply.header('set-cookie', 'duo_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    return { ok: true };
  });

  // Konten
  app.get('/api/state', async () => state());
  app.post('/api/sharing-ack', async () => { store.setMeta('sharing_ack', String(Date.now())); return state(); });
  app.post('/api/providers/:provider/connect', async (req) => ({ step: await connections.connect(provider(req)), state: state() }));
  app.post('/api/providers/:provider/check', async (req) => {
    const p = provider(req);
    connections.clearLimit(p);
    await connections.check(p);
    return state();
  });
  app.post('/api/providers/:provider/disconnect', async (req) => ({ result: await connections.disconnect(provider(req)), state: state() }));
  app.post('/api/providers/:provider/confirm', async (req) => {
    connections.confirmRelease(provider(req), z.object({ confirmed: z.boolean() }).parse(req.body).confirmed);
    return state();
  });
  app.post('/api/providers/:provider/probe', async (req) => {
    const body = z.object({ modelId: z.string().min(1).max(200), acceptCost: z.boolean().optional() }).parse(req.body);
    await connections.probe(provider(req), body.modelId, body.acceptCost);
    return state();
  });

  // Chats
  app.get('/api/chats', async () => store.listChats());
  app.post('/api/chats', async () => {
    const latest = store.listChats()[0];
    // Modelle übernehmen, aber jeder neue Chat beginnt als gemeinsamer Dialog mit zwei Runden.
    const base = (latest && store.getChat(latest.id)?.config) ?? (config.demo ? DEMO_CONFIG : DEFAULT_CONFIG);
    return store.createChat({ ...base, mode: 'dialog', rounds: 2 });
  });
  const chatOr404 = (chatId: string) => {
    const chat = orchestrator.chat(chatId);
    if (!chat) throw new Conflict('not_found', 'Diese Unterhaltung gibt es nicht mehr.');
    return chat;
  };
  app.get('/api/chats/:id', async (req) => chatOr404(id(req)));
  app.put('/api/chats/:id/config', async (req) => {
    chatOr404(id(req));
    store.setChatConfig(id(req), ConfigBody.parse(req.body));
    return { ok: true };
  });
  app.delete('/api/chats/:id', async (req) => { await orchestrator.deleteChat(id(req)); return { ok: true }; });
  app.get('/api/chats/:id/context', async (req) => orchestrator.preview(id(req)));
  app.get('/api/chats/:id/export.md', async (req, reply) => {
    const chat = chatOr404(id(req));
    const file = chat.title.normalize('NFKD').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'duo-chat';
    reply.header('content-type', 'text/markdown; charset=utf-8').header('content-disposition', `attachment; filename="${file}.md"`);
    return exportMarkdown(chat, config.demo);
  });
  app.get('/api/chats/:id/events', (req, reply) => {
    const chat = chatOr404(id(req));
    stream(req, reply, chat.id, { type: 'snapshot', chat });
  });

  const open = new Set<FastifyReply>();
  function stream(req: FastifyRequest, reply: FastifyReply, chatId: string, first: StreamEvent) {
    reply.hijack();
    const headers = Object.fromEntries(Object.entries(reply.getHeaders()).map(([k, v]) => [k, String(v)]));
    reply.raw.writeHead(200, { ...headers, 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no' });
    const send = (e: StreamEvent) => reply.raw.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    send(first);
    const unsubscribe = orchestrator.subscribe(chatId, send);
    const beat = setInterval(() => reply.raw.write(': ping\n\n'), 15_000);
    open.add(reply);
    req.raw.on('close', () => { clearInterval(beat); unsubscribe(); open.delete(reply); });
  }
  app.addHook('preClose', async () => { for (const r of open) r.raw.end(); });

  // Aufträge
  app.post('/api/chats/:id/jobs', async (req) =>
    orchestrator.createJob(id(req), z.object({ clientKey: Key, text: z.string(), acceptedOmissions: z.array(z.string()).max(10_000).optional(), config: ConfigBody.optional() }).parse(req.body)));
  app.post('/api/jobs/:id/additions', async (req) => orchestrator.addition(id(req), z.object({ clientKey: Key, text: z.string() }).parse(req.body)));
  app.post('/api/jobs/:id/pause', async (req) => orchestrator.pause(id(req)));
  app.post('/api/jobs/:id/resume', async (req) => orchestrator.resume(id(req)));
  app.post('/api/jobs/:id/summarize', async (req) => orchestrator.summarize(id(req)));
  app.post('/api/jobs/:id/stop', async (req) => orchestrator.stop(id(req)));
  app.post('/api/jobs/:id/solo', async (req) => orchestrator.solo(id(req), z.object({ provider: Provider }).parse(req.body).provider));
  app.put('/api/messages/:id/shared', async (req) => orchestrator.setShared(id(req), z.object({ shared: z.boolean() }).parse(req.body).shared));

  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  if (existsSync(dist)) app.register(fastifyStatic, { root: dist });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ code: 'not_found', message: 'Nicht gefunden.' }));
  return app;
}
