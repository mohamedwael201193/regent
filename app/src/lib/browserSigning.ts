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
export const ProxyBroadcaster = {
  async broadcastTx(tx: Uint8Array, _timeoutMs?: number, _pollIntervalMs?: number): Promise<ProxyBroadcastResult> {
    const b64 = btoa(String.fromCharCode(...tx));
    const result = (await rpcCall('broadcast_tx_sync', [b64])) as { hash?: string; code?: number; log?: string };
    const hash = result.hash ?? '';
    if (!hash) throw new Error('Broadcast returned no hash');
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
