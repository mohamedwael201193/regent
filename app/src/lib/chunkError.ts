/** A code chunk that no longer exists (the site was redeployed while this tab was open). Never a verdict about a signature. */
export function isChunkLoadError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(m);
}

/** A failed read of the chain or the agent: says nothing about validity either. */
export function isNetworkError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /Failed to fetch|NetworkError|Load failed|timed? ?out|AbortError|REST \d{3}|HTTP \d{3}|fetch failed/i.test(m);
}

export const RELOAD_TO_VERIFY = 'This site was updated since the tab opened, so the verifier could not load. Reload the page to verify. Nothing was judged.';

/** Reload once when a chunk from an older deploy is gone; a guard stops a reload loop. */
export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', (ev) => {
    const last = Number(sessionStorage.getItem('rg-chunk-reload') ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem('rg-chunk-reload', String(Date.now()));
    ev.preventDefault();
    window.location.reload();
  });
}
