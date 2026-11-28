// rewards.ts — restake maths. Mint inflation is 0 on Diana (MEASURED);
// rewards are fee-driven and small. No yield claim is ever made.
import { formatQor } from './units.js';

export interface RestakeAssessment {
  pendingUqor: bigint;
  feeUqor: bigint;
  minRewardUqor: bigint;
  feeRatio: number;
  /** Restake only when pending >= fee * feeRatio AND pending >= minReward. */
  shouldRestake: boolean;
  reason: string;
  /** Amount to delegate: floor(0.98 * pending), read just before broadcast. */
  delegateUqor: bigint;
}

export function assessRestake(pendingUqor: bigint, feeUqor: bigint, minRewardUqor: bigint, feeRatio: number): RestakeAssessment {
  const delegateUqor = (pendingUqor * 98n) / 100n;
  if (pendingUqor < minRewardUqor) {
    return {
      pendingUqor, feeUqor, minRewardUqor, feeRatio, shouldRestake: false, delegateUqor,
      reason: `pending ${formatQor(pendingUqor)} QOR < min_reward ${formatQor(minRewardUqor)} QOR`,
    };
  }
  if (pendingUqor < feeUqor * BigInt(feeRatio)) {
    return {
      pendingUqor, feeUqor, minRewardUqor, feeRatio, shouldRestake: false, delegateUqor,
      reason: `pending ${formatQor(pendingUqor)} QOR < fee ${formatQor(feeUqor)} QOR x ${feeRatio}`,
    };
  }
  return {
    pendingUqor, feeUqor, minRewardUqor, feeRatio, shouldRestake: true, delegateUqor,
    reason: `pending ${formatQor(pendingUqor)} QOR covers fee ${formatQor(feeUqor)} QOR x ${feeRatio} and min_reward`,
  };
}
