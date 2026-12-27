import path from 'node:path';
import { parseModels } from './providers/claude-models.ts';
import type { CatalogModel } from './providers/types.ts';

export interface Config {
  demo: boolean;
  port: number;
  dataDir: string;
  secretKey: string;
  passwordHash: string;
  allowedHost: string;
  timeoutMs: number;
  oauthPort: number;
  claudeModels: CatalogModel[];
  /** Zeichen früherer Nachrichten, die höchstens mitgeschickt werden. */
  historyLimit: number;
  /** Zeichen einer einzelnen Nutzernachricht. */
  messageLimit: number;
  /** Zeichen einer kompletten Anfrage an ein Modell. */
  promptLimit: number;
}

function num(value: string | undefined, fallback: number, name: string): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} muss eine positive ganze Zahl sein.`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: string[] = []): Config {
  const mode = argv.includes('--demo') ? 'demo' : env.DUO_MODE || 'demo';
  if (mode !== 'demo' && mode !== 'live') throw new Error('DUO_MODE muss „demo“ oder „live“ sein.');
  const config: Config = {
    demo: mode === 'demo',
    port: num(env.DUO_PORT, 4317, 'DUO_PORT'),
    dataDir: path.resolve(env.DUO_DATA_DIR || 'data'),
    secretKey: env.DUO_SECRET_KEY || '',
    passwordHash: env.DUO_PASSWORD_HASH || '',
    allowedHost: (env.DUO_ALLOWED_HOST || '').trim().toLowerCase(),
    timeoutMs: num(env.DUO_TIMEOUT_SECONDS, 300, 'DUO_TIMEOUT_SECONDS') * 1000,
    oauthPort: num(env.DUO_OAUTH_PORT, 1455, 'DUO_OAUTH_PORT'),
    claudeModels: parseModels(env.DUO_CLAUDE_MODELS),
    historyLimit: 60_000,
    messageLimit: 40_000,
    promptLimit: 300_000,
  };
  if (config.allowedHost && !/^[a-z0-9.-]+$/.test(config.allowedHost)) {
    throw new Error('DUO_ALLOWED_HOST darf nur den Hostnamen enthalten, ohne https:// und ohne Pfad.');
  }
  if (config.allowedHost && !config.passwordHash) {
    throw new Error('Mit DUO_ALLOWED_HOST ist ein App-Passwort Pflicht. Führe „npm run password“ aus.');
  }
  if (!config.demo && !/^[0-9a-f]{64}$/i.test(config.secretKey)) {
    throw new Error('Für den Live-Betrieb fehlt DUO_SECRET_KEY (64 Hex-Zeichen). Führe „npm run setup“ aus.');
  }
  return config;
}

const PAID_API = [
  /^ANTHROPIC_/,
  /^OPENAI_/,
  /^CLAUDE_CODE_USE_/,
  /^CLAUDE_CODE_OAUTH_TOKEN/,
  /^AZURE_OPENAI/,
  /^AWS_BEARER_TOKEN_BEDROCK$/,
];

/**
 * Sperre gegen stille API-Abrechnung. Entfernt alle Variablen, mit denen ein
 * offizieller Client von selbst auf einen anderen Zugang wechseln würde.
 */
export function stripPaidApiEnv(env: NodeJS.ProcessEnv): string[] {
  const removed = Object.keys(env).filter((k) => PAID_API.some((re) => re.test(k)));
  for (const key of removed) delete env[key];
  return removed.sort();
}
