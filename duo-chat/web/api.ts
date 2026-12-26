export class ApiError extends Error {
  readonly code: string;
  readonly details: any;
  constructor(code: string, message: string, details: unknown) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-duo': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('offline', 'Der Server ist nicht erreichbar.', null);
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && url !== '/api/login') window.dispatchEvent(new Event('duo-login'));
    throw new ApiError(data?.code ?? 'http', data?.message ?? `Fehler ${res.status}`, data?.details ?? null);
  }
  return data as T;
}

export const newKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

export async function copyText(source: string | (() => Promise<string>)): Promise<boolean> {
  try {
    if (typeof source === 'string') await navigator.clipboard.writeText(source);
    // Safari erlaubt nachgeladenen Text nur, wenn der Schreibvorgang sofort beim Tippen beginnt.
    else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': source().then((t) => new Blob([t], { type: 'text/plain' })) })]);
    return true;
  } catch {
    return false;
  }
}

/** Entwurf mit Auftragskennung. Dieselbe Kennung nach Neuladen verhindert doppelte Aufträge. */
export interface Draft { text: string; key: string }
const draftKey = (chatId: string) => `duo-draft-${chatId}`;
export function loadDraft(chatId: string): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(chatId)) ?? '');
    if (typeof d.text === 'string' && typeof d.key === 'string') return d;
  } catch { /* leer */ }
  return { text: '', key: newKey() };
}
export function saveDraft(chatId: string, draft: Draft | null) {
  try {
    if (draft?.text) localStorage.setItem(draftKey(chatId), JSON.stringify(draft));
    else localStorage.removeItem(draftKey(chatId));
  } catch { /* Ohne Speicher gilt der Entwurf nur bis zum Neuladen. */ }
}
