// units.ts — QOR <-> uqor, fee maths. All amounts are bigint uqor internally.
// 1 QOR = 1,000,000 uqor on the Cosmos lane.
export const UQOR_PER_QOR = 1_000_000n;

/** Parse a decimal QOR string to bigint uqor. Never uses Number. */
export function parseQor(s: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`invalid QOR amount: ${JSON.stringify(s)}`);
  const [whole, frac = ''] = s.split('.') as [string, string?];
  return BigInt(whole!) * UQOR_PER_QOR + BigInt(frac.padEnd(6, '0') || '0');
}

/** Format bigint uqor as a QOR string, trimming trailing zeros. */
export function formatQor(u: bigint): string {
  if (u < 0n) throw new Error('negative amount');
  const whole = u / UQOR_PER_QOR;
  const frac = u % UQOR_PER_QOR;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
}

/** Fee = ceil(gas * 0.1 uqor). Integer maths only. */
export const minFee = (gas: bigint): bigint => (gas + 9n) / 10n;

/** Floor a decimal reward string (e.g. "5502771252033663.898...") to bigint uqor. */
export function floorDecimal(s: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s.trim());
  if (!m) throw new Error(`invalid decimal: ${JSON.stringify(s)}`);
  return BigInt(m[1]!);
}
