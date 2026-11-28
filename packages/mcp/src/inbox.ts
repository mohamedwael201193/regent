// Inbox (plan 2). Requests live under REGENT_HOME/inbox/requests as
// `<id>.json` or `<id>.txt`. They are read-only to the AI and everything
// read from them is returned under an `untrusted` key. Files are created by
// the owner (copy-paste) or by `regent inbox add`.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface InboxItem {
  id: string;
  source: string;
  receivedAt: string;
  text: string;
}

export function inboxDir(homeDir: string): string {
  return join(homeDir, 'inbox', 'requests');
}

export async function listInbox(homeDir: string): Promise<InboxItem[]> {
  const dir = inboxDir(homeDir);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const items: InboxItem[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith('.json') && !name.endsWith('.txt')) continue;
    const raw = await readFile(join(dir, name), 'utf8');
    const id = name.replace(/\.(json|txt)$/, '');
    if (name.endsWith('.json')) {
      try {
        const parsed = JSON.parse(raw) as Partial<InboxItem>;
        items.push({
          id: parsed.id ?? id,
          source: parsed.source ?? 'manual',
          receivedAt: parsed.receivedAt ?? '',
          text: parsed.text ?? raw,
        });
        continue;
      } catch {
        // fall through: treat as plain text
      }
    }
    items.push({ id, source: 'manual', receivedAt: '', text: raw });
  }
  return items;
}

export async function addInboxItem(
  homeDir: string,
  item: { id: string; source: string; text: string },
): Promise<string> {
  const dir = inboxDir(homeDir);
  await mkdir(dir, { recursive: true });
  const receivedAt = new Date().toISOString();
  const path = join(dir, `${item.id}.json`);
  await writeFile(
    path,
    `${JSON.stringify({ id: item.id, source: item.source, receivedAt, text: item.text }, null, 2)}\n`,
    { mode: 0o600 },
  );
  return path;
}
