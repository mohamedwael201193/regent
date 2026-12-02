import { shortHash, txUrl } from '../lib/labels';

/**
 * hint: the explorer has no testnet deep link (verified 30 Nov 2026: the
 * network is a cookie set by the explorer's own Testnet button), so a link
 * opens on Mainnet. Pass hint where a single tx link stands alone; on tables
 * and lists one shared line above the group says it once.
 */
export function TxLink({ hash, label, hint = false, onDark = false }: { hash: string; label?: string; hint?: boolean; onDark?: boolean }) {
  return (
    <>
    <a
      href={txUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="rg-mono rg-hash"
      style={{ fontSize: 14, color: onDark ? '#c9bfff' : '#4b2fe0', textDecoration: 'none', overflowWrap: 'anywhere' }}
      aria-label={`Transaction ${hash} on the QoreChain explorer`}
    >
      {label ?? shortHash(hash)} ↗
    </a>
    {hint && (
      <span style={{ display: 'block', fontSize: 14, color: '#4b5563', marginTop: 4 }}>
        Mainnet by default; click Testnet once in the explorer header
      </span>
    )}
    </>
  );
}
