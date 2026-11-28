import { describe, it, expect } from 'vitest';
import { parseQor, formatQor, minFee, floorDecimal, UQOR_PER_QOR } from '../src/units.js';

describe('units', () => {
  it('parses QOR decimals to bigint uqor', () => {
    expect(parseQor('0')).toBe(0n);
    expect(parseQor('1')).toBe(1_000_000n);
    expect(parseQor('5.5')).toBe(5_500_000n);
    expect(parseQor('0.000001')).toBe(1n);
    expect(parseQor('400')).toBe(400_000_000n);
    expect(parseQor('0.123456')).toBe(123456n);
  });
  it('rejects bad amounts', () => {
    for (const bad of ['', '1.1234567', '-1', '1e6', '1,000', ' 1', '1 ', 'abc', '.5']) {
      expect(() => parseQor(bad)).toThrow();
    }
  });
  it('formats uqor back, trimming zeros', () => {
    expect(formatQor(0n)).toBe('0');
    expect(formatQor(1_000_000n)).toBe('1');
    expect(formatQor(5_500_000n)).toBe('5.5');
    expect(formatQor(1n)).toBe('0.000001');
    expect(formatQor(123456n)).toBe('0.123456');
    expect(() => formatQor(-1n)).toThrow();
  });
  it('round-trips', () => {
    for (const s of ['0', '0.000001', '1.5', '20', '400', '5.000001']) {
      expect(formatQor(parseQor(s))).toBe(s);
    }
  });
  it('fee is ceil(gas * 0.1 uqor), integer only', () => {
    expect(minFee(0n)).toBe(0n);
    expect(minFee(10n)).toBe(1n);
    expect(minFee(11n)).toBe(2n);
    expect(minFee(400_000n)).toBe(40_000n);
    expect(minFee(186_525n)).toBe(18_653n);
    expect(UQOR_PER_QOR).toBe(1_000_000n);
  });
  it('floors decimal reward strings', () => {
    expect(floorDecimal('5502771252033663.898')).toBe(5502771252033663n);
    expect(floorDecimal('0.5')).toBe(0n);
    expect(floorDecimal('42')).toBe(42n);
    expect(() => floorDecimal('abc')).toThrow();
    expect(() => floorDecimal('1.2.3')).toThrow();
  });
});
