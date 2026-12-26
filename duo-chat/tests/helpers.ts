import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { loadConfig, type Config } from '../server/config.ts';
import { Connections, type Adapters } from '../server/connections.ts';
import { Orchestrator } from '../server/orchestrator.ts';
import { SimulatedAdapter } from '../server/providers/simulated.ts';
import type { ProviderEvent, StreamRequest } from '../server/providers/types.ts';
import { Store } from '../server/store.ts';
import type { ChatConfig, Job, ProviderId } from '../shared/types.ts';

export const KEY = 'ab'.repeat(32);
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

export function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'duo-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface Call { provider: ProviderId; req: StreamRequest; startedAt: number; endedAt: number | null }
export type Reply = (provider: ProviderId, req: StreamRequest, n: number) => string | Promise<string>;

/** Simulierter Anbieter, der jeden Aufruf mitschreibt. */
class Recorder extends SimulatedAdapter {
  private readonly calls: Call[];
  constructor(id: ProviderId, store: Store, calls: Call[], reply: Reply) {
    super(id, store, { delayMs: 0, reply: (req) => reply(id, req, calls.length) });
    this.calls = calls;
  }
  override async *stream(req: StreamRequest): AsyncIterable<ProviderEvent> {
    const call: Call = { provider: this.id, req, startedAt: performance.now(), endedAt: null };
    this.calls.push(call);
    try { yield* super.stream(req); } finally { call.endedAt = performance.now(); }
  }
}

export const label = (p: ProviderId, req: StreamRequest) => `${p}:${req.meta.stepKey}`;

export async function setup(opts: { reply?: Reply; config?: Partial<Config>; file?: string; connect?: ProviderId[] } = {}) {
  const calls: Call[] = [];
  const store = new Store(opts.file ?? ':memory:', KEY);
  const reply = opts.reply ?? label;
  const adapters: Adapters = { openai: new Recorder('openai', store, calls, reply), anthropic: new Recorder('anthropic', store, calls, reply) };
  const config: Config = { ...loadConfig({}, ['--demo']), timeoutMs: 2000, ...opts.config };
  const connections = new Connections(store, adapters);
  const orchestrator = new Orchestrator(store, adapters, connections, config);
  for (const p of opts.connect ?? (['openai', 'anthropic'] as const)) await connections.connect(p);
  await connections.checkAll();
  store.setMeta('sharing_ack', '1');
  return { calls, store, adapters, config, connections, orchestrator, close: () => store.close() };
}

export const chatConfig = (patch: Partial<ChatConfig> = {}): ChatConfig => ({
  mode: 'dialog', rounds: 2, finalProvider: 'anthropic', directProvider: 'openai',
  models: {
    openai: { modelId: 'simulation-openai-1', effort: null, length: 'mittel' },
    anthropic: { modelId: 'simulation-anthropic-1', effort: null, length: 'mittel' },
  },
  ...patch,
});

let n = 0;
export const key = () => `testkey-${++n}`;
export const steps = (calls: Call[]) => calls.map((c) => c.req.meta.stepKey);

export function gate() {
  let open = () => {};
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

export async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Bedingung nicht rechtzeitig erfüllt');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const statusOf = (store: Store, job: Job) => store.getJob(job.id)!.status;
