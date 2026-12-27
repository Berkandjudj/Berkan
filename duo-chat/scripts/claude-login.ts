import { spawn } from 'node:child_process';
import path from 'node:path';
import { claudeBinary, claudeLoginEnv } from '../server/providers/claude-cli.ts';

// Startet das unveränderte offizielle Programm. Diese App liest die Eingaben nicht mit.
const dataDir = path.resolve(process.env.DUO_DATA_DIR || 'data');
const child = spawn(claudeBinary(), ['auth', 'login', '--claudeai'], { stdio: 'inherit', env: claudeLoginEnv(dataDir) });
child.on('exit', (code) => {
  if (code === 0) console.log('\nFertig. Tippe in Duo Chat unter „Konten“ bei Claude auf „Prüfen“.');
  process.exit(code ?? 1);
});
