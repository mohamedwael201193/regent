// Amounts — thin re-export of @regent/core units (single source of truth),
// plus the MCP-side gas constants (core owns GRANT_GAS; exec/restake gas
// lives here because it is the MCP execution layer's concern).
export { UQOR_PER_QOR, floorDecimal, formatQor, minFee, parseQor } from '@regent/core';

/** Gas budgets for agent exec txs (plan 6.2). Fees are ceil(gas * 0.1 uqor). */
export const GAS = {
  /** one inner action (vote / pay / delegate) */
  exec: 400_000n,
  /** claim + delegate in one exec */
  restake: 600_000n,
  /** 4x MsgGrant */
  grantTx: 900_000n,
  /** 1 uqor self-send anchor */
  anchor: 300_000n,
} as const;
