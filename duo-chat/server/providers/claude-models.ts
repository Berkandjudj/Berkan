import type { CatalogModel } from './types.ts';

/** Offizielle Statusliste von Anthropic. Daraus kommen auch ältere Versionen, die das Claude-Programm nicht von selbst aufzählt. */
export const STATUS_PAGE = 'https://platform.claude.com/docs/en/about-claude/model-deprecations.md';
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];

/** Laut Anthropic läuft Fable je nach Tarif über bezahlte Zusatznutzung, ohne dass das Programm fragt. */
export const mayCostExtra = (id: string, note = '') => /fable/i.test(id) || /usage credits/i.test(note);

/** Liest aktive Modelle aus der Tabelle „Model status“, je Familie die neueste Version zuerst. */
export function parseStatusPage(markdown: string): CatalogModel[] {
  const found = [...markdown.matchAll(/^\|\s*`?(claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?)`?\s*\|\s*Active\s*\|/gm)]
    .map((m) => ({ id: m[1]!, family: m[2]!, major: Number(m[3]), minor: Number(m[4] ?? 0) }))
    .filter((m) => FAMILIES.includes(m.family));
  found.sort((a, b) => FAMILIES.indexOf(a.family) - FAMILIES.indexOf(b.family) || b.major - a.major || b.minor - a.minor);
  return withOlder(found.map((m) => {
    const version = m.major * 100 + m.minor;
    return {
      id: m.id,
      label: `${m.family[0]!.toUpperCase()}${m.family.slice(1)} ${m.major}${m.minor ? `.${m.minor}` : ''}`,
      description: null,
      // Stufen laut Doku zu Claude Code: ab 4.7 alle fünf, 4.6 ohne „xhigh“, davor keine.
      efforts: version >= 407 ? ['low', 'medium', 'high', 'xhigh', 'max'] : version === 406 ? ['low', 'medium', 'high', 'max'] : [],
    };
  }));
}

function withOlder(models: CatalogModel[]): CatalogModel[] {
  const seen = new Set<string>();
  return models.map((m) => {
    const family = m.label.split(' ')[0]!;
    const older = seen.has(family);
    seen.add(family);
    return { ...m, older, extraCost: mayCostExtra(m.id) };
  });
}

/** Eine Zeile für .env: Name=kennung:stufe/stufe,Name=kennung */
export const formatModels = (models: CatalogModel[]) =>
  models.map((m) => `${m.label}=${m.id}${m.efforts.length ? `:${m.efforts.join('/')}` : ''}`).join(',');

export function parseModels(value: string | undefined): CatalogModel[] {
  return withOlder((value ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((entry) => {
    const m = /^([^=]+)=([\w.-]+)(?::([\w/]+))?$/.exec(entry);
    if (!m) throw new Error(`DUO_CLAUDE_MODELS: „${entry}“ hat nicht die Form Name=kennung:stufe/stufe.`);
    return { id: m[2]!, label: m[1]!.trim(), description: null, efforts: m[3]?.split('/') ?? [] };
  }));
}

export async function fetchModels(): Promise<CatalogModel[]> {
  const res = await fetch(STATUS_PAGE, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Die Modellliste von Anthropic antwortet mit ${res.status}.`);
  const models = parseStatusPage(await res.text());
  if (!models.length) throw new Error('In der Modellliste von Anthropic stehen keine lesbaren Modelle.');
  return models;
}

/** Benannte Modelle zuerst. Was das Programm darüber hinaus meldet, bleibt sichtbar. */
export function mergeModels(named: CatalogModel[], reported: CatalogModel[]): CatalogModel[] {
  const bare = (id: string) => id.replace(/\[[^\]]*\]$/, '');
  const ids = new Set(named.map((m) => m.id));
  return [...named, ...reported.filter((m) => !ids.has(bare(m.id)))];
}
