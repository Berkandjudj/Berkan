import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Nur für diese App. Die normale Claude-Code-Anmeldung auf dem Server bleibt unberührt. */
export function claudeConfigDir(dataDir: string): string {
  const dir = path.join(dataDir, 'claude');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Unverändertes offizielles Claude-Code-Programm, das mit dem Agent SDK kommt. */
export function claudeBinary(): string {
  const require = createRequire(import.meta.url);
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const suffix of ['', '-musl']) {
    try {
      const file = require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${suffix}/${exe}`);
      if (existsSync(file)) return file;
    } catch { /* nächste Variante */ }
  }
  throw new Error('Das offizielle Claude-Programm fehlt. Führe „npm install“ erneut aus.');
}

const PASS_THROUGH = [
  'PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
];

/** Nur für die Anmeldung: So findet das Programm Bildschirm und Browser dieses Rechners. */
const DISPLAY = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'DBUS_SESSION_BUS_ADDRESS', 'BROWSER', 'ComSpec', 'PATHEXT', 'SystemDrive', 'ProgramFiles', 'ProgramFiles(x86)'];

export function claudeLoginEnv(dataDir: string, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env = claudeEnv(dataDir, source);
  for (const key of DISPLAY) if (source[key]) env[key] = source[key]!;
  return env;
}

export const hasBrowser = (source: NodeJS.ProcessEnv = process.env) =>
  process.platform !== 'linux' || !!(source.DISPLAY || source.WAYLAND_DISPLAY || source.BROWSER);

/** Positivliste statt Vererbung, damit kein API-Schlüssel und keine fremde Sitzung den Tarifzugang ersetzt. */
export function claudeEnv(dataDir: string, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {
    CLAUDE_CONFIG_DIR: claudeConfigDir(dataDir),
    CLAUDE_CODE_MAX_RETRIES: '0',
    // Fehlt ein Modell im Tarif, soll die Anfrage scheitern statt still auf einem anderen zu laufen.
    CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    // Sonst lädt eine Tarifanmeldung die in claude.ai verbundenen Connectors nach.
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  };
  for (const key of PASS_THROUGH) if (source[key]) env[key] = source[key]!;
  return env;
}
