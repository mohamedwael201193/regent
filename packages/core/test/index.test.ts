import { describe, it, expect } from 'vitest';
import * as core from '../src/index.js';

describe('public surface (index)', () => {
  it('exports the whole chain layer', () => {
    for (const name of [
      'parseQor', 'formatQor', 'minFee', 'UQOR_PER_QOR',
      'buildActionMemo', 'buildPolicyMemo', 'parseMemo',
      'parsePolicy', 'policyHash', 'canonicalJSON',
      'T', 'ALLOWED_INNER', 'isDenied', 'sendAuth', 'stakeAuth', 'genericAuth',
      'grantMsg', 'revokeMsg', 'execMsg', 'innerSend', 'innerDelegate', 'innerClaim', 'innerVote',
      'compilePolicy', 'buildGrantTx', 'buildRevokeAll', 'describeGrant', 'diffPlan',
      'Chain', 'CHAIN_ID', 'isValidQorAddress', 'isValidValidatorAddress',
      'createKeystore', 'openKeystoreMnemonic', 'newMnemonic',
      'sendTx', 'DecisionSchema', 'validateDecision',
      'appendDecision', 'appendOutcome', 'verifyLogChain', 'logHead',
      'decodeProposalMessages', 'riskFlagsFor', 'classifyProposal',
      'assessRestake', 'rulesVote', 'rulesPay',
      'markUntrusted', 'sanitizeUntrustedText', 'scanInjection',
    ]) {
      expect(core[name as keyof typeof core], `missing export ${name}`).toBeDefined();
    }
    expect(core.CHAIN_ID).toBe('qorechain-diana');
  });
});
