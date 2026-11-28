// Owner-side signing helper for the CLI (never the MCP server). Opens a
// role keystore (scrypt+AES-GCM, plan 2.6) and broadcasts owner-signed txs
// with EthNativeSigner. The owner passphrase comes from the environment or
// an interactive TTY prompt; it is never printed, logged, or written to a
// file. No owner key material ever enters an MCP client config.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StargateClient } from '@cosmjs/stargate';
import { EthNativeSigner } from '@qorechain/sdk';
import type { UnifiedAccount } from '@qorechain/sdk';
import { minFee } from './amounts.js';
import { CHAIN_ID } from './context.js';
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

async function restJson<T>(base: string, path: string): Promise<T> {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`REST ${res.status} ${path}`);
  return (await res.json()) as T;
}

export async function sendOwnerTx(
  account: UnifiedAccount,
  msgs: Array<{ typeUrl: string; value: Record<string, unknown> }>,
  opts: { gas: bigint; memo?: string; restUrl: string; rpcUrl: string; homeDir: string; mode?: 'hybrid' | 'classical' },
): Promise<OwnerTxResult> {
  return withLock(opts.homeDir, account.cosmos, async () => {
    const accData = await restJson<{ account?: Record<string, unknown> }>(
      opts.restUrl,
      `/cosmos/auth/v1beta1/accounts/${account.cosmos}`,
    );
    const raw = (accData.account ?? {}) as Record<string, unknown>;
    const base = (raw.base_account ?? raw) as Record<string, unknown>;
    const accountNumber = BigInt(String(base.account_number ?? '0'));
    const sequence = BigInt(String(base.sequence ?? '0'));
    const signer = new EthNativeSigner(account, {
      signMode: opts.mode ?? 'hybrid',
      rest: opts.restUrl,
    });
    const client = await StargateClient.connect(opts.rpcUrl);
    try {
      const fee = {
        amount: [{ denom: 'uqor', amount: String(minFee(opts.gas)) }],
        gas: String(opts.gas),
      };
      let result;
      try {
        result = await signer.signAndBroadcast(client, {
          chainId: CHAIN_ID,
          accountNumber,
          sequence,
          fee,
          messages: msgs as never,
          memo: opts.memo,
        });
      } catch (err) {
        return { hash: '', code: 0, admitted: false, error: err instanceof Error ? err.message : String(err) };
      }
      const hash = String(result.transactionHash).toUpperCase();
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          const tx = await restJson<{
            tx_response?: { code?: number; height?: string; raw_log?: string };
          }>(opts.restUrl, `/cosmos/tx/v1beta1/txs/${hash}`);
          if (tx.tx_response) {
            return {
              hash,
              code: Number(tx.tx_response.code ?? 0),
              height: tx.tx_response.height,
              rawLog: tx.tx_response.raw_log,
              admitted: true,
            };
          }
        } catch {
          // not mined yet
        }
      }
      return { hash, code: Number(result.code), admitted: true };
    } finally {
      client.disconnect();
    }
  });
}

export function defaultHomeDir(): string {
  return process.env.REGENT_HOME ?? join(homedir(), '.regent');
}
