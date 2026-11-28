// Cross-process locks (plan 2, "Cross-process lock"). The MCP server, the
// rules daemon and the CLI may all sign with the agent account; without a
// lock two processes race on the account sequence. Lock files live under
// REGENT_HOME and go stale after 120 s.
import { open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const STALE_MS = 120_000;

export async function withLock<T>(
  homeDir: string,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  const path = join(homeDir, `${name}.lock`);
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  for (;;) {
    try {
      handle = await open(path, 'wx');
      break;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      // Stale lock? A lock older than STALE_MS is removed and retried.
      try {
        const st = await stat(path);
        if (Date.now() - st.mtimeMs > STALE_MS) {
          await rm(path, { force: true });
          continue;
        }
      } catch {
        continue; // lock vanished between open and stat; retry
      }
      // Live lock held by another process: wait briefly, then retry.
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  try {
    await writeFile(path, `${process.pid}\n`);
    return await fn();
  } finally {
    if (handle) await handle.close();
    await rm(path, { force: true });
  }
}

export async function readLockPid(homeDir: string, name: string): Promise<number | null> {
  try {
    const text = await readFile(join(homeDir, `${name}.lock`), 'utf8');
    const pid = Number.parseInt(text.trim(), 10);
    return Number.isFinite(pid) ? pid : null;
  } catch {
    return null;
  }
}
