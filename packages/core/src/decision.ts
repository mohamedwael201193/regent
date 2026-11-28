// decision.ts — the Decision record (plan 3.3), zod-validated.
import { z } from 'zod';

export const DecisionKind = z.enum(['vote', 'pay', 'stake', 'restake', 'claim', 'escalate', 'skip', 'flag', 'lab']);
export type DecisionKind = z.infer<typeof DecisionKind>;

export const RiskFlag = z.enum([
  'spends_funds',
  'changes_slashing',
  'changes_unbonding',
  'changes_deposit',
  'changes_inflation',
  'halts_chain',
  'trips_circuit_breaker',
  'contract_store',
  'allowlist_change',
  'unclear',
  'injection',
]);
export type RiskFlag = z.infer<typeof RiskFlag>;

export const DecisionSchema = z.object({
  v: z.literal(1),
  id: z.string().min(1),
  ts: z.string().datetime(),
  seq: z.number().int().nonnegative(),
  agent: z.string().regex(/^qor1[0-9a-z]{38}$/),
  keyId: z.string().regex(/^[0-9a-f]{8}$/),
  kind: DecisionKind,
  subject: z.object({ type: z.enum(['proposal', 'request', 'rewards', 'lab']), ref: z.string().min(1) }),
  inputsHash: z.string().regex(/^[0-9a-f]{64}$/),
  proposed: z
    .object({ tool: z.string().min(1), params: z.record(z.unknown()) })
    .nullable(),
  what: z.string().min(1).max(140),
  why: z.string().min(1).max(110).regex(/^[\x20-\x7E]*$/).refine((s) => !s.includes('|'), 'why must not contain |'),
  reasoning: z.string().min(40).max(2000),
  clauses: z.array(z.string().regex(/^[A-Z]+\d+$/)),
  riskFlags: z.array(RiskFlag),
  injectionDetected: z.boolean(),
  injectionQuote: z.string().max(300).optional(),
  confidence: z.number().min(0).max(1),
  decider: z.object({
    mode: z.enum(['llm', 'rules', 'owner']),
    run: z.enum(['interactive', 'scheduled', 'daemon']),
    client: z.object({ name: z.string(), version: z.string() }).optional(),
    model: z.string().optional(),
  }),
  policyHash: z.string().regex(/^[0-9a-f]{64}$/),
  prev: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Decision = z.infer<typeof DecisionSchema>;

export type DecisionInput = Omit<Decision, 'v'> & { v?: 1 };

/** Validate a decision's clauses against the current policy's clause IDs. */
export function validateClauses(d: DecisionInput, knownClauses: Set<string> | Record<string, string>): string[] {
  const known = knownClauses instanceof Set ? knownClauses : new Set(Object.keys(knownClauses));
  return (d.clauses ?? []).filter((c) => !known.has(c));
}

export function validateDecision(d: unknown): { ok: boolean; errors: string[]; decision?: Decision } {
  const parsed = DecisionSchema.safeParse(d);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  return { ok: true, errors: [], decision: parsed.data };
}
