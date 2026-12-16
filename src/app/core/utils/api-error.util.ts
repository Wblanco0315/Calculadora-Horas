/** Readable cause of a failure: the server's own `text`, or the translation `key` to show instead. */
export interface ApiErrorMessage {
  key: string;
  text?: string;
}

const CONFLICT = /http 409|work_package_conflict|lock.?version|changed since/i;
const CONNECTION = /error en conexión|error sending request|failed to fetch|networkerror|load failed|timed? ?out/i;
const TECHNICAL = /https?:\/\/|<[a-z!/]|[{}]|\bhttp \d{3}|^[A-Za-z]*Error:|^[a-z0-9]+(_[a-z0-9]+)+$/i;
const MAX_TEXT_LENGTH = 240;

/** OpenProject errors arrive as `<context>: {"_type":"Error","message":"…"}`. */
export function apiErrorMessage(raw: string): ApiErrorMessage {
  const text = raw.trim();
  const message = messageFromJson(text);
  if (message) return { key: 'toast.tryAgain', text: message };
  if (CONFLICT.test(text)) return { key: 'toast.ticketConflict' };
  if (CONNECTION.test(text)) return { key: 'toast.connectionFailed' };
  if (!text || text.length > MAX_TEXT_LENGTH || TECHNICAL.test(text)) return { key: 'toast.tryAgain' };
  return { key: 'toast.tryAgain', text };
}

function messageFromJson(text: string): string | undefined {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  try {
    const body = JSON.parse(text.slice(start));
    const nested: unknown[] = Array.isArray(body?._embedded?.errors) ? body._embedded.errors : [];
    const messages = nested
      .map((item) => (item as { message?: unknown } | null)?.message)
      .filter((item): item is string => typeof item === 'string' && !!item.trim());
    if (messages.length > 0) return messages.join(' ');
    return typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : undefined;
  } catch {
    return undefined;
  }
}
