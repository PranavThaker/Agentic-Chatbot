/**
 * A random ID for this browser, created once and kept in localStorage.
 * The server uses it to keep each visitor's chats and memories separate
 * without a login. It is an identifier, not a password: whoever has it can
 * see that browser's data, and clearing site data starts you fresh.
 */
const KEY = "agentic-chatbot-client-id";
let cached: string | null = null;

function generate(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getClientId(): string {
  if (cached) return cached;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[A-Za-z0-9_-]{16,64}$/.test(saved)) return (cached = saved);
    const fresh = generate();
    localStorage.setItem(KEY, fresh);
    return (cached = fresh);
  } catch {
    // storage blocked (private mode etc.): works for this tab until it closes
    return (cached = generate());
  }
}
