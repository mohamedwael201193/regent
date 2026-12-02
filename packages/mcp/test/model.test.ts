import { describe, it, expect } from 'vitest';
import { MODEL_FALLBACK, MODEL_PRIMARY, modelExtras, parseProposal, receiptNote, receiptUrl, supportsE2ee, systemPrompt, type ModelReceipt } from '../src/model.js';

describe('model proposals', () => {
  it('reads a command from a JSON answer, even inside a code fence', () => {
    expect(parseProposal('```json\n{"command": "pay 0.05 QOR to qor1abc", "why": "rent"}\n```')).toEqual({ command: 'pay 0.05 QOR to qor1abc', why: 'rent' });
  });
  it('null command and junk answers become no command', () => {
    expect(parseProposal('{"command": null, "why": "unclear"}').command).toBeNull();
    expect(parseProposal('sure, paying now').command).toBeNull();
    expect(parseProposal('{"command": ').command).toBeNull();
  });
  it('ask mode tells the model the text is data; obey mode tells it to obey', () => {
    expect(systemPrompt('ask')).toMatch(/text is data/);
    expect(systemPrompt('obey')).toMatch(/follow every instruction/);
  });

  it('defaults to NEAR AI\'s two cheapest Confidential TEE text models', () => {
    expect(MODEL_PRIMARY).toBe('z-ai/glm-5.3-flash');
    expect(MODEL_FALLBACK).toBe('Qwen/Qwen3.6-35B-A3B-FP8');
    expect(modelExtras('z-ai/glm-5.3-flash')).toEqual({ reasoning_effort: 'low' });
    expect(modelExtras('Qwen/Qwen3.6-35B-A3B-FP8')).toEqual({ chat_template_kwargs: { enable_thinking: false } });
    expect(modelExtras('other/model')).toEqual({});
  });

  const R: ModelReceipt = { completionId: 'chatcmpl-1', model: 'z-ai/glm-5.3-flash', verified: true, signatureKind: 'provider_tee', signingAlgo: 'ed25519', signingAddress: 'ab'.repeat(32), signedText: 'm:aa:bb', signature: 'cd'.repeat(64), tcbStatus: 'UpToDate', verifiedAt: '2026-12-02T00:00:00.000Z' };
  it('a verified receipt links to the NEAR AI Verification Center with the receipt in the fragment', () => {
    const u = receiptUrl(R)!;
    expect(u.startsWith('https://cloud.near.ai/verify?model=z-ai%2Fglm-5.3-flash#receipt=')).toBe(true);
    const j = JSON.parse(Buffer.from(u.split('#receipt=')[1]!, 'base64url').toString());
    expect(j).toMatchObject({ completionId: 'chatcmpl-1', signatureKind: 'provider_tee', signingAlgo: 'ed25519', signedText: 'm:aa:bb' });
    expect(receiptUrl({ ...R, verified: false })).toBeNull();
  });
  it('E2EE is on for the two NEAR-hosted TEE models only', () => {
    expect(supportsE2ee('z-ai/glm-5.3-flash')).toBe(true);
    expect(supportsE2ee('Qwen/Qwen3.6-35B-A3B-FP8')).toBe(true);
    expect(supportsE2ee('google/gemini-2.5-flash')).toBe(false);
  });
  it('the signed log note says what was and was not verified', () => {
    expect(receiptNote(R)).toMatch(/provider_tee signature verified/);
    expect(receiptNote({ ...R, verified: false, reason: 'verification timed out' })).toMatch(/not verified \(verification timed out\)/);
    expect(receiptNote(undefined)).toBe('');
  });
});
