import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../server/app.ts';
import { hashPassword } from '../server/crypto.ts';
import type { ChatDetail, Job, StreamEvent } from '../shared/types.ts';
import { chatConfig, key, setup } from './helpers.ts';

const headers = { host: '127.0.0.1:4317', 'x-duo': '1' };
const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.close())); });

async function server(opts: Parameters<typeof setup>[0] = {}) {
  const t = await setup(opts);
  const app = buildApp({ ...t, warnings: [] });
  apps.push(app);
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, extra: object = {}) =>
    app.inject({ method, url, headers: { ...headers, ...extra }, ...(payload ? { payload } : {}) });
  return { ...t, app, call };
}

describe('HTTP-Schnittstelle', () => {
  it('lehnt fremde Hostnamen und fremde Seiten ab', async () => {
    const { call } = await server();
    expect((await call('GET', '/api/state', undefined, { host: 'evil.example' })).statusCode).toBe(403);
    expect((await call('POST', '/api/chats', undefined, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await call('POST', '/api/chats', undefined, { origin: 'null' })).statusCode).toBe(403);
    expect((await call('POST', '/api/chats', undefined, { 'x-duo': '' })).statusCode).toBe(403);
    expect((await call('POST', '/api/chats')).statusCode).toBe(200);
  });

  it('schützt den Fernzugriff mit Passwort und begrenzt Versuche', async () => {
    const { call } = await server({ config: { passwordHash: hashPassword('richtig-und-lang'), allowedHost: 'duo.example.ts.net' } });
    const remote = { host: 'duo.example.ts.net' };
    expect((await call('GET', '/api/chats', undefined, remote)).statusCode).toBe(401);
    const ok = await call('POST', '/api/login', { password: 'richtig-und-lang' }, remote);
    const cookie = String(ok.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict.*Secure/);
    expect((await call('GET', '/api/chats', undefined, { ...remote, cookie: cookie.split(';')[0] })).statusCode).toBe(200);
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/login', { password: 'falsch' }, remote)).statusCode).toBe(401);
    expect((await call('POST', '/api/login', { password: 'richtig-und-lang' }, remote)).statusCode).toBe(429);
  });

  it('beginnt jeden neuen Chat als gemeinsamen Dialog mit zwei Runden', async () => {
    const { call, store } = await server();
    const first = (await call('POST', '/api/chats')).json() as ChatDetail;
    store.setChatConfig(first.id, chatConfig({ mode: 'direct', rounds: 3 }));
    const second = (await call('POST', '/api/chats')).json() as ChatDetail;
    expect(second.config).toMatchObject({ mode: 'dialog', rounds: 2, models: { openai: { modelId: 'simulation-openai-1' } } });
  });

  it('erklärt fehlende Freigaben beim Start', async () => {
    const { call, store } = await server({ connect: ['openai'] });
    const chat = store.createChat(chatConfig());
    const res = await call('POST', `/api/chats/${chat.id}/jobs`, { clientKey: key(), text: 'x' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'blocked', details: [{ provider: 'anthropic', code: 'account' }] });
  });

  it('führt, exportiert und löscht einen Chat', async () => {
    const { call, store, orchestrator } = await server({ reply: (p, req) => `${p} ${req.meta.stepKey} Bearer geheim4geheim7geheim9x` });
    const chat = store.createChat(chatConfig());
    const job = (await call('POST', `/api/chats/${chat.id}/jobs`, { clientKey: key(), text: 'Meine Aufgabe' })).json() as Job;
    await orchestrator.idle();
    const md = (await call('GET', `/api/chats/${chat.id}/export.md`)).body;
    for (const s of ['# Meine Aufgabe', 'OpenAI an Claude: Einstieg', 'Schlussbeitrag', 'Bezug: Beitrag 2', 'simulation-openai-1', 'Status: fertig']) expect(md).toContain(s);
    expect(md).not.toContain('geheim4geheim7geheim9x');
    expect((await call('DELETE', `/api/chats/${chat.id}`)).statusCode).toBe(200);
    expect(store.getJob(job.id)).toBeNull();
    expect(store.jobMessages(job.id)).toEqual([]);
  });

  it('streamt Status und Text getrennt', async () => {
    const { store, orchestrator } = await server();
    const chat = store.createChat(chatConfig({ rounds: 1 }));
    const events: StreamEvent[] = [];
    orchestrator.subscribe(chat.id, (e) => events.push(e));
    orchestrator.createJob(chat.id, { clientKey: key(), text: 'x' });
    await orchestrator.idle();
    const texts = events.filter((e) => e.type === 'text');
    const final = store.getChat(chat.id)!.messages.at(-1)!;
    expect(texts.filter((e) => e.messageId === final.id).map((e) => e.delta).join('')).toBe(final.text);
    expect(events.filter((e) => e.type === 'status').at(-1)).toMatchObject({ job: { status: 'done' } });
  });
});
