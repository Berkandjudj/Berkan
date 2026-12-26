import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../server/crypto.ts';

const rl = createInterface({ input: process.stdin, output: process.stderr });
const password = await rl.question('Neues App-Passwort (mindestens 12 Zeichen): ');
rl.close();
if (password.length < 12) {
  console.error('Zu kurz. Es wurde nichts geändert.');
  process.exit(1);
}
console.log(`\nTrage diese Zeile in .env ein:\nDUO_PASSWORD_HASH=${hashPassword(password)}`);
