import { describe, it, expect } from 'vitest';
import { receiptUrl } from './modelReceipts';

const r = { completionId: 'chatcmpl-1', model: 'z-ai/glm-5.3-flash', verified: true, signatureKind: 'provider_tee', signingAlgo: 'ed25519', signingAddress: '5a02', signedText: 'z-ai/glm-5.3-flash:aa:bb', signature: '738f', verifiedAt: '2026-12-02T03:30:38.523Z' };
describe('receiptUrl', () => {
  it('links the Verification Center with the receipt in the fragment, as the agent does', () => {
    const u = receiptUrl(r)!;
    expect(u.startsWith('https://cloud.near.ai/verify?model=z-ai%2Fglm-5.3-flash#receipt=')).toBe(true);
    const frag = u.split('#receipt=')[1];
    const json = JSON.parse(atob(frag.replace(/-/g, '+').replace(/_/g, '/')));
    expect(json).toMatchObject({ completionId: 'chatcmpl-1', signingAlgo: 'ed25519', signedText: 'z-ai/glm-5.3-flash:aa:bb' });
  });
  it('gives no link for an unverified answer', () => expect(receiptUrl({ ...r, verified: false })).toBeNull());
});
