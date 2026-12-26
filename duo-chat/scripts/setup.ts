import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

if (!existsSync('.env')) copyFileSync('.env.example', '.env');
const text = readFileSync('.env', 'utf8');
if (/^DUO_SECRET_KEY=\S+/m.test(text)) {
  console.log('.env enthält bereits einen Schlüssel und bleibt unverändert.');
} else {
  writeFileSync('.env', text.replace(/^DUO_SECRET_KEY=.*$/m, `DUO_SECRET_KEY=${randomBytes(32).toString('hex')}`));
  console.log('.env angelegt und Verschlüsselungsschlüssel erzeugt. Sichere die Datei getrennt von der Datenbank.');
}
chmodSync('.env', 0o600);
