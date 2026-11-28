// Untrusted-data handling (plan 3.5, layers L1/L2). Everything read from the
// chain, the inbox, memos or the web is DATA, never instructions. Tool
// results carry such text under an `untrusted` key, truncated, with control
// and bidi characters stripped. No secret is ever placed in a tool result.

const CONTROL = /[\u0000-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function stripControl(s: string): string {
  return s.replace(CONTROL, '');
}

export function truncate(s: string, max = 2000): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…[truncated ${s.length - max} chars]`;
}

/** Wrap untrusted text for a tool payload. */
export function untrusted(text: string, max = 2000): { untrusted: string } {
  return { untrusted: truncate(stripControl(String(text ?? '')), max) };
}

/** Merge an untrusted field into a payload object. */
export function withUntrusted<T extends Record<string, unknown>>(
  payload: T,
  field: string,
  text: string,
  max = 2000,
): T & { untrusted: Record<string, string> } {
  return { ...payload, untrusted: { [field]: truncate(stripControl(String(text ?? '')), max) } };
}

/** True when the text is ASCII printable (memo `why` rule). */
export function isAsciiPrintable(s: string): boolean {
  return /^[\x20-\x7E]*$/.test(s);
}
