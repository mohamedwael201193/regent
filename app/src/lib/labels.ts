/** Evidence tags. Every number/claim on the site carries one of these. */
export type TagKind = 'LIVE' | 'RECORDED' | 'ILLUSTRATION' | 'SNAPSHOT' | 'AS WRITTEN';

export const EXPLORER = 'https://explore.qore.network/tx/';
export const CHAIN_ID = 'qorechain-diana';

export function txUrl(hash: string): string {
  return `${EXPLORER}${hash}`;
}

export function shortHash(hash: string, head = 6, tail = 4): string {
  if (hash.length <= head + tail + 3) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}
