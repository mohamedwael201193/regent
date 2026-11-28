// Amount helpers for the MCP package. These mirror the semantics of
// packages/core/src/units.ts (1 QOR = 1,000,000 uqor, decimal strings parsed
// without Number) so the server can validate tool inputs without depending
// on core at import time. The real adapter delegates to core where it can.
export const UQOR_PER_QOR = 1_000_000n;

export function parseQor(s: string): bigint {
  if (typeof s !== 'string' || !/^\d+(\.\d{1,6})?$/.test(s.trim())) {
    throw new Error(`invalid QOR amount: ${JSON.stringify(s)}`);
  }
  const [whole, frac = ''] = s.trim().split('.');
  return BigInt(whole ?? '0') * UQOR_PER_QOR + BigInt(frac.padEnd(6, '0') || '0');
}

export function formatQor(u: bigint): string {
  const neg = u < 0n;
  const abs = neg ? -u : u;
  const whole = abs / UQOR_PER_QOR;
  const frac = (abs % UQOR_PER_QOR).toString().padStart(6, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`;
}

/** ceil(gas * 0.1) uqor, integer math only. */
export function minFee(gas: bigint): bigint {
  return (gas + 9n) / 10n;
}

/** Fixed gas limits from the plan (2.9); fee follows minFee. */
export const GAS = {
  exec: 400_000n,
  restake: 600_000n,
  grantTx: 900_000n,
  anchor: 300_000n,
} as const;
