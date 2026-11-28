/** Policy parsing + canonical hash (plan §2.5). Pure functions, unit-tested. */

export interface PolicyFront {
  owner?: string;
  agent?: string;
  valid_until?: string;
  [key: string]: unknown;
}

export interface ParsedPolicy {
  front: PolicyFront;
  prose: string;
  clauses: Record<string, string>;
}

export function parsePolicy(md: string): ParsedPolicy {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(md.trim());
  const front: PolicyFront = {};
  let prose = md;
  if (m) {
    for (const line of m[1].split('\n')) {
      const kv = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
      if (kv) front[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
    }
    prose = m[2].trim();
  }
  const clauses: Record<string, string> = {};
  for (const line of prose.split('\n')) {
    const c = /^([A-Z]+\d+)\.\s+(.*)$/.exec(line.trim());
    if (c) clauses[c[1]] = c[2];
  }
  return { front, prose, clauses };
}

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`)
    .join(',')}}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** policyHash = sha256(canonicalJSON({front, prose})), lowercase hex. */
export async function policyHash(policy: ParsedPolicy): Promise<string> {
  return sha256Hex(canonicalize({ front: policy.front, prose: policy.prose }));
}
