import { shortHash, txUrl } from '../lib/labels';

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a
      href={txUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="rg-mono rg-hash"
      style={{ fontSize: 13, color: '#5B3DF5', textDecoration: 'none', overflowWrap: 'anywhere' }}
      aria-label={`Transaction ${hash} on the QoreChain explorer`}
    >
      {label ?? shortHash(hash)} ↗
    </a>
  );
}
