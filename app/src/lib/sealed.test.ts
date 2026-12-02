import { describe, expect, it } from 'vitest';
import * as B from './sealed';
// @ts-expect-error plain .mjs from the agent side, no type declarations
import * as A from '../../../packages/lab/sealed.mjs';

const aad = B.sealAad({ thread: 'regent/client/qor1owner', seq: 7, from: 'qor1owner', to: 'qor1agent' });

describe('sealed commands (ML-KEM-1024)', () => {
  it('derives the same key pair from the same wallet secret, on both sides', async () => {
    const s = new Uint8Array(32).fill(3);
    const b = await B.deriveKemKeypair(s, 'regent-agent-kem-v1');
    const a = await A.deriveKemKeypair(s, 'regent-agent-kem-v1');
    expect(b.publicKey.length).toBe(1568);
    expect(B.b64(b.publicKey)).toBe(A.b64(a.publicKey));
    const other = await B.deriveKemKeypair(s, 'regent-owner-kem-v1');
    expect(B.b64(other.publicKey)).not.toBe(B.b64(b.publicKey));
  });

  it('the agent opens what the browser sealed, and the browser opens the reply', async () => {
    const agent = await A.deriveKemKeypair(new Uint8Array(32).fill(1), 'regent-agent-kem-v1');
    const owner = await B.deriveKemKeypair(new Uint8Array(32).fill(2), 'regent-owner-kem-v1');
    const env = await B.seal('pay 0.05 QOR to qor1x for rent', [{ role: 'agent', publicKey: agent.publicKey }, { role: 'owner', publicKey: owner.publicKey }], aad, { replyKey: B.b64(owner.publicKey) });
    expect(env).not.toContain('rent');
    expect(await A.open(env, 'agent', agent.secretKey, aad)).toBe('pay 0.05 QOR to qor1x for rent');
    expect(await B.open(env, 'owner', owner.secretKey, aad)).toBe('pay 0.05 QOR to qor1x for rent');
    const reply = await A.seal('Paid 0.05 QOR', [{ role: 'owner', publicKey: A.unb64(JSON.parse(env).replyKey) }], aad);
    expect(await B.open(reply, 'owner', owner.secretKey, aad)).toBe('Paid 0.05 QOR');
  });

  it('refuses a wrong key, a moved envelope and an edited envelope', async () => {
    const agent = await B.deriveKemKeypair(new Uint8Array(32).fill(4), 'regent-agent-kem-v1');
    const thief = await B.deriveKemKeypair(new Uint8Array(32).fill(5), 'regent-agent-kem-v1');
    const env = await B.seal('status', [{ role: 'agent', publicKey: agent.publicKey }], aad);
    await expect(B.open(env, 'agent', thief.secretKey, aad)).rejects.toThrow(/did not open/);
    const moved = B.sealAad({ thread: 'regent/client/qor1owner', seq: 8, from: 'qor1owner', to: 'qor1agent' });
    await expect(A.open(env, 'agent', agent.secretKey, moved)).rejects.toThrow(/did not open/);
    const body = await B.sealedBody(env);
    expect(B.sealedHashOf(body)).toMatch(/^[0-9a-f]{64}$/);
    expect(await A.checkSealedRow({ body, sealed: env })).toBeNull();
    expect(await A.checkSealedRow({ body, sealed: env.replace('"ct":"', '"ct":"A') })).toBe('SealedHashMismatch');
    expect(await B.checkSealedRow({ body: 'status', sealed: env })).toBe('SealedWithoutSealedBody');
    expect(await B.checkSealedRow({ body })).toBe('SealedEnvelopeMissing');
  });

  it('both sides compute the same command commitment, keyed by the envelope', async () => {
    const agent = await A.deriveKemKeypair(new Uint8Array(32).fill(6), 'regent-agent-kem-v1');
    const owner = await B.deriveKemKeypair(new Uint8Array(32).fill(7), 'regent-owner-kem-v1');
    const env = await B.seal('pay 0.05 QOR to qor1x', [{ role: 'agent', publicKey: agent.publicKey }, { role: 'owner', publicKey: owner.publicKey }], aad);
    const a = await A.openWithKey(env, 'agent', agent.secretKey, aad);
    const b = await B.openWithKey(env, 'owner', owner.secretKey, aad);
    const ca = await A.commandCommitment(a.contentKey, a.plaintext);
    expect(ca).toMatch(/^[0-9a-f]{64}$/);
    expect(await B.commandCommitment(b.contentKey, b.plaintext)).toBe(ca);
    expect(await B.commandCommitment(b.contentKey, 'pay 5 QOR to qor1x')).not.toBe(ca);
  });
});
