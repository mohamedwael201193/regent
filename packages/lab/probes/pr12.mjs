// pr12.mjs — PR12 phone signing. Records OPEN: the real run needs the Phase 4
// build (owner console) on a real Android Chrome phone — keygen, unlock, and
// a hybrid-signed grant tx. The Pocket Drop spike already proved the
// primitives (keygen 47 ms, sign 36-39 ms on real Android Chrome), but Regent's
// own phone run has not happened. Fallback if no phone run is possible:
// laptop browser plus phone screenshots, stated as such.
import { recordProbe } from '../lib.mjs';

async function main() {
  recordProbe({
    id: 'PR12',
    question: 'Phone signing: real bundle on Android Chrome — keygen, unlock, hybrid sign a grant tx',
    procedure: 'Phase 4 owner console on a real Android phone (not yet built)',
    result: 'OPEN', txHashes: [],
    errorText: 'Phase 4 build not present; no phone run attempted',
    decision: 'OPEN until the Phase 5 phone run. Primitives are proven by the Pocket Drop spike (keygen 47 ms, sign 36-39 ms on real Android Chrome), but that does not stand in for Regent\'s own phone run. Fallback, if no phone run is possible: laptop browser plus phone screenshots, stated as such.',
    extra: { phase4Build: false, spikeReference: 'Pocket Drop ML-DSA-87 keygen 47 ms / sign 36-39 ms on real Android Chrome' },
  });
  console.log('PR12: OPEN — needs the Phase 4 build + a real phone.');
}
main();
