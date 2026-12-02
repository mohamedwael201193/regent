import { describe, expect, it } from 'vitest';
import { isChunkLoadError, isNetworkError } from './chunkError';

describe('load errors are never signature verdicts', () => {
  it('recognises stale-chunk errors from each browser', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/network-BOdUMAW2.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('ML-DSA-87 signature does not verify'))).toBe(false);
  });
  it('recognises chain read failures', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkError(new Error('REST 502 for /qorechain/pqc/v1/account/x'))).toBe(true);
    expect(isNetworkError(new Error('classical signature mismatch'))).toBe(false);
  });
});
