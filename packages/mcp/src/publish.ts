// Log publisher (plan 2/5). Copies new lines from the local append-only
// log (~/.regent/log.jsonl) to evidence/log/regent-log.jsonl in the repo
// and, with --push, commits and pushes them as DEVMO. The push uses a
// fine-grained token (GITHUB_TOKEN) only through a push-time
// `-c http.extraheader`, never in the URL and never stored in git config.
// The token value is never printed or logged.
import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_AUTHOR = 'DEVMO';
const GIT_AUTHOR_EMAIL = '72895329+mohamedwael201193@users.noreply.github.com';

export interface PublishResult {
  newLines: number;
  committed: boolean;
  pushed: boolean;
  logPath: string;
}

export async function publishLog(
  homeDir: string,
  repoRoot: string,
  opts: { push?: boolean } = {},
): Promise<PublishResult> {
  const src = join(homeDir, 'log.jsonl');
  const destDir = join(repoRoot, 'evidence', 'log');
  const dest = join(destDir, 'regent-log.jsonl');
  await mkdir(destDir, { recursive: true });
  let srcText = '';
  try {
    srcText = await readFile(src, 'utf8');
  } catch {
    return { newLines: 0, committed: false, pushed: false, logPath: dest };
  }
  let destText = '';
  try {
    destText = await readFile(dest, 'utf8');
  } catch {
    destText = '';
  }
  const srcLines = srcText.split('\n').filter((l) => l.trim().length > 0);
  const destLines = new Set(destText.split('\n').filter((l) => l.trim().length > 0));
  const fresh = srcLines.filter((l) => !destLines.has(l));
  if (fresh.length === 0) {
    return { newLines: 0, committed: false, pushed: false, logPath: dest };
  }
  await appendFile(dest, `${fresh.join('\n')}\n`);
  if (!opts.push) {
    return { newLines: fresh.length, committed: false, pushed: false, logPath: dest };
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set; cannot push the log');
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: GIT_AUTHOR,
    GIT_AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: GIT_AUTHOR,
    GIT_COMMITTER_EMAIL: GIT_AUTHOR_EMAIL,
  };
  const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  await execFileAsync('git', ['-C', repoRoot, 'add', 'evidence/log/regent-log.jsonl'], { env });
  await execFileAsync(
    'git',
    ['-C', repoRoot, '-c', `user.name=${GIT_AUTHOR}`, '-c', `user.email=${GIT_AUTHOR_EMAIL}`,
     'commit', '-m', `Publish Regent decision log (${fresh.length} new entries)`],
    { env },
  );
  await execFileAsync(
    'git',
    ['-C', repoRoot, '-c', `http.extraheader=${header}`, 'push', 'origin', 'main'],
    { env },
  );
  return { newLines: fresh.length, committed: true, pushed: true, logPath: dest };
}

export async function appendLocalLogLine(homeDir: string, line: string): Promise<void> {
  await mkdir(homeDir, { recursive: true });
  await appendFile(join(homeDir, 'log.jsonl'), `${line}\n`, { mode: 0o600 });
}

export async function readLocalLog(homeDir: string): Promise<string[]> {
  try {
    const text = await readFile(join(homeDir, 'log.jsonl'), 'utf8');
    return text.split('\n').filter((l) => l.trim().length > 0);
  } catch {
    return [];
  }
}

export { writeFile as _writeFileForTests };
