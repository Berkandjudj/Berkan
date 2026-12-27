import { PROVIDERS, type ChatConfig, type ProviderId, type StreamEvent } from '../shared/types.ts';
import type { Config } from '../server/config.ts';
import { Connections, type Adapters } from '../server/connections.ts';
import { exportMarkdown } from '../server/exporter.ts';
import { Conflict, Orchestrator } from '../server/orchestrator.ts';
import { ProviderError } from '../server/providers/types.ts';
import { AUTO_MODEL, LINK_MODELS, LinkAdapter } from './claude-link.ts';
import { createMemoryStore } from './memory-store.ts';

// Ablauf, Prompts und Konten sind dieselben Module wie auf dem Server. Nur Ablage und HTTP sind ersetzt.
const store = createMemoryStore();
const adapters: Adapters = { openai: new LinkAdapter('openai', store), anthropic: new LinkAdapter('anthropic', store) };
const connections = new Connections(store, adapters);
const config = { demo: true, timeoutMs: 300_000, historyLimit: 60_000, messageLimit: 40_000, promptLimit: 300_000 } as Config;
const orchestrator = new Orchestrator(store, adapters, connections, config);
orchestrator.recover();
if (!store.getMeta('demo_seeded')) {
  // Nur Beispielkonten. Echtes Claude startet allein durch den Knopf „Mit Claude anmelden“.
  for (const p of PROVIDERS) store.saveCredential(p, { simulated: true });
  store.setMeta('demo_seeded', '1');
}
await connections.checkAll();

const linked = () => !adapters.anthropic.simulated;
const state = () => ({
  demo: !linked(), sharingAck: store.getMeta('sharing_ack') !== null, loginEnabled: false, warnings: [],
  connections: { openai: connections.view('openai'), anthropic: connections.view('anthropic') },
});
const settings = (p: ProviderId) => ({ modelId: `simulation-${p}-1`, effort: null, length: 'mittel' as const });
const first: ChatConfig = { mode: 'dialog', rounds: 2, finalProvider: 'anthropic', directProvider: 'anthropic', models: { openai: settings('openai'), anthropic: settings('anthropic') } };
const real: ChatConfig = { ...first, mode: 'direct', models: { openai: { ...settings('openai'), modelId: null }, anthropic: { ...settings('anthropic'), modelId: AUTO_MODEL } } };
/** Nach dem Verknüpfen oder Trennen passen die alten Modelle nicht mehr. */
async function relink() {
  await connections.checkAll();
  for (const c of store.listChats()) store.setChatConfig(c.id, linked() ? real : first);
}
async function connect(p: ProviderId) {
  const step = await connections.connect(p);
  if (p !== 'anthropic') return step;
  await relink();
  // Der Anmeldeaufruf lief ohne festes Modell. Danach das erste benannte Modell versuchen.
  const { connectionId } = store.getConnection(p);
  store.saveModelCheck(p, AUTO_MODEL, connectionId!, true, null);
  const favourite = LINK_MODELS[0]!.id;
  if (favourite !== AUTO_MODEL) {
    await connections.probe(p, favourite).catch(() => {});
    if (connections.view(p).models.find((m) => m.id === favourite)?.state === 'verified') {
      for (const c of store.listChats()) store.setChatConfig(c.id, { ...real, models: { ...real.models, anthropic: { ...real.models.anthropic, modelId: favourite } } });
    }
  }
  return step;
}
const chat = (id: string) => {
  const c = orchestrator.chat(id);
  if (!c) throw new Conflict('not_found', 'Diese Unterhaltung gibt es nicht mehr.');
  return c;
};

async function route(method: string, path: string, body: any): Promise<unknown> {
  const [, , area, id = '', action] = path.split('/');
  switch (`${method} ${area}${action ? `/${action}` : ''}`) {
    case 'GET state': return state();
    case 'POST sharing-ack': store.setMeta('sharing_ack', '1'); return state();
    case 'GET chats': return id ? chat(id) : store.listChats();
    case 'POST chats': {
      const latest = store.listChats()[0];
      return store.createChat({ ...((latest && store.getChat(latest.id)?.config) ?? (linked() ? real : first)), ...(linked() ? { mode: 'direct', directProvider: 'anthropic' } : { mode: 'dialog' }), rounds: 2 });
    }
    case 'DELETE chats': await orchestrator.deleteChat(id); return {};
    case 'PUT chats/config': store.setChatConfig(id, body); return {};
    case 'GET chats/context': return orchestrator.preview(id);
    case 'GET chats/export.md': {
      const c = chat(id);
      // Echte Claude-Antworten nicht als Simulation ausgeben.
      return exportMarkdown(c, c.messages.every((m) => !m.modelRequested || m.modelRequested.startsWith('simulation-')));
    }
    case 'POST chats/jobs': return orchestrator.createJob(id, body);
    case 'POST jobs/additions': return orchestrator.addition(id, body);
    case 'POST jobs/pause': return orchestrator.pause(id);
    case 'POST jobs/resume': return orchestrator.resume(id);
    case 'POST jobs/summarize': return orchestrator.summarize(id);
    case 'POST jobs/stop': return orchestrator.stop(id);
    case 'POST jobs/solo': return orchestrator.solo(id, body.provider);
    case 'PUT messages/shared': return orchestrator.setShared(id, body.shared);
    case 'POST providers/connect': return { step: await connect(id as ProviderId), state: state() };
    case 'POST providers/check': connections.clearLimit(id as ProviderId); await connections.check(id as ProviderId); return state();
    case 'POST providers/disconnect': {
      const result = await connections.disconnect(id as ProviderId);
      await relink();
      return { result, state: state() };
    }
    case 'POST providers/probe': await connections.probe(id as ProviderId, body.modelId, body.acceptCost); return state();
  }
  throw new Conflict('not_found', 'Nicht gefunden.');
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('/api/')) return realFetch(input, init);
  try {
    const result = await route(init?.method ?? 'GET', url, init?.body ? JSON.parse(String(init.body)) : undefined);
    return typeof result === 'string' ? new Response(result) : Response.json(result ?? {});
  } catch (err) {
    if (err instanceof ProviderError) return Response.json({ code: err.code, message: err.message }, { status: 409 });
    if (err instanceof Conflict) return Response.json({ code: err.code, message: err.message, details: err.details }, { status: err.code === 'not_found' ? 404 : 409 });
    return Response.json({ code: 'internal', message: 'Interner Fehler.' }, { status: 500 });
  }
};

class LocalEvents extends EventTarget {
  static readonly CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private stop = () => {};
  constructor(url: string) {
    super();
    const send = (e: StreamEvent) => this.dispatchEvent(new MessageEvent(e.type, { data: JSON.stringify(e) }));
    queueMicrotask(() => {
      if (this.readyState === 2) return;
      const c = orchestrator.chat(url.split('/')[3]!);
      if (!c) { this.readyState = 2; this.onerror?.(); return; }
      this.stop = orchestrator.subscribe(c.id, send);
      this.onopen?.();
      send({ type: 'snapshot', chat: c });
    });
  }
  close() { this.readyState = 2; this.stop(); }
}
window.EventSource = LocalEvents as unknown as typeof EventSource;

await import('../web/main.tsx');
