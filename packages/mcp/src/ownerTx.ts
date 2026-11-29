// Owner-side signing helper for the CLI (never the MCP server). Opens a
// role keystore (scrypt+AES-GCM, plan 2.6) and broadcasts owner-signed txs
// with EthNativeSigner. The owner passphrase comes from the environment or
// an interactive TTY prompt; it is never printed, logged, or written to a
// file. No owner key material ever enters an MCP client config.
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { UnifiedAccount } from '@qorechain/sdk';
import { Chain, sendTx } from '@regent/core';
import { openKeystoreFile } from './realAdapter.js';
import { withLock } from './lock.js';

export interface OwnerTxResult {
  hash: string;
  code: number;
  height?: string;
  rawLog?: string;
  admitted: boolean;
  error?: string;
}

export function keystorePathFor(role: 'owner' | 'agent', homeDir: string): string {
  if (role === 'owner') {
    return process.env.REGENT_OWNER_KEYSTORE ?? join(homeDir, 'owner.keystore.json');
  }
  return process.env.REGENT_AGENT_KEYSTORE ?? join(homeDir, 'agent.keystore.json');
}

export function passphraseEnvFor(role: 'owner' | 'agent'): string | undefined {
  return role === 'owner'
    ? process.env.REGENT_OWNER_PASSPHRASE
    : process.env.REGENT_AGENT_PASSPHRASE;
}

/** Read a passphrase without echoing it (TTY only). */
export function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(new Error('stdin is not a TTY'));
      return;
    }
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    let buf = '';
    const onData = (ch: Buffer): void => {
      const s = ch.toString('utf8');
      if (s === '\n' || s === '\r' || s === '\u0004') {
        cleanup();
        process.stdout.write('\n');
        resolve(buf);
      } else if (s === '\u0003') {
        cleanup();
        process.stdout.write('\n');
        reject(new Error('cancelled'));
      } else if (s === '\u007f') {
        buf = buf.slice(0, -1);
      } else {
        buf += s;
      }
    };
    const cleanup = (): void => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

export async function openRoleAccount(
  role: 'owner' | 'agent',
  homeDir: string,
): Promise<UnifiedAccount> {
  const path = keystorePathFor(role, homeDir);
  let passphrase = passphraseEnvFor(role);
  if (!passphrase) {
    if (!process.stdin.isTTY) {
      throw new Error(`passphrase for ${role} is not set and stdin is not a TTY`);
    }
    passphrase = await promptHidden(`Passphrase for ${role} keystore: `);
  }
  return openKeystoreFile(path, passphrase);
}

export async function sendOwnerTx(
  account: UnifiedAccount,
  msgs: Array<{ typeUrl: string; value: Record<string, unknown> }>,
  opts: { gas: bigint; memo?: string; restUrl: string; rpcUrl: string; homeDir: string; mode?: 'hybrid' | 'classical' },
): Promise<OwnerTxResult> {
  return withLock(opts.homeDir, account.cosmos, async () => {
    const chain = new Chain({ rest: opts.restUrl, rpc: opts.rpcUrl });
    const res = await sendTx(
      chain,
      account,
      msgs as unknown as Array<{ typeUrl: string; value: Uint8Array }>,
      { gas: opts.gas, memo: opts.memo, mode: opts.mode ?? 'hybrid' },
    );
    return {
      hash: (res.hash ?? '').toUpperCase(),
      code: res.code ?? 0,
      height: res.height,
      rawLog: res.rawLog,
      admitted: res.admitted,
      error: res.error,
    };
  });
}

export function defaultHomeDir(): string {
  return process.env.REGENT_HOME ?? join(homedir(), '.regent');
}
