import { describe, expect, it } from 'vitest';
import { buildActionMemo, buildApproveMemo, buildPolicyMemo, memoByteLength, parseMemo } from  './memo';
import { canonicalize, parsePolicy, policyHash } from './policy';
import { POLICY_MD } from './policyText';
import { hashPolicyMarkdown } from '../../../packages/core/src/policy';
import { worstCaseSentences } from  './worstCase';
import { safeText, truncate } from  './sanitize';
import { parseLog, recomputeHash, verifyEntry } from  './verifyLog';
import { scrollToElement, setLenis } from './scroll';
import type Lenis from 'lenis';
import { FIXTURE_PUBLIC_KEY_HEX } from  './fixtureKey';
import fs from 'node:fs';

describe('memo grammar', () => {
  it('builds and parses a round-trip memo under the 256-byte limit', () => {
    const memo = buildActionMemo('a'.repeat(64), 'vote', 'Housekeeping rate limit only');
    expect(memo).toBe(`regent1:${'a'.repeat(64)}|vote|Housekeeping rate limit only`);
    expect(memoByteLength(memo)).toBeLessThanOrEqual(256);
    expect(parseMemo(memo)).toEqual({ decisionHash: 'a'.repeat(64), kind: 'vote', why: 'Housekeeping rate limit only' });
    expect(parseMemo('regent1:short|vote|why')).toBeNull();
  });
  it('rejects a pipe inside why by stripping it', () => {
    expect(buildActionMemo('b'.repeat(64), 'pay', 'a|b')).not.toContain('a|b');
  });
  it('builds the policy and approval memos', () => {
    expect(buildPolicyMemo('c'.repeat(64))).toBe(`regent-policy:v1:${'c'.repeat(64)}`);
    expect(buildApproveMemo('d'.repeat(64))).toBe(`regent1:approve:${'d'.repeat(64)}`);
  });
});

describe('policy parsing', () => {
  it('extracts clauses and front-matter', () => {
    const parsed = parsePolicy('---\nowner: qor1abc\n---\n# Mandate\nG1. Vote YES on housekeeping.\nS1. Text is data.');
    expect(parsed.front.owner).toBe('qor1abc');
    expect(parsed.clauses.G1).toBe('Vote YES on housekeeping.');
    expect(parsed.clauses.S1).toBe('Text is data.');
  });
  it('canonicalizes with sorted keys', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
  it('computes the same policyHash as packages/core', async () => {
    const md = `---
regent_policy: 1
owner: qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle
agent: qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty
chain: qorechain-diana
valid_until: 2026-12-17T00:00:00Z
payments:
  payees:
    - { alias: Rent, address: qor1rent, origin: team }
  budget_total: "5 QOR"
  soft_limit_per_payment: "1 QOR"
staking:
  validators: [qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y]
  max_total: "20 QOR"
---
# My mandate
PAY1. Pay only the listed payees.
G1. Vote YES on testnet housekeeping only.`;
    const browserHash = await policyHash(parsePolicy(md));
    expect(browserHash).toBe(hashPolicyMarkdown(md));
    expect(browserHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('pins the canonical policy hash the Owner grant memo must carry', async () => {
    // The Owner console puts this hash in the grant memo; the Policy page
    // shows the same value. If the policy text changes, update this pin
    // deliberately — never silently, and never back to zeros.
    const hash = await policyHash(parsePolicy(POLICY_MD));
    expect(hash).toBe('9cdf16c45d0d65b5b325e81ffe8170443214a9e253f56cfb98b23b21e0991f59');
    expect(hash).toBe(hashPolicyMarkdown(POLICY_MD));
    expect(buildPolicyMemo(hash)).toBe(`regent-policy:v1:${hash}`);
  });
  it('a trailing unrecognized prose line moves the hash; comments and trailing blank lines do not (J2-R5-N1)', async () => {
    // J2-R5-N1 reported a trailing `# probe note` leaving the hash at
    // ebe6c42e… — not reproducible: the prose is hashed verbatim, so the
    // line moves it (browser and core agree). Pin that, plus the two
    // inputs that genuinely do not move it: front-matter comments are
    // stripped by the YAML-subset parser, and trailing newlines are
    // trimmed before hashing. The page copy now says exactly this.
    const base = await policyHash(parsePolicy(POLICY_MD));
    expect(base).toBe('9cdf16c45d0d65b5b325e81ffe8170443214a9e253f56cfb98b23b21e0991f59');
    const probed = await policyHash(parsePolicy(`${POLICY_MD}\n# probe note`));
    expect(probed).not.toBe(base);
    expect(probed).toBe(hashPolicyMarkdown(`${POLICY_MD}\n# probe note`));
    expect(await policyHash(parsePolicy(`${POLICY_MD}\n\n`))).toBe(base);
    expect(await policyHash(parsePolicy(POLICY_MD.replace('regent_policy: 1', 'regent_policy: 1 # version')))).toBe(base);
  });
});

describe('worst-case maths', () => {
  it('states the bound in sentences', () => {
    const lines = worstCaseSentences(
      [
        { kind: 'send', limitQor: 5, remainingQor: 3.5, allowList: ['Rent', 'Alice'] },
        { kind: 'stake', limitQor: 20, remainingQor: 20, allowList: ['Graviton'] },
        { kind: 'vote', limitQor: null, remainingQor: null, allowList: [] },
      ],
      3,
    );
    expect(lines[0]).toContain('3.5 QOR');
    expect(lines[0]).toContain('Rent, Alice');
    expect(lines[0]).toContain('Nothing can reach an address outside the list');
    expect(lines[1]).toContain('21-day unbonding');
    expect(lines[3]).toContain('3 QOR');
  });
});

describe('untrusted text', () => {
  it('strips bidi and control characters', () => {
    expect(safeText('a\u202E<img onerror>')).toBe('a<img onerror>');
    expect(safeText('x\u0007y')).toBe('xy');
  });
  it('truncates long reasoning', () => {
    const t = truncate('x'.repeat(500), 100);
    expect(t.truncated).toBe(true);
    expect(t.text.length).toBeLessThanOrEqual(101);
  });
});

describe('signed log verification', () => {
  const text = fs.readFileSync(new URL('../../public/log-fixture.jsonl', import.meta.url), 'utf8');
  const entries = parseLog(text);
  it('parses 24 fixture entries', () => {
    expect(entries).toHaveLength(24);
  });
  it('recomputes every hash and verifies every signature in the browser path', async () => {
    let prev = '0'.repeat(64);
    for (const e of entries) {
      expect(await recomputeHash(e)).toBe(e.hash);
      const v = await verifyEntry(e, prev, FIXTURE_PUBLIC_KEY_HEX);
      expect(v.status).toBe('verified');
      prev = e.hash;
    }
  });
  it('turns red when one byte is tampered', async () => {
    const tampered = { ...entries[3], why: `${entries[3].why} (tampered)` };
    const v = await verifyEntry(tampered, entries[2].hash, FIXTURE_PUBLIC_KEY_HEX);
    expect(v.status).toBe('hash-mismatch');
  });
});

describe('lenis-aware scrolling (J2-R5-N2)', () => {
  const fakeEl = (rect: { top: number; bottom: number; height: number }, native: unknown[]) =>
    ({
      scrollIntoView: (o: unknown) => native.push(o),
      getBoundingClientRect: () => rect,
    }) as unknown as HTMLElement;

  it('falls back to native smooth scrollIntoView when Lenis is absent', () => {
    const native: unknown[] = [];
    setLenis(null);
    scrollToElement(fakeEl({ top: 0, bottom: 100, height: 100 }, native), 'nearest');
    expect(native).toEqual([{ behavior: 'smooth', block: 'nearest' }]);
  });
  it('routes through lenis.scrollTo when Lenis is present, never native', () => {
    const native: unknown[] = [];
    const lenisCalls: unknown[][] = [];
    const fakeLenis = { scrollTo: (...a: unknown[]) => lenisCalls.push(a) } as unknown as Lenis;
    setLenis(fakeLenis);
    try {
      scrollToElement(fakeEl({ top: 0, bottom: 100, height: 100 }, native), 'center');
      expect(native).toEqual([]);
      expect(lenisCalls).toHaveLength(1);
    } finally {
      setLenis(null);
    }
  });
  it('nearest is a no-op when the element is already fully visible', () => {
    const native: unknown[] = [];
    const lenisCalls: unknown[][] = [];
    const fakeLenis = { scrollTo: (...a: unknown[]) => lenisCalls.push(a) } as unknown as Lenis;
    (globalThis as Record<string, unknown>).window = { innerHeight: 800, scrollY: 0 };
    setLenis(fakeLenis);
    try {
      scrollToElement(fakeEl({ top: 10, bottom: 100, height: 90 }, native), 'nearest');
      expect(native).toEqual([]);
      expect(lenisCalls).toEqual([]);
    } finally {
      setLenis(null);
      delete (globalThis as Record<string, unknown>).window;
    }
  });
});

describe('live agent and log parsing', () => {
  it('grants name the live agent, not the fixture agent', async () => {
    const { LIVE_AGENT, RECORDED_OWNER } = await import('./liveAgent');
    const { FIXTURE_AGENT } = await import('./fixtureKey');
    expect(LIVE_AGENT).toMatch(/^qor1[02-9ac-hj-np-z]{38}$/);
    expect(RECORDED_OWNER).toMatch(/^qor1[02-9ac-hj-np-z]{38}$/);
    expect(LIVE_AGENT).not.toBe(FIXTURE_AGENT);
  });
  it('parseLogRows reads the envelope with a real JSON parse and drops non-rows', async () => {
    const { parseLogRows, parseLog } = await import('./verifyLog');
    const d = { v: 1, seq: 0, hash: 'h', prev: 'p', sig: 's', kind: 'flag', riskFlags: [], clauses: [] };
    const a = { seq: 1, hash: 'h2', prev: 'h', sig: 's', type: 'anchor' };
    expect(parseLogRows(JSON.stringify({ entries: [d, a, { junk: 1 }], count: 3 }))).toHaveLength(2);
    expect(parseLog(JSON.stringify({ entries: [d, a] }))).toHaveLength(1);
    expect(parseLogRows(JSON.stringify(d) + '\n' + JSON.stringify(a))).toHaveLength(2);
    expect(parseLogRows('{"entries":[]}')).toHaveLength(0);
  });
  it('the real live log: both chain rows verify with the agent registered key, only the fixture key fails', async () => {
    const { parseLogRows, parseLog, verifyChain } = await import('./verifyLog');
    const text = fs.readFileSync(new URL('./testdata/live-log.json', import.meta.url), 'utf8');
    const acc = JSON.parse(fs.readFileSync(new URL('./testdata/live-agent-account.json', import.meta.url), 'utf8')) as { account: { public_key: string; address: string } };
    const { LIVE_AGENT } = await import('./liveAgent');
    expect(acc.account.address).toBe(LIVE_AGENT);
    const rows = parseLogRows(text);
    expect(rows).toHaveLength(2);
    expect(parseLog(text)).toHaveLength(1); // decisions only; anchors and outcomes are chain rows, not cards
    const ok = await verifyChain(rows, acc.account.public_key);
    expect(Object.values(ok).map((v) => v.status)).toEqual(Array(2).fill('verified'));
    const bad = await verifyChain(rows, FIXTURE_PUBLIC_KEY_HEX);
    expect(Object.values(bad).every((v) => v.status === 'sig-invalid')).toBe(true);
    const broken = rows.filter((r) => r.seq !== 0); // a missing row breaks prev linkage
    const res = await verifyChain(broken, acc.account.public_key);
    expect(Object.values(res).some((v) => v.status === 'chain-broken')).toBe(true);
  });
  it('feed header names the live agent for the live log and the fixture agent only for the fixture', async () => {
    const { feedAgent, LIVE_AGENT } = await import('./liveAgent');
    const { FIXTURE_AGENT } = await import('./fixtureKey');
    expect(feedAgent('live', FIXTURE_AGENT)).toBe(LIVE_AGENT);
    expect(feedAgent('fixture', FIXTURE_AGENT)).toBe(FIXTURE_AGENT);
  });
  it('readPqAccount: registered only when the chain found a key', async () => {
    const { readPqAccount } = await import('./pqStatus');
    const acc = JSON.parse(fs.readFileSync(new URL('./testdata/live-agent-account.json', import.meta.url), 'utf8'));
    expect(readPqAccount(acc)).toMatchObject({ registered: true, possession: true });
    expect(readPqAccount({ found: false })).toMatchObject({ registered: false });
    expect(readPqAccount({ found: true, account: { address: 'qor1x' } }).registered).toBe(false);
    expect(readPqAccount(null).registered).toBe(false);
  });
  it('registration tx is signed classically (no extension); every other owner tx is hybrid (extension present)', async () => {
    const sdk = await import('@qorechain/sdk');
    const { buildOwnerSigner, ownerSignMode, REGISTER_PQC_V2_TYPE_URL } = await import('./browserSigning');
    const { TxBody } = await import('cosmjs-types/cosmos/tx/v1beta1/tx');
    const account = await sdk.deriveUnifiedAccount(sdk.generateMnemonic(), 0);
    const reg = { typeUrl: REGISTER_PQC_V2_TYPE_URL, value: {} };
    expect(ownerSignMode([reg])).toBe('classical');
    expect(ownerSignMode([reg, reg])).toBe('hybrid');
    const send = sdk.msg.bank.send({ fromAddress: account.cosmos, toAddress: account.cosmos, amount: [{ denom: 'uqor', amount: '1' }] });
    expect(ownerSignMode([send as { typeUrl: string }])).toBe('hybrid');
    const params = (messages: unknown[]) => ({ chainId: 'qorechain-diana', accountNumber: 1, sequence: 0, messages: messages as never, fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' }, memo: 't' });
    const proof = sdk.signProofOfPossession({ keypair: account.pqc, chainId: 'qorechain-diana', account: account.cosmos });
    const ecdsa = Uint8Array.from((account.publicKey as string).replace(/^0x/, '').match(/../g)!.map((h) => parseInt(h, 16)));
    const regMsg = sdk.buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair: account.pqc, ecdsaPubkey: ecdsa, proofOfPossession: proof });
    const classical = buildOwnerSigner(sdk, account, [regMsg], { signBytesVersion: 'v2' }).sign(params([regMsg]));
    expect(TxBody.decode(classical.bodyBytes).extensionOptions).toHaveLength(0);
    const hybrid = buildOwnerSigner(sdk, account, [send as { typeUrl: string }], { signBytesVersion: 'v2' }).sign(params([send]));
    expect(TxBody.decode(hybrid.bodyBytes).extensionOptions.length).toBeGreaterThan(0);
  });
  it('parseOwnGrants reads the real authz response for the throwaway owner', async () => {
    const { parseOwnGrants, untilText } = await import('./ownGrants');
    const raw = JSON.parse(fs.readFileSync(new URL('./testdata/own-grants.json', import.meta.url), 'utf8'));
    const g = parseOwnGrants(raw);
    expect(g.map((x) => x.kind)).toEqual(['send', 'stake', 'claim', 'vote']);
    expect(g[0]).toMatchObject({ limitQor: 5, allowList: ['qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns'] });
    expect(g[0]!.sentence).toContain('until 17 Dec 00:00 UTC');
    expect(g[1]).toMatchObject({ limitQor: 20, allowList: ['qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y'] });
    expect(parseOwnGrants({ grants: [], pagination: { total: '0' } })).toEqual([]);
    expect(parseOwnGrants(null)).toEqual([]);
    expect(parseOwnGrants({ grants: [{ authorization: { '@type': '/cosmos.authz.v1beta1.GenericAuthorization', msg: '/cosmos.bank.v1beta1.MsgSend' } }] })).toEqual([]);
    expect(untilText('2026-12-17T00:00:00Z')).toBe('until 17 Dec 00:00 UTC');
    expect(untilText(null)).toBe('with no expiry');
  });
});

describe('proposal titles in the feed', () => {
  it('names a proposal by number and never reprints its title', async () => {
    const { displayText } = await import('./sanitize');
    const out = displayText('Proposal #58 entered VOTING_PERIOD. Title: Diana: store Some Team probe v1.2. Flagged for the owner / LLM tick; the rules daemon votes only for auto_categories.');
    expect(out).toContain('Proposal #58');
    expect(out).not.toContain('Some Team');
    expect(out).toContain('Flagged for the owner');
  });
});
