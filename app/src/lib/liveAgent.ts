/** The running agent: the address that signs the live decision log and receives owner grants. */
export const LIVE_AGENT = 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2';
/** The recorded owner that granted it on chain (29 Nov 2026). */
export const RECORDED_OWNER = 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec';

/** The agent whose key signs the feed being shown: the live agent for the live log, the throwaway fixture agent for the labelled fixture. */
export function feedAgent(source: 'live' | 'fixture', fixtureAgent: string): string {
  return source === 'live' ? LIVE_AGENT : fixtureAgent;
}
