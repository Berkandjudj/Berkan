import { existsSync } from 'node:fs';
import path from 'node:path';
import { PROVIDERS } from '../shared/types.ts';
import { buildApp } from './app.ts';
import { loadConfig, stripPaidApiEnv } from './config.ts';
import { Connections, type Adapters } from './connections.ts';
import { Orchestrator } from './orchestrator.ts';
import { AnthropicAdapter } from './providers/anthropic.ts';
import { OpenAIAdapter } from './providers/openai.ts';
import { SimulatedAdapter } from './providers/simulated.ts';
import { log } from './redact.ts';
import { Store } from './store.ts';

// Datenbank und Nebendateien nur für den eigenen Benutzer lesbar.
process.umask(0o077);

const removed = stripPaidApiEnv(process.env);
const config = loadConfig(process.env, process.argv);
const warnings = removed.length && !config.demo
  ? [`Diese Variablen könnten eine bezahlte API aktivieren und werden ignoriert: ${removed.join(', ')}.`]
  : [];

// Simulation und Live-Betrieb teilen sich nie eine Datenbank.
const store = new Store(path.join(config.dataDir, config.demo ? 'demo.db' : 'live.db'), config.secretKey || '0'.repeat(64));
const demo = { delayMs: Number(process.env.DUO_DEMO_DELAY_MS) || 45 };
const adapters: Adapters = config.demo
  ? { openai: new SimulatedAdapter('openai', store, demo), anthropic: new SimulatedAdapter('anthropic', store, demo) }
  : { openai: new OpenAIAdapter(store, config.oauthPort), anthropic: new AnthropicAdapter(config.dataDir, { models: config.claudeModels }) };
const connections = new Connections(store, adapters);
const orchestrator = new Orchestrator(store, adapters, connections, config);
orchestrator.recover();

if (config.demo && !store.getMeta('demo_seeded')) {
  for (const p of PROVIDERS) await connections.connect(p);
  store.setMeta('demo_seeded', '1');
}

// Erst die Konten lesen, sonst zeigt die App nach dem Start kurz „Nicht verknüpft“. Höchstens 15 Sekunden.
await Promise.race([
  connections.checkAll().catch((err) => log.error('Kontoprüfung', err)),
  new Promise((r) => { setTimeout(r, 15_000); }),
]);

const app = buildApp({ config, store, connections, orchestrator, warnings });
await app.listen({ host: '127.0.0.1', port: config.port });
log.info(`Duo Chat läuft auf http://127.0.0.1:${config.port} (${config.demo ? 'Simulation' : 'Live'})`);
if (!existsSync(new URL('../dist/index.html', import.meta.url))) log.warn('Die Oberfläche fehlt. Führe „npm run build“ aus und starte neu.');
warnings.forEach((w) => log.warn(w));

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    // Laufende Aufträge bleiben als „läuft“ stehen und werden beim nächsten Start angehalten.
    await app.close();
    process.exit(0);
  });
}
