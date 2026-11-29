# JUDGE 2 — Design + Frontend QA (Regent)

Role: design + frontend QA judge. I test, file findings, and sign off only when
zero BLOCKING/MAJOR findings remain open. I do not build.
Authorities: `REGENT_BUILD_PLAN-5f863ac3.md` Phase 4 (+ routes, Owner console,
Agent feed, `/judges`, `/lab`, tokens ink `#0B0F14`, paper `#F6F4EF`, regent
`#5B3DF5`, ok `#1F9D6B`, refused `#D6453D`, warn `#C98A12`), `SKILL.md`
(identity-driven design, hard bans, §10 QA checklist + AI-look smell test),
`patterns.md` (component library + capture scripts §6). Reference design:
live https://pocket-drop.vercel.app/ — same ease of presentation, DIFFERENT
Regent identity. Plan accent is flat only (<10% area); NEVER gradient/glow/wash.

## Verdict: NOT SIGN-OFF (Round 1)

## Round 1 — 2026-11-29 ~01:30 EET

### What exists (verified on disk, repo `~/workspace/regent`, commit `eff0ce7`)

- Tracked files: `LICENSE`, `README.md` (5 lines) only. `git log`: 1 commit.
  Identity check clean: single author/committer line
  `DEVMO <72895329+mohamedwael201193@users.noreply.github.com>`.
- On-disk scaffolding only: empty directories `app/public/`, `app/src/`,
  `app/tests/`, `design/` — **zero files inside any of them** (verified with
  `find`, 2026-11-29 ~01:31 EET). Git does not track empty dirs; tree is clean.
- No `app/package.json`, no `app/vercel.json`, no `app/api/`, no routes, no
  components, no `evidence/`, no `scripts/` (no `reverify.mjs`), no test
  reports, no Vercel URL anywhere in the repo.

### What was tested

Nothing runnable exists, so no Playwright run was started (no URL, no local
app to serve). RAM at round start: ~2,133 MB available (`free -m`), above the
800 MB heavy-step floor — the blocker is absence of code, not RAM.
No heavy step was run; no browser run was attempted against a deployment
because there is no deployment to test.

### Findings

| ID | Sev | Location | Finding | Closes when |
|----|-----|----------|---------|-------------|
| J2-R1-B1 | BLOCKING | `app/` (empty), Phase 4 | Phase 4 not started: no frontend code at all. No routes `/`, `/owner`, `/agent`, `/policy`, `/judges`, `/lab`; no Owner console, Agent feed, Policy, Judges, Lab pages; no design tokens applied. | `app/` scaffolded per Phase 4 (Vite + React 18 + TS + Tailwind 3, tokens in theme), all six routes render. |
| J2-R1-B2 | BLOCKING | (no deployment) | No live deployment: no Vercel preview/prod URL in repo, no `app/vercel.json`, `/api/health` does not exist. Click-test (check 1), perf (check 6), CSP headers — all untestable. | Preview deployed; `/api/health` live and truthful; base URL recorded here. |
| J2-R1-B3 | BLOCKING | `evidence/` (missing) | No evidence: no `claims.json`, no signed log, no test reports. Check 9 (test counts from vitest JSON + coverage, `reverify.mjs` exit 0, ≥5 claim rows hand-checked) unverifiable. | `evidence/` + `scripts/reverify.mjs` land; `reverify.mjs` exits 0. |
| J2-R1-B4 | MAJOR | `scripts/` (missing) | No `count-tests.mjs` / `readme-numbers.mjs` — any number Builder 3 later quotes cannot be cross-checked against reports yet. | Scripts land and README numbers are script-injected. |
| J2-R1-N1 | NOTE | PR12 | Real-phone run (PR12) outstanding — expected at this stage. Will be tested via Playwright + stated laptop fallback; must NOT be claimed until run. | Phone run recorded with hashes, or laptop-fallback explicitly stated. |

### Checks status (all 9)

1. 100% Playwright click-test (Chromium + WebKit, 390/1280px) — NOT RUN, nothing to test.
2. Copy check (spelling, numbers, hashes, LIVE/RECORDED/ILLUSTRATION, hype words) — NOT RUN, no copy exists.
3. Mobile 390px (overflow, ≥44px targets, tab bar, safe-area) — NOT RUN.
4. Reduced-motion — NOT RUN.
5. 4x CPU-throttled mobile scroll FPS — NOT RUN.
6. Performance (CLS < 0.1, LCP, self-hosted assets, CSP) — NOT RUN.
7. Security spot-checks (no `dangerouslySetInnerHTML` on untrusted data, XSS/bidi, no key material in request bodies/localStorage) — NOT RUN (grep over zero source files is vacuous).
8. Design smell test (SKILL.md §10) — NOT RUN, no design to smell.
9. Contract/test evidence verification — NOT RUN, no reports or claims.

### Next round trigger

Re-test when Builder 3 lands: `app/` with routes + a deployed preview URL
(and `/api/health`). Round 2 will run the full click-test, copy audit, mobile,
reduced-motion, throttle, perf, security greps, smell test, and evidence
verification against the live deployment, and file findings per route/file+line.

---

## Verdict: NOT SIGN-OFF (Round 2)

## Round 2 — 2026-11-29 (tested commit `952837e`, local preview)

Full matrix: `docs/CLICK_MATRIX.md`. 52 screenshots in
`design/captures/round2/`. Playwright Chromium, desktop 1440px + mobile 390px,
against `vite preview` on `http://127.0.0.1:4173` (dist built from `952837e`:
`npm run build` exit 0). Existing suite: `npx playwright test
--project=chromium` **11/11 passed**.

### Counts

- Elements: 120 rows — run 1: 107 PASS / 11 FAIL / 2 ENV. After re-probes:
  **116 PASS / 2 FAIL / 2 ENV** (9 run-1 FAILs were script/load artifacts,
  re-tested to PASS; the 2 standing FAILs are one gap on both viewports).
- Quality gates: 76 rows — run 1: 58 PASS / 3 FAIL / 15 CHECK. After
  re-probes: **72 PASS / 3 FAIL / 1 CHECK** (focus resolved PASS; throttle
  CHECK stands).
- Routes tested: 7 (`/`, `/app`, `/owner`, `/agent`, `/policy`, `/judges`,
  `/lab`) × 2 viewports, every interactive element clicked/typed/submitted.
- Zero console errors, zero page errors, zero failed local assets on all
  14 route×viewport renders. No horizontal overflow on any route.
- Evidence verified by read: ProxyPolicy 52 `function test…` (matches the
  52/52 claim); core coverage lines 99.25% / functions 100% / branches 88.88%;
  `snapshot.json` 10 claims / 4 grants; `scripts/reverify.mjs` exists (not run).

### Failing list (exact locations)

| ID | Sev | Location | Finding |
|----|-----|----------|---------|
| J2-R2-B1 | BLOCKING | `/lab`, `app/src/routes/Lab.tsx` | "Broadcast for a real hash" button missing (plan §4); only Simulate buttons exist. |
| J2-R2-B2 | BLOCKING | `/owner`, `/judges` | CLS fails deterministically: `/owner` 0.168 desktop / 0.348 mobile, `/judges` 0.235 desktop (re-measured twice each). |
| J2-R2-B3 | BLOCKING | `/owner` review dialog, `app/src/routes/Owner.tsx` `openGrantReview` | Memo shows zero policy hash `regent-policy:v1:000000000000…` (`'0'.repeat(64)` hardcoded); real hash is `ebe6c42e…`. |
| J2-R2-B4 | MAJOR | `/` landing, `app/src/components/bits.tsx` `Rise` | Hero H1 + 3 section H2s render at 16px/400 (Tailwind preflight + empty `className`); no headline hierarchy. |
| J2-R2-B5 | MAJOR | `/` nav, `app/src/components/Nav.tsx` | Mobile nav critically cramped at 375/390px; hamburger at the extreme edge on `952837e`, measured fully off-screen (x=392, right=430) on the rebuilt dist containing `40b43c8` — re-verify on the new head. |
| J2-R2-B6 | MAJOR | `/agent` | 12 decisions shown; plan acceptance requires ≥ 20. |
| J2-R2-B7 | MAJOR (CHECK) | `/` mobile, 4x throttle | Scroll 5.4 fps (run 1) / 9.4 fps (re-run), far under 30 fps. |
| J2-R2-N1–N7 | NOTE | various | Start-here "0 OF 3 DONE" hardcoded; placeholder pre-filled payee addresses; `/api` features untestable on preview; clean-build verification outstanding (`26cf9a0` landed after testing); agent verify is CPU-bound with no "verifying…" state; blurred mobile header (smell note); menu links use plain `<a>` for `/judges`, `/lab`. |

### What round 2 closes from round 1

- J2-R1-B1 (no frontend): CLOSED — all six routes render (plus `/` and `/app`),
  Owner console, Agent feed, Policy, Judges, Lab exist per Phase 4.
- J2-R1-B3 (no evidence): CLOSED — `evidence/claims.json`, `probes.json`,
  `spend.json`, `snapshot.json`, `scripts/reverify.mjs` exist; counts verified.
- J2-R1-B4 (no count scripts): PARTLY — `scripts/` exists with
  `reverify.mjs`, `build-claims.mjs`, `secret-scan.mjs`; README-number
  injection scripts were not verified in this round.
- J2-R1-B2 (no deployment): STILL OPEN — `https://regent-app.vercel.app`
  returns 404; Vercel wrong-account stop stands; `/api/health` untestable.
- J2-R1-N1 (phone run PR12): STILL OPEN — laptop + emulation only.

### Checks status (round-1's 9, updated)

1. 100% Playwright click-test — RUN (Chromium only; WebKit outstanding).
2. Copy check — RUN, PASS except the deviations in `CLICK_MATRIX.md` (filter
   names, Lab broadcast copy, placeholder payee note, static reverify transcript).
3. Mobile 390px — RUN; overflow PASS everywhere, but the nav hamburger defect
   (B5) and CLS (B2) fail the spirit of the check.
4. Reduced-motion — RUN, PASS (Lenis disabled, zero errors).
5. 4x CPU-throttled mobile scroll — RUN, CHECK (5.4/9.4 fps).
6. Performance — RUN, FAIL on CLS (B2); LCP not measured (no live deploy).
7. Security spot-checks — RUN by grep + flow: no `dangerouslySetInnerHTML`, no
   key material in `localStorage` or request bodies (e2e owner test asserts the
   latter); untrusted text rendered as text (`safeText`).
8. Design smell test — RUN, FAIL on B4 (headings) and B5 (mobile nav); no
   gradients/glass/hype-copy/emoji-icons found.
9. Contract/test evidence — RUN by read (see counts above); Foundry not
   re-run; `reverify.mjs` not executed.

### Live-URL status

No deployment. `https://regent-app.vercel.app` → 404. Vercel re-link is owned
by the coordinator; do not deploy from this tree until the project is
re-linked under the user's own account (OPERATIONS.md).

Update 2026-11-29: the canonical live URL is now
`https://regent-app-five.vercel.app` (200, auto-deploy on push to main).
`regent-app.vercel.app` remains squatted by the wrong-account project and
is NOT the live URL. The J2-R1-B2 finding above is the historical record
of the state at round-1 time and is left as written.

> CORRECTION 2026-11-29 ~09:00 EET (link-agent verification): the
> "auto-deploy on push to main" claim above is FALSE. There are 0 GitHub
> deployments on the repo ever and no Git repo is connected to any Vercel
> project — every deploy so far was manual/CLI. A push to main does NOT
> deploy until the Vercel project is linked to the GitHub repo
> (production branch main); that link decision is the parent's.

### Basis change during the round (must be re-tested in round 3)

While this matrix ran, origin/main moved `952837e` → `5bd3864`
(`26cf9a0` @types/node tsc fix, `40b43c8` mobile nav CTA, `5bd3864` capture
script + stills). The working tree also went dirty with Builder 3's
uncommitted edits (`app/src/lib/lib.test.ts`, `Owner.tsx`, `Policy.tsx`,
`e2e.spec.ts`, new `app/src/lib/policyText.ts`). **This verdict covers
`952837e` only.** Round 3 re-pins to the new head, rebuilds clean, and
re-runs the matrix — especially B5 (header), B2 (CLS), the clean `tsc` build,
WebKit, and the live deployment once it exists.

### Next round trigger

Re-test when: B1–B3 are fixed, B4–B6 have fixes to verify, the tree is pinned
to a clean head (post-`5bd3864`), and — if the Vercel re-link has landed — the
live URL exists so the ENV items (Judges re-check, Agent memo read-back,
Owner PQ status, `/api/health`) can be tested for real.

---

## Verdict: NOT SIGN-OFF (Round 3)

## Round 3 — 2026-11-29 (tested head `93eb6e3`, live bundle `index-DpFUz5zQ.js`)

Full matrix: `docs/CLICK_MATRIX_R3.md`. Live: https://regent-app-five.vercel.app.
Pinned worktree `/tmp/regent-pin5` at `93eb6e3`; local build produces the
identical bundle `index-DpFUz5zQ.js` — live and local are the same head.
Engines: Playwright Chromium (local preview 4181) + WebKit (live), desktop
1440px + mobile 390px. Chromium-live is blocked by the VM egress proxy
(tunnel artifacts adjudicated by WebKit/live).

### What the fix-backs fixed (verified live)
- **C1 judges re-check: 10/10 MATCH** via the Render monitor feed (codes
  0/0/4/5/0/2/0/4/3/0 as claimed, heights 10890439–10890847); `/api/rest`
  also 200 by curl (DF91D0 code 4 height 10890458; 77652E code 0 height
  10890439). **C2 /judges first nav: 3/3 PASS** (1012–2308ms, no loading,
  no blank). **C3 lab: 5/5 simulates + fire produce a visible change.**
- **Mosaic: no flicker, no shear** (continuous 60-step sweep, drawn steady
  992–997; shear series 997→995→992→992). Composition balanced, fully
  visible at 1920×842, legend present.
- **Footer real + CTA filled** (© 2026 DEVMO, status, report-an-issue,
  Open-the-app, Repo real link; 4 permission chips + grant hash +
  re-check link). **FAQ two columns + 5 chevrons. Diagram card connectors
  static and visible. Marquee single forward, honest statuses (FAILED
  50E58554). Hero cinematic** (hero-ridge.webp 128,362 bytes full-bleed).
- **Copy:** 4,627 everywhere; fee 0.06; drill keys honestly NOT published;
  NO_WITH_VETO only as the G4 prohibition; Alice absent from live rendered
  text; all RECORDED, no bare Live; **no contract-gate language — native
  authz (MsgGrant/MsgRevoke) presented as the enforcement** (wallet
  decision 6e4ad34; ProxyPolicy deliberately removed, D2 — NOT a finding).
- **How-it-works steps readable** (op 0.78); **scroll-margin PASS**;
  **all 5 typos absent** (the "your ownqor1…address" typo does not exist
  anywhere); **hero stats [4,627, 5, 0, 4] from 0ms, never 0,0,0,0**;
  "Open /agent" + "Open /policy" real links; **B6 agent feed: 24 decisions
  live** (28 h3s at 7.8s); **pulses PASS live both viewports**;
  **nav-instant: no Suspense fallback, no blank, no reload on any switch**.
- Official vitest `npm test`: **30/30 PASS**.

### What still fails (the NOT SIGN-OFF list)
| ID | Sev | Finding | Closes when |
|----|-----|---------|-------------|
| J2-R3-B1 | BLOCKING | **CSP `font-src 'self'` blocks the inlined data: fonts — console error on every live page** (14 R3M rows + 5 R3P rows). Never addressed in any fix-back. | `font-src 'self' data:` (or stop inlining the fonts); zero console errors on every live page/viewport. |
| J2-R3-B2 | BLOCKING | **Stale seal tooltip on scroll** — hover a cell, scroll 200px without moving the mouse, the tooltip still shows the old byte (#325 · 0xF3). Chromium/local AND WebKit/live. The 5c74922 fix clears the tooltip only on blank-space hover, never on scroll. | An explicit scroll listener clears/updates hover; tooltip never shows a stale byte after scroll. |
| J2-R3-B3 | BLOCKING | **CLS desktop 0.1556 > 0.1** (Chromium/local; unchanged from a08d055; WebKit/live unmeasurable). | CLS < 0.1 on the landing desktop (Chromium/local); the parent's Chrome check decides live CLS. |
| J2-R3-B4 | MAJOR | **B7 throttled mobile scroll 11.8–27 fps < 30** (5 measurements across heads, all <30; load-sensitive on this VM). | ≥30 fps at 4x CPU throttle on mobile, clean isolated measurement. |
| J2-R3-B5 | MAJOR | **Proof hashes listed 6× (grant) / 4× (refusal) on the landing** — the parent's "listed once" bar is not met; the 8db7cea CTA added a sixth grant-hash occurrence. | Each proof hash appears once on the landing (or the bar is explicitly revised). |
| J2-R3-B6 | MAJOR | **Mobile /owner transient overflow at ~3s** (scrollWidth 503 vs 390, reproduced 2× in sequential-nav conditions, gone by 5s — entrance-animation overshoot). | No horizontal overflow on /owner at 390px at any time after load. |
| J2-R3-B7 | MAJOR | **Agent feed slow to populate (~8s)** with a misleading zero-state flash ("These 0 decisions are a signed fixture" + "Loading the signed log…"); the Agent route also shows "Loading the signed log…" on navigation (no-loading rule, letter). | Feed populates in <3s (or the zero state never claims "0 decisions"); no loading text on route navigation. |
| J2-R3-B8 | MAJOR | **Nav anchor clicks slow on live WebKit** (How it works 3.99s, For judges 3.58s — click-actionability latency while the header spring settles under load; no spinner/blank/reload, but over the 3s gate). | Every nav switch interactive in <3s on live. |
| J2-R3-B9 | MAJOR | **Builders' e2e suite red on the head** (5/12; 1 real: lab broadcast strict-mode violation — the drill-keys phrase resolves to 2 elements; spec needs `.first()`). | `app/test:e2e` green on the pinned head (excluding VM tunnel artifacts). |
| J2-R3-B10 | MAJOR | **Live /api/health 503** (owner/agent/log env not configured) — backend config, not frontend code. | Env configured; `/api/health` returns ok:true live. |
| J2-R3-B11 | MAJOR | **Fixture-13 still pays Alice 0.4 QOR** while the site claims outsidePayees: 0 and a Rent-only allow-list (latent contradiction; visible when the fixture loads). | Fixture pays only listed payees, or the allow-list claim is corrected. |
| J2-R3-N1 | NOTE | Hero legend slightly harder to read against the ridge stipple (wraps awkwardly); hero CTAs half-cut below the fold at 1440×900; the fixed pill covers content mid-scroll (expected, but the FAQ question is visibly half-covered in the footer capture). | Legend contrast restored; CTAs fully visible at 900px height. |
| J2-R3-N2 | NOTE | The grant tx cited (`77652E…`) carries ONE MsgGrant (0.1 QOR, expired 2026-11-29T04:53:34Z) while the site says "four powers in one hybrid-signed tx" and "up to 5 QOR" — the intended flow, not what the recorded tx contains. The re-check verifies the tx matches its claim, and it does. | Copy names the cited tx's actual contents, or cites the four-grant tx when it exists. |
| J2-R3-N3 | NOTE | Story 300vh→200vh tail alignment was verified by commit message only, not independently re-measured (the sticky section renders as a void in a full-page capture by design). | Re-measure the step-4-end alignment in round 4. |

### Checks status (the 9 from round 1/2)
1. 100% Playwright click-test — RUN (R3M 75/31/2 local, 88/17/2 live; R3P 54/8/10 live; R3G4/R3H2/R3X/R3Z re-probes). Not 100% green — see the failing list.
2. Copy check — RUN (all copy rows PASS live except the latent fixture-Alice and hash-duplication items).
3. Mobile 390px — RUN (no persistent overflow; /owner transient overflow at 3s; no breakage otherwise).
4. Reduced-motion — RUN (respected; the zero-errors row is a tunnel artifact locally and the CSP font error live).
5. 4x CPU-throttled mobile scroll — RUN (11.8–27 fps, FAIL).
6. Performance (CLS < 0.1, CSP) — RUN (CLS 0.1556 FAIL; CSP font error FAIL).
7. Security spot-checks — RUN (no `dangerouslySetInnerHTML`; vault in IndexedDB, key in memory 15 min; no key material in localStorage/request bodies).
8. Design smell test — RUN (6 hard bans PASS per page/viewport; anti-clone PASS — zero Pocket Drop colours/animations/concepts).
9. Contract/test evidence verification — RUN (vitest 30/30; snapshot 10 claims/4 grants verified; re-check 10/10 live; e2e 5/12 with 1 real failure).

### Wallet decision (parent-approved, 2026-11-29 ~07:11 EET)
ProxyPolicy was deliberately removed (D2); native authz IS the enforcement.
There is no contract gate to restore and it is NOT flagged as a finding.
The wallet flow (QoreX connect → policy sentences → exact grants → MsgGrant
batch → feed → Stop → MsgRevoke) is gated on the parent's mandatory live
probe (signArbitrary from the real QoreX extension on testnet, signature
verified by the deployed contract, tx hash recorded) — pending, not a defect.
Copy check on live: no contract-gate-as-enforcement language; the footer
Scope column says "Regent has no contract by design"; the judges page says
"There is no contract, no vault, no relayer in the trust path." PASS.

### Next round trigger
Re-test when J2-R3-B1–B3 are fixed and B4–B11 have fixes to verify, re-pinned
to the new post-fix head, with the live bundle re-confirmed before testing.
Round 4 also re-measures the story tail alignment (J2-R3-N3) and the live
CLS from the parent's Chrome (J2-R3-B3).

---

## Verdict: NOT SIGN-OFF (Round 4)

## Round 4 — 2026-11-29 (tested head `35b48a3`, live bundle `index-BY_W_N6b.js`)

Full matrix: `docs/CLICK_MATRIX_R4.md`. Live: https://regent-app-five.vercel.app.
Gate passed first: live `/` 200, bundle sha256
`0047c70139c68e728bf8b0d9ae0b4ad86dc296919d5f8a6b69b904f3d4d0e4c4` —
**byte-identical** to the local build from `35b48a3`; live fixture and
snapshot byte-identical to the repo files. Engines: Playwright Chromium
against local `vite preview` (dist from `35b48a3`), desktop 1440px + mobile
390px. **Live browser ENV-BLOCKED in this round**: Chromium cannot reach
ANY external HTTPS host from this VM (`ERR_TUNNEL_CONNECTION_FAILED` for
`example.com` too, while `curl` returns 200); WebKit cannot launch
(`libgstreamer-1.0.so.0` missing; apt hung, `.deb` downloads timed out).
Live surfaces were verified by curl (headers, bundle hash, fixture/snapshot
bytes, feed, chain REST) and by the byte-identical local build. Live CLS,
live anchor latency, live console sweep, B6 overflow and the judges
button-click remain the parent's Chrome call.

### What the fix-backs fixed (verified independently)
- **B1 CSP: PASS** — live header `font-src 'self' data:`; zero non-tunnel
  console errors on all 7 routes × 2 viewports on the identical bundle.
- **B2 Seal tooltip: PASS** — hover `byte #63 · 0x53`; 200 px scroll clears
  to null; 60-step sweep alpha-pixels 47,628–47,772 (grid never vanishes);
  scrolled hover `byte #126 · 0xE9`; touch tap `byte #105 · 0xBA`.
- **B3 CLS: PASS (local)** — 0.0000 on all 7 routes × 2 viewports, 2 runs,
  lenis ON (round-3 baseline was desktop 0.1556).
- **B5 Hash duplication: PASS** — 10 hashes, marquee 2× each (allowed),
  outside-marquee ≤1 (4 ×1 DarkStage, 6 ×0).
- **B7 Agent feed: PASS** — first paint 377 ms, 24 cards at 377 ms, zero
  flashes, nav 293 ms, no loading text.
- **B8 Anchors: PASS (local)** — /#story 182 ms, /#proof 159 ms,
  /judges 429 ms, no Loading.
- **B10 /api/health 503: TRUTHFUL, not a fail** — live 503 (REST ok,
  owner/agent/log "not configured"); chain: owner grants 0 (expired 29 Nov,
  pruned); agent float 0.13 QOR. Env missing because the vars were set on
  the wrong-account project, not on `-five`.
- **B11 Fixture-13: PASS** — live fixture: 4 pays, all Rent
  (0.5/0.2/0.4/0.5), 0 Alice, 0 Hosting, agent `qor1qkuvghnu…`.
- **N1: PASS** — legend solid paper pill; hero CTAs top 629 / bottom 677
  @1440×900. **N2: PASS** — grant copy names the real tx (one MsgGrant,
  0.1 QOR, fee 0.06, expired 2026-11-29T04:53:34Z, verified on chain);
  "four powers / 5 QOR" strictly mandate-as-written. **N3: PASS** — step 4
  active at story end, Shatter gap 0 px, slots [96,96,96,96].
- **Standing items hold**: judges re-check data path 10/10 (live feed
  `onChainCode` vs claimed codes; `Judges.tsx` changed one copy line only
  since round 3); lab 5/5 + Fire change; mosaic no flicker; footer real;
  FAQ 5 chevrons toggle; marquee single, FAILED 50E58554 honest; hero
  cinematic (hero-ridge.webp 128,362 bytes); copy clean (4,627; fee 0.06
  on /lab; drill keys NOT published; Alice 0); hero stats [4,627, 5, 0, 1];
  no contract-gate language anywhere (wallet decision holds).
- **Vitest: 21/21 PASS** (13 lib + 8 api). Correction: round 3's "30/30"
  was a miscount — the suite was 21 even at `93eb6e3`. The fix-back
  agent's 21 is correct.

### What still fails (the NOT SIGN-OFF list)
| ID | Sev | Finding | Closes when |
|----|-----|---------|-------------|
| J2-R4-B4 | BLOCKING | **Throttled scroll fps: two sub-30 runs at 4× CPU** — mobile 25.4, desktop 25.2 (of 8 runs: mobile 25.4/50.4/59.8/56.8, desktop 25.2/53.4/49.8/54.4). The brief's rule is explicit: <30 FAILS regardless of the VM-contention caveat. Unthrottled desktop baseline 44.3 fps while scrolling. | ≥30 fps in a clean run with no sub-30 run in the same session (or the parent revises the <30 rule). |

### Guarded / env-blocked (not blocking, parent's Chrome to close)
- **B6 /owner overflow: GUARDED, not verified** — not reproduced locally
  (max 0 px over 15 s fresh-load + 15 s SPA-nav @390 px); guard
  (`overflow-x: clip`) in place. Parent's Chrome is the final call.
- **B9 e2e: ENV-BLOCKED, 6/12 on this VM** — all 6 failures are the
  console-error tests tripping on the onrender feed tunnel failure (VM
  proxy; feed alive, curl 200). Builder's 12/12 not reproduced here; not
  an app defect. Note: the suite's zero-console-error assertion fails 6
  tests on any external-feed blip — consider filtering the feed URL.
- **B1/B8 live halves, live CLS, judges button-click**: parent's Chrome
  (no live browser on this VM; data paths verified by curl instead).
- **B10 corrections (builder's record, not the product):** "agent float 0"
  is wrong — live balance is **0.13 QOR**. Health reads 4 env names, not
  6 (`UPSTREAM_RPC_URL` is `api/rpc.ts`; `VITE_REGENT_POLICY_URL` is read
  by no code).

### Deploy-path finding (report, not a code defect)
Live serves the byte-identical bundle of `35b48a3`, but GitHub shows
**0 deployments ever** on `mohamedwael201193/regent` — so no
push-triggered auto-deploy exists for this repo, and the `35b48a3` deploy
was a manual/CLI deploy by someone with `-five` access (OPERATIONS.md:
"coordinator's deploy"). The user's 08:43 EET correction ("auto-deploy
works normally; the missing piece is the LINK") is not yet demonstrated
for Regent by the deployments evidence.

### New notes
- **J2-R4-N1** — B10 builder claim correction (float 0.13, not 0; env
  attribution). **J2-R4-N2** — e2e brittleness (see B9). **J2-R4-N3** —
  OPERATIONS.md staleness: "/api/rest 404s in production" is false now
  (live `/api/rest` returns the tx); the deploy block still says
  `vercel link # project regent-app` while the live project is
  `regent-app-five`. **J2-R4-N4** — round-3 vitest miscount corrected
  (30 → 21).

### Checks status (the 9 from round 1/2)
1. 100% Playwright click-test — RUN (Chromium local; live browser
   ENV-BLOCKED). Not 100% green — see B4.
2. Copy check — RUN, PASS (grant tx verified on chain; Alice 0; fee 0.06;
   drill keys honest).
3. Mobile 390px — RUN; no overflow (B6 guarded, not reproduced).
4. Reduced-motion — RUN, PASS (landing loads with `prefers-reduced-motion:
   reduce`, zero non-tunnel console errors, media query respected).
5. 4x CPU-throttled mobile scroll — RUN, FAIL (B4).
6. Performance (CLS < 0.1, CSP) — RUN, PASS locally; live CLS parent's
   Chrome.
7. Security spot-checks — NOT re-run in round 4 (passed round 3; no
   vault/signing code changed in the 12 commits except the fixture key
   rotation, verified by the fixture contents).
8. Design smell test — RUN, PASS (6 hard bans per page/viewport; anti-clone
   PASS — Four Rings / paper + ink + #5B3DF5, zero gradients, zero Pocket
   Drop identity).
9. Contract/test evidence — RUN (vitest 21/21; re-check data path 10/10
   live; e2e 6/12 ENV-blocked; live bundle hash-verified).

### Next round trigger
Re-test when B4 has a fix to verify (FPS ≥30 with no sub-30 run in the
same session), plus the parent's Chrome confirms: live console sweep,
live CLS, live anchor latency, B6 overflow, judges button-click 10/10.
