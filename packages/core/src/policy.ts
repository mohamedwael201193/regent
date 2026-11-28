// policy.ts — parse policy.md (YAML front-matter + prose), canonicalise, hash.
// Canonical form: front-matter parsed to JSON, keys sorted recursively,
// strings NFC, prose LF-normalised and trimmed;
// policyHash = sha256(canonicalJSON({front, prose})) hex (lowercase, 64 chars).
import { createHash } from 'node:crypto';

/** Minimal YAML-subset parser for the policy front-matter (maps, lists of
 *  inline maps/scalars, inline maps/lists, scalars). Only the constructs the
 *  policy schema uses. */
export function parseFrontMatter(text: string): Record<string, unknown> {
  const lines = text
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '');
  let i = 0;

  const parseScalar = (raw: string): unknown => {
    const s = raw.trim();
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+$/.test(s)) return Number(s);
    if (/^-?\d+\.\d+$/.test(s)) return Number(s);
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
    return s;
  };
  const parseInlineMap = (raw: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    const inner = raw.trim().replace(/^\{/, '').replace(/\}$/, '');
    if (!inner.trim()) return out;
    for (const part of splitTopLevel(inner, ',')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      out[part.slice(0, idx).trim()] = parseScalar(part.slice(idx + 1));
    }
    return out;
  };
  const parseInlineList = (raw: string): unknown[] => {
    const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
    if (!inner.trim()) return [];
    return splitTopLevel(inner, ',').map((x) => {
      const t = x.trim();
      return t.startsWith('{') ? parseInlineMap(t) : parseScalar(t);
    });
  };
  // Split on a separator that is not inside {} or [] or quotes.
  function splitTopLevel(s: string, sep: string): string[] {
    const parts: string[] = [];
    let depth = 0; let quote = ''; let cur = '';
    for (const ch of s) {
      if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '{' || ch === '[') depth++;
      if (ch === '}' || ch === ']') depth--;
      if (ch === sep && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += ch;
    }
    parts.push(cur);
    return parts;
  }

  const indentOf = (l: string): number => l.length - l.trimStart().length;

  function parseBlock(indent: number): unknown {
    if (i >= lines.length) return {};
    const line = lines[i]!;
    const ind = indentOf(line);
    if (ind < indent) return {};
    const trimmed = line.trim();
    if (trimmed.startsWith('- ')) {
      const arr: unknown[] = [];
      while (i < lines.length) {
        const cur = lines[i]!;
        if (indentOf(cur) === ind && cur.trim().startsWith('- ')) {
          // (item handling below)
        } else if (indentOf(cur) > ind) {
          // Malformed/deeper continuation line with no colon: skip it and keep
          // scanning for more items instead of silently dropping the list tail.
          i++;
          continue;
        } else break;
        const item = cur.trim().slice(2).trim();
        i++;
        if (item.startsWith('{')) arr.push(parseInlineMap(item));
        else if (item.includes(':')) {
          // "- key: value" starts an inline map with continuation lines.
          const obj: Record<string, unknown> = {};
          const idx = item.indexOf(':');
          obj[item.slice(0, idx).trim()] = parseScalar(item.slice(idx + 1));
          while (i < lines.length && indentOf(lines[i]!) > ind && !lines[i]!.trim().startsWith('- ')) {
            const cont = lines[i]!.trim();
            const cIdx = cont.indexOf(':');
            if (cIdx < 0) break;
            obj[cont.slice(0, cIdx).trim()] = parseScalar(cont.slice(cIdx + 1));
            i++;
          }
          arr.push(obj);
        } else arr.push(parseScalar(item));
      }
      return arr;
    }
    const obj: Record<string, unknown> = {};
    while (i < lines.length) {
      const l = lines[i]!;
      if (indentOf(l) !== ind || l.trim().startsWith('- ')) break;
      const idx = l.indexOf(':');
      if (idx < 0) throw new Error(`bad front-matter line: ${l.trim()}`);
      const key = l.slice(0, idx).trim();
      const rest = l.slice(idx + 1).trim();
      i++;
      if (rest === '') obj[key] = parseBlock(ind + 1);
      else if (rest.startsWith('[')) obj[key] = parseInlineList(rest);
      else if (rest.startsWith('{')) obj[key] = parseInlineMap(rest);
      else obj[key] = parseScalar(rest);
    }
    return obj;
  }

  const out = parseBlock(0);
  if (!out || typeof out !== 'object' || Array.isArray(out)) throw new Error('front-matter must be a mapping');
  return out as Record<string, unknown>;
}

export interface ParsedPolicy {
  front: Record<string, unknown>;
  prose: string;
  clauses: Record<string, string>;
}

export function parsePolicy(md: string): ParsedPolicy {
  const norm = md.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(norm);
  if (!m) throw new Error('policy.md must start with a YAML front-matter block delimited by ---');
  const front = parseFrontMatter(m[1]!);
  const prose = m[2]!.replace(/\n+$/, '');
  const clauses: Record<string, string> = {};
  for (const line of prose.split('\n')) {
    const cm = /^([A-Z]+\d+)\.\s+(.*)$/.exec(line.trim());
    if (cm) clauses[cm[1]!] = cm[2]!;
  }
  return { front, prose, clauses };
}

/** Canonical JSON: sort keys recursively, NFC strings. */
export function canonicalJSON(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(',')}]`;
  const obj = v as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalJSON(obj[k])}`).join(',')}}`;
}

export function canonicalizePolicy(p: ParsedPolicy): string {
  const norm = (v: unknown): unknown => {
    if (typeof v === 'string') return v.normalize('NFC');
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, norm(x)]));
    }
    return v;
  };
  return canonicalJSON({ front: norm(p.front), prose: p.prose.normalize('NFC') });
}

export function policyHash(p: ParsedPolicy): string {
  return createHash('sha256').update(canonicalizePolicy(p), 'utf8').digest('hex');
}

export function hashPolicyMarkdown(md: string): string {
  return policyHash(parsePolicy(md));
}
