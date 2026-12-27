import { readFileSync, writeFileSync } from 'node:fs';
import { fetchModels, formatModels } from '../server/providers/claude-models.ts';

/** Trägt die aktuell aktiven Claude-Modelle aus Anthropics offizieller Liste in .env ein. */
export async function updateModels(file = '.env') {
  const models = await fetchModels();
  const line = `DUO_CLAUDE_MODELS="${formatModels(models)}"`;
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, /^DUO_CLAUDE_MODELS=.*$/m.test(text) ? text.replace(/^DUO_CLAUDE_MODELS=.*$/m, () => line) : `${text.trimEnd()}\n\n${line}\n`);
  console.log(`${models.length} Claude-Modelle eingetragen: ${models.map((m) => m.label).join(', ')}`);
}

if (import.meta.main) await updateModels().catch((err) => { console.error(err.message); process.exitCode = 1; });
