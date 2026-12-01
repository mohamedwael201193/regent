/** On-chain anchors of the agent's decision log (DecisionLog contract, QoreChain testnet, chain id 9800).
 *  Read-only eth_call from the browser. The agent wrote each hash through an EVM window whose only
 *  allowed target is this contract. A card is "anchored" only when the on-chain hash for its seq equals its own hash. */
export const DECISION_LOG_ADDRESS = '0x05b978b827050c1127ecb04e49f95b7bd364aa40';
/** EVM form of the live agent account (qor1tgrjess...). */
export const LIVE_AGENT_EVM = '0x5a072cC216CB53719BE4C6CFb775d09B884b691B';
const EVM_URL = 'https://evm-testnet.qore.host';

export type AnchorState = 'anchored' | 'mismatch' | 'not-anchored';

function pad(hex: string): string {
  return hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
}

async function ethCall(data: string): Promise<string> {
  const res = await fetch(EVM_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: DECISION_LOG_ADDRESS, data }, 'latest'] }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as { result?: string; error?: { message?: string } };
  if (!j.result) throw new Error(j.error?.message ?? 'eth_call returned no result');
  return j.result;
}

/** Map seq -> anchor state for the given entries. Throws when the chain cannot be read, so the page can say "could not read" instead of "not anchored". */
export async function readAnchors(entries: { seq: number; hash: string }[]): Promise<{ count: number; states: Record<number, AnchorState> }> {
  const count = Number(BigInt(await ethCall('0xf8977e96' + pad(LIVE_AGENT_EVM))));
  const states: Record<number, AnchorState> = {};
  for (const e of entries) {
    if (e.seq >= count) { states[e.seq] = 'not-anchored'; continue; }
    const onChain = (await ethCall('0xf161541d' + pad(LIVE_AGENT_EVM) + BigInt(e.seq).toString(16).padStart(64, '0'))).toLowerCase();
    states[e.seq] = onChain === '0x' + e.hash.toLowerCase() ? 'anchored' : 'mismatch';
  }
  return { count, states };
}
