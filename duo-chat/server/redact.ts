const PATTERNS: [RegExp, string][] = [
  [/\bsk-[A-Za-z0-9_-]{8,}/g, '[entfernt]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[entfernt]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [entfernt]'],
  [/\b(access_token|refresh_token|id_token|code|code_verifier|state|client_secret|DUO_SECRET_KEY)(["']?\s*[=:]\s*["']?)[^\s"'&,}]{6,}/gi, '$1$2[entfernt]'],
];

/** Entfernt Zugangsdaten aus Texten, die in Logs, Fehlermeldungen oder Exporte gelangen. */
export function redact(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}

export const log = {
  info: (msg: string) => console.log(redact(msg)),
  warn: (msg: string) => console.warn(redact(msg)),
  error: (msg: string, err?: unknown) =>
    console.error(redact(err instanceof Error ? `${msg}: ${err.message}` : msg)),
};
