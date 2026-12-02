// node --test ops/render: the relay accepts only well-formed bind/policy requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGateRequest, explainRevert, GATE } from './gate-relay.mjs';

const owner = 'qor14qfqj6gfqlunvs9ug4rscghltp5g7lsp6e5al8';
const rent = 'qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns';

test('relays only to the deployed MandateGate', () => assert.equal(GATE, '0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f'));
test('bind needs only the owner', () => assert.deepEqual(parseGateRequest({ owner, action: 'bind' }), { owner, action: 'bind' }));
test('rejects other actions', () => assert.equal(parseGateRequest({ owner, action: 'transfer' }).error, 'ActionMustBeBindOrPolicy'));
test('rejects a malformed owner', () => assert.equal(parseGateRequest({ owner: '0xabc', action: 'bind' }).error, 'AddressMalformed'));
test('policy: parses payees and caps', () => {
  const r = parseGateRequest({ owner, action: 'policy', payees: [rent], perTxUqor: '50000', dailyUqor: '120000' });
  assert.equal(r.perTx, 50000n);
  assert.equal(r.daily, 120000n);
});
test('policy: daily cap below the per-payment cap is refused', () =>
  assert.equal(parseGateRequest({ owner, action: 'policy', payees: [rent], perTxUqor: '5', dailyUqor: '4' }).error, 'CapsMalformed'));
test('policy: no payees, repeats or more than 16 are refused', () => {
  assert.equal(parseGateRequest({ owner, action: 'policy', payees: [], perTxUqor: '1', dailyUqor: '1' }).error, 'PayeesMalformed');
  assert.equal(parseGateRequest({ owner, action: 'policy', payees: [rent, rent], perTxUqor: '1', dailyUqor: '1' }).error, 'PayeesRepeated');
  assert.equal(parseGateRequest({ owner, action: 'policy', payees: Array(17).fill(rent), perTxUqor: '1', dailyUqor: '1' }).error, 'PayeesMalformed');
});
test('explains contract refusals in plain words', () => assert.match(explainRevert('BadPqcSignature'), /did not verify/));
