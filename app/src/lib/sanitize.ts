/** Render untrusted text as text nodes only. Strip control + bidi characters. */
const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\u180E]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function safeText(input: string): string {
  return String(input ?? '').replace(BIDI, '').replace(CONTROL, '');
}

export function truncate(input: string, max = 280): { text: string; truncated: boolean } {
  const clean = safeText(input);
  if (clean.length <= max) return { text: clean, truncated: false };
  return { text: `${clean.slice(0, max)}…`, truncated: true };
}

/** Display only: the signed text is never changed (on-chain memos reference its hash).
 *  Drops sentences that are internal hand-off notes, not part of the decision. */
export function displayText(input: string): string {
  return redactProposalTitles(input)
    .split(/(?<=\.)\s+/)
    .filter((s) => !/relayed by|not a specific owner approval|\bMain\b/.test(s))
    .join(' ');
}

/** Display only: governance proposal titles are other teams' chain data, so
 *  the feed names a proposal by number and never reprints its title. */
export function redactProposalTitles(input: string): string {
  return String(input ?? '').replace(/\s*Title: [\s\S]*?\.(?=\s+Flagged\b|\s*$)/g, ' Title not reprinted here; read the proposal on chain by its number.');
}
