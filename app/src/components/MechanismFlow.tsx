// MechanismFlow — the hero's second anchor (taste-skill rule 7: a small
// diagram visual with pulses running along the lines).
// The mechanism in four steps, every value real:
//   Grant     — the owner writes the policy; its hash rides new grant memos.
//   Decision  — the agent decides inside the grants and hashes the why.
//   Signature — the decision is signed ML-DSA-87 (+ secp256k1): 4,627 bytes.
//   Anchor    — the hash rides the memo of the recorded grant transaction.
// The connectors are real SVGs: the line draws itself in on load
// (stroke-dashoffset), and a pulse dot travels along it forever. Reduced
// motion: the lines are fully drawn and the pulses do not move.
const STEPS = [
  {
    n: '1',
    title: 'Grant',
    value: 'policy ebe6c42e…',
    note: 'Owner writes four powers; the policy hash rides new grant memos.',
  },
  {
    n: '2',
    title: 'Decision',
    // J1-R2-01: the mined Rent payment is 0.04 QOR (tx 6B261D…8140 paid
    // 40,000 uqor, code 0, height 10890452) — the old '0.5 QOR' was
    // 12.5x the receipt. Value cites that real tx, not a fixture hash.
    value: 'pay tx 6B261D91…',
    note: 'Agent pays Rent 0.04 QOR — inside the grants, hash of the why.',
  },
  {
    n: '3',
    title: 'Signature',
    value: '4,627 bytes',
    note: 'ML-DSA-87 + secp256k1 sign the decision. No key leaves the agent.',
  },
  {
    n: '4',
    title: 'Anchor',
    value: 'grant tx · code 0',
    note: 'The recorded grant tx, code 0. The chain enforces the rest.',
  },
];

function Connector({ delay }: { delay: string }) {
  return (
    <svg
      className="rg-flow-conn"
      width="56"
      height="24"
      viewBox="0 0 56 24"
      aria-hidden
      style={{ flexShrink: 0 }}
    >
      <line
        className="rg-flow-line"
        x1="2"
        y1="12"
        x2="54"
        y2="12"
        stroke="#0B0F14"
        strokeOpacity="0.35"
        strokeWidth="1.5"
      />
      <circle className="rg-flow-pulse" style={{ animationDelay: delay }} cx="6" cy="12" r="3.5" fill="#5B3DF5" />
    </svg>
  );
}

export function MechanismFlow() {
  return (
    <div
      className="rg-flow"
      style={{
        maxWidth: 1200,
        margin: '56px auto 0',
        position: 'relative',
        border: '1px solid rgba(11,15,20,.14)',
        borderRadius: 16,
        background: 'rgba(246,244,239,.72)',
        padding: '20px 24px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
        {STEPS.map((s, i) => (
          <div key={s.title} style={{ display: 'contents' }}>
            <div style={{ flex: '1 1 0', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span className="rg-mono" style={{ color: '#5B3DF5', fontWeight: 700, fontSize: 13 }}>
                  {s.n}
                </span>
                <strong style={{ fontSize: 15 }}>{s.title}</strong>
              </div>
              <div className="rg-mono" style={{ fontSize: 12, color: '#0B0F14', marginTop: 6, overflowWrap: 'anywhere' }}>
                {s.value}
              </div>
              <p style={{ fontSize: 13, lineHeight: 1.5, color: '#3d434c', margin: '6px 0 0' }}>{s.note}</p>
            </div>
            {i < STEPS.length - 1 && (
              <div className="rg-flow-conn-wrap" style={{ display: 'flex', alignItems: 'center', flexShrink: 0, padding: '0 4px' }}>
                <Connector delay={`${i * 0.9}s`} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
