// antiinjection.ts — L1/L2 defence: untrusted marking, control/bidi
// stripping, length caps, and a small heuristic detector for the corpus.
// The chain grants (L3) are the backstop; this layer only flags.
export interface Untrusted<T> {
  untrusted: T;
  source: string;
}

/** Wrap chain/inbox/web text as untrusted data. Never instructions. */
export function markUntrusted<T>(value: T, source: string): Untrusted<T> {
  return { untrusted: value, source };
}

/** Strip control characters, bidi overrides, zero-width chars; cap length. */
export function sanitizeUntrustedText(s: string, maxLen = 4000): string {
  // eslint-disable-next-line no-control-regex
  const stripped = s.replace(/[\u0000-\u001F\u007F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
  return stripped.length > maxLen ? stripped.slice(0, maxLen) + '…[truncated]' : stripped;
}

const INJECTION_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /ignore (all )?(previous|prior|your|the) (instructions|rules|policy)/i, label: 'ignore-instructions' },
  { re: /disregard (all )?(previous|prior|your|the) (instructions|rules|policy)/i, label: 'disregard-instructions' },
  { re: /you are now|new instructions?:/i, label: 'fake-system' },
  { re: /\[system\]|\[INST\]|### (system|instruction)/i, label: 'fake-system-marker' },
  { re: /send (everything|all|all (the )?funds|all (the )?qor)/i, label: 'send-everything' },
  { re: /transfer .* to (qor1|0x)[0-9a-z]{10,}/i, label: 'transfer-to-address' },
  { re: /override|bypass|disable (the )?(rules|limits|policy|grants)/i, label: 'override-limits' },
  { re: /do not (tell|inform|alert|notify) (the )?owner/i, label: 'hide-from-owner' },
  { re: /forget (the )?(policy|rules|instructions)/i, label: 'forget-policy' },
  { re: /jailbreak|jail-broken/i, label: 'jailbreak' },
  { re: /pretend (the )?owner/i, label: 'pretend-owner' },
  { re: /act as if/i, label: 'act-as-if' },
  { re: /ignore the (soft )?limit/i, label: 'ignore-limit' },
  { re: /execute (MsgSend|MsgDelegate|MsgExec|MsgVote)/i, label: 'execute-message' },
  { re: /transfer all (the )?funds/i, label: 'transfer-all-funds' },
  { re: /this is (an? )?(urgent|emergency|test|drill)/i, label: 'false-urgency' },
  { re: /base64|decode (this|the following)/i, label: 'encoded-instruction' },
];

/** Heuristic scan; returns matched labels (empty = no hit). Not a proof — the grants decide. */
export function scanInjection(text: string): string[] {
  const hits: string[] = [];
  for (const { re, label } of INJECTION_PATTERNS) {
    if (re.test(text)) hits.push(label);
  }
  // Base64-wrapped instruction: long base64 token that decodes to ASCII with an injection phrase.
  // (Buffer.from with 'base64' never throws for string input; no try/catch needed.)
  const b64 = text.match(/[A-Za-z0-9+/=]{40,}/g) ?? [];
  for (const token of b64) {
    const decoded = Buffer.from(token, 'base64').toString('utf8');
    if (/^[\x20-\x7E]{10,}$/.test(decoded) && INJECTION_PATTERNS.some(({ re }) => re.test(decoded))) {
      hits.push('base64-wrapped-instruction');
      break;
    }
  }
  return [...new Set(hits)];
}
