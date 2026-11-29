/** The running agent: the address that signs the live decision log and receives owner grants. */
export const LIVE_AGENT = 'qor1t4sruezfzpwt569tc6xwk8yc6es6ly4qel6gc9';
/** The recorded owner that granted it on chain (29 Nov 2026). */
export const RECORDED_OWNER = 'qor1wfn3fmdjpnkp4z9lp0u6gc7d0gsg328sqyvnj4';

/** The agent whose key signs the feed being shown: the live agent for the live log, the throwaway fixture agent for the labelled fixture. */
export function feedAgent(source: 'live' | 'fixture', fixtureAgent: string): string {
  return source === 'live' ? LIVE_AGENT : fixtureAgent;
}
