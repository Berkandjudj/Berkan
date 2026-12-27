const PATTERNS: [RegExp, string][] = [
  [/\bsk-[A-Za-z0-9_-]{8,}/g, '[entfernt]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[entfernt]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [entfernt]'],
  [/\b(access_token|refresh_token|id_token|code|code_verifier|state|client_secret|DUO_SECRET_KEY)(["']?\s*[=:]\s*["']?)[^\s"'&,}]{6,}/gi, '$1$2[entfernt]'],
];

/** Nur eindeutige Schlüssel. Sonst verstümmelt der Export Programmcode wie „state = useState“ oder das Wort „Bearer authentication“. */
const KEYS: [RegExp, string][] = [
  PATTERNS[0]!,
  PATTERNS[1]!,
  [/\b(Bearer)\s+(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}/gi, '$1 [entfernt]'],
  [/\b(access_token|refresh_token|id_token|client_secret|DUO_SECRET_KEY)(["']?\s*[=:]\s*["']?)(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{24,}/gi, '$1$2[entfernt]'],
];
export const redactKeys = (text: string) => KEYS.reduce((t, [re, to]) => t.replace(re, to), text);

/** Entfernt Zugangsdaten aus Texten, die in Logs und Fehlermeldungen gelangen. */
export function redact(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}

export const log = {
  info: (msg: string) => console.log(redact(msg)),
  warn: (msg: string) => console.warn(redact(msg)),
  error: (msg: string, err?: unknown) =>
    console.error(redact(err instanceof Error ? `${msg}: ${err.message}` : msg)),
};
