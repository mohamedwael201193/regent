/** Browser signing through the SDK + the same-origin RPC proxy (plan §4).
 *  The owner mnemonic never leaves memory; the proxy only ever sees signed
 *  transaction bytes. */

export interface ProxyBroadcastResult {
  code: number;
  transactionHash: string;
  height?: number;
  gasUsed?: bigint;
  gasWanted?: bigint;
  rawLog?: string;
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC proxy ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (json.error) throw new Error(json.error.message ?? 'RPC error');
  return json.result;
}

/** Satisfies the SDK EthBroadcaster interface via /api/rpc. */
export const ProxyBroadcaster: {
  /** Called with the hash as soon as the node accepts the signed tx, before it is in a block. */
  onSent?: (hash: string) => void;
  broadcastTx(tx: Uint8Array, _timeoutMs?: number, _pollIntervalMs?: number): Promise<ProxyBroadcastResult>;
} = {
  async broadcastTx(tx: Uint8Array, _timeoutMs?: number, _pollIntervalMs?: number): Promise<ProxyBroadcastResult> {
    const b64 = btoa(String.fromCharCode(...tx));
    const result = (await rpcCall('broadcast_tx_sync', [b64])) as { hash?: string; code?: number; log?: string };
    const hash = result.hash ?? '';
    if (!hash) throw new Error('Broadcast returned no hash');
    ProxyBroadcaster.onSent?.(hash);
    // Poll the tx until it is indexed (up to ~20 s).
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const res = await fetch(`/api/rest/cosmos/tx/v1beta1/txs/${hash}`);
        if (res.ok) {
          const data = (await res.json()) as {
            tx_response?: { code?: number; height?: string; raw_log?: string; gas_used?: string; gas_wanted?: string };
          };
          const tr = data.tx_response;
          if (tr && typeof tr.code === 'number') {
            return {
              code: tr.code,
              transactionHash: hash,
              height: tr.height ? Number(tr.height) : undefined,
              gasUsed: tr.gas_used ? BigInt(tr.gas_used) : undefined,
              gasWanted: tr.gas_wanted ? BigInt(tr.gas_wanted) : undefined,
              rawLog: tr.raw_log,
            };
          }
        }
      } catch {
        /* keep polling */
      }
    }
    return { code: result.code ?? 0, transactionHash: hash, rawLog: result.log };
  },
};

export async function fetchAccountInfo(address: string): Promise<{ accountNumber: number; sequence: number }> {
  const res = await fetch(`/api/rest/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`Account lookup ${res.status}`);
  const data = (await res.json()) as {
    account?: { account_number?: string; sequence?: string };
  };
  return {
    accountNumber: Number(data.account?.account_number ?? 0),
    sequence: Number(data.account?.sequence ?? 0),
  };
}

export const REGISTER_PQC_V2_TYPE_URL = '/qorechain.pqc.v1.MsgRegisterPQCKeyV2';

/** The chain accepts a bare key registration only without the hybrid extension (the account has no key yet), and every other owner tx only with it. Decided by message type, never by a caller flag. */
export function ownerSignMode(messages: ReadonlyArray<{ typeUrl: string }>): 'classical' | 'hybrid' {
  return messages.length === 1 && messages[0]!.typeUrl === REGISTER_PQC_V2_TYPE_URL ? 'classical' : 'hybrid';
}

export function buildOwnerSigner(
  sdk: typeof import('@qorechain/sdk'),
  account: import('@qorechain/sdk').UnifiedAccount,
  messages: ReadonlyArray<{ typeUrl: string }>,
  hybridOptions: { rest?: string; signBytesVersion?: 'v1' | 'v2' },
) {
  const mode = ownerSignMode(messages);
  return new sdk.EthNativeSigner(account, mode === 'classical' ? { signMode: 'classical' } : { signMode: 'hybrid', ...hybridOptions });
}
