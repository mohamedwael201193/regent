/** Reads the chain's /qorechain/pqc/v1/account/<addr> answer: {found, account:{public_key, algorithm_name, possession_proven}}. There is no "registered" field; a key is registered when found is true and a public key is present. */
export function readPqAccount(j: unknown): { registered: boolean; algorithm: string; possession: boolean } {
  const r = j as { found?: boolean; account?: { public_key?: string; algorithm_name?: string; possession_proven?: boolean } } | null;
  const a = r?.account;
  return {
    registered: !!r?.found && typeof a?.public_key === 'string' && a.public_key.length > 0,
    algorithm: a?.algorithm_name ?? 'ML-DSA',
    possession: !!a?.possession_proven,
  };
}
