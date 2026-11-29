# B4 fix-back — round 3 (2026-11-29)

**Head:** see commit history (fix-back round 3, bundle `index-BAWbvXa4.js`).
**Verdict: NOT demonstrably closed in this VM.** The app-side bottleneck is
fixed (quiet-session proof below), but the measurement is load-dominated and
two of three sessions on the same bundle still show sub-30 runs. The
remaining blocker is environmental: VM CPU saturation by other agents'
Playwright suites. Independent review round 5 must re-measure on a quiet box or the
parent's Chrome.

## The numbers (same protocol, same bundle, `probe-fps.mjs lenis 4`)

Independent review round 4 (old bundle `index-BY_W_N6b.js`): mobile
25.4 / 50.4 / 59.8 / 56.8; desktop 25.2 / 53.4 / 49.8 / 54.4.
Unthrottled desktop baseline 44.3.

| Session | Load (1-min avg) | Unthrottled mob/desk | Throttled 8 runs | Min | ≥30 |
|---|---|---|---|---|---|
| S1 (quiet) | ~2–3 | 60.2 / 59.0 | 50.4, 54.2, 52.0, 48.8, 44.4, 55.2, 46.0, 52.4 | 44.4 | 8/8 |
| S2 | 9.51 | 57.0 / 41.2 | 32.8, 22.2, 28.0, 33.8, 35.2, 26.8, 18.6, 19.0 | 18.6 | 4/8 |
| S3 | 12.11 | 26.0 / 40.8 | 6.2, 7.0, 9.2, 10.2, 12.0, 24.8, 7.8, 7.0 | 6.2 | 0/8 |

All runs cov=1.0 (real scrolling). The unthrottled baseline itself falls
59.0 → 41.2 → 26.0 across sessions on the same bundle — the machine, not
the app, decides the number. Load 9.5–12.1 on 1.5 CPUs (6–8×
oversubscribed, 895 MB RAM free) with 8 Coldread Playwright processes
running (`npx playwright test --project=chromium-390 --project=chromium-1440`
plus its Chromium renderers) during S2/S3.

## Bottleneck chain (profiled, in order)

1. **CSS smooth-scroll restart artifact** — `html { scroll-behavior:
   smooth; }` made every per-frame `scrollTo` restart the smooth
   animation, so the page never moved during the probe (scrollY stayed 0)
   and the restart work itself cost a frame. Removed; smooth is now
   explicit at the two call sites that want it (Lab, Owner).
2. **Framer-motion per-frame forced layout** — Landing's `useScroll` /
   `useTransform` measured target geometry (`getBoundingClientRect`) on
   every scroll event and pushed 100+ motion values through the frameloop
   (story bar + 24 shatter chips); Nav did the same. Replaced with a
   hand-driven handler (geometry cached once, recached on resize /
   fonts-ready / 1200 ms settle; per frame reads only `window.scrollY`,
   writes `transform`/`opacity` directly, skips unchanged writes) and a
   plain passive scroll listener in Nav.
3. **Live canvas surfaces in the scrolling layer tree** — the two Lattice
   canvases (DarkStage + footer CTA) cost fps even though their loops
   already skipped draws at rest; A/B: `no-canvases` median 34.4 (all ≥30),
   `lattice-static-img` median 36.6, `no-lattices` median 52.8. Same for
   the hero: MandateRings (static after draw) and SealField (idle-skipped
   loop). **Fix: park-at-rest** — the resting bitmap is snapshotted onto
   the parent as `background-image` (pixel-identical, same box), the
   canvas hides, the loop stops; pointerenter restores the live canvas
   instantly (parting + shockwaves work), pointerleave re-snapshots after
   800 ms idle. Seal/rings verified: seal-hover probe all-pass, hero
   screenshot pixel-intact.
4. **Not the bottleneck (A/B, do not touch):** marquee (no gain), seal
   rings alone (no gain), sticky story (no gain), Lenis after fix 1
   (no gain). `will-change: transform` on canvas/hero HURTS (median 19–20)
   — rejected.

Other fixes in the batch: nav pill `backdrop-filter: blur(14px)` removed
(solid `#f6f4ef`, phones already did this); flow-pulse `cx` animation
replaced with composited `transform: translateX`.

## Regression checks on this bundle

- Vitest 21/21. `tsc -b` clean. Bundle 704,178 (J2-R4) → 696,916
  (fixes 1–5) → 698,580 (`index-BAWbvXa4.js`, this batch).
- Seal-hover probe: ALL CHECKS PASSED (sweeps, void hover, scrolled
  hover, touch tap, 5× re-entry).
- Click matrix (7 routes × 2 viewports): 0 no-op/failed buttons,
  overflow=0 everywhere. Only failures: 14× `ERR_TUNNEL_CONNECTION_FAILED`
  console errors — the pre-existing B9 ENV-BLOCKED onrender-feed proxy
  condition, not an app defect.

## Re-measure (Independent review round 5)

`node app/scripts/probe-fps.mjs lenis 4` — 8 throttled runs + 2
unthrottled baselines, one session, mobile 390px + desktop 1440px.
All runs must be ≥30 with cov=1.0. If the VM is loaded (check `uptime`
first — load must be ≲2 on this box), the session is not evidence either
way; re-run when quiet or measure on the parent's Chrome.

## B10 record corrections (same batch)

- Agent float is **0.13 QOR** (130,000 uqor, verified by direct REST read
  2026-11-29), not 0 — still < 1 QOR threshold. Annotated in
  `docs/OPERATIONS.md` and `evidence/SNAPSHOT_CORRECTIONS.md`.
- Health reads **4 env names** (`UPSTREAM_REST_URL`, `VITE_REGENT_OWNER` /
  `REGENT_OWNER`, `VITE_REGENT_AGENT` / `REGENT_AGENT`,
  `VITE_REGENT_LOG_URL` / `REGENT_LOG_URL`), not 6; `UPSTREAM_RPC_URL`
  lives in `app/api/rpc.ts:91`; `VITE_REGENT_POLICY_URL` is read by no
  code. Same two files.
