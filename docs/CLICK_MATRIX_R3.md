# CLICK MATRIX — Round 3 (Regent design + frontend QA, Judge 2)

## Verdict head

- **Pinned head: `93eb6e3`** — "Cinematic hero ridge, honest marquee status, canonical live URL" (2026-11-29 05:43:48 UTC, DEVMO).
- **Live URL: https://regent-app-five.vercel.app** (the plain `regent-app.vercel.app` is the wrong-account squat, always 404 — never tested).
- **Live bundle: `index-DpFUz5zQ.js`** — confirmed by curl before testing; the local build from the pinned worktree (`/tmp/regent-pin5`, preview on 4181) produces the identical bundle. Live and local are the same head.
- Fix-back chain under test: `5c74922` (hero/mosaic/snapshot sync) → `96df1bc` (instant nav, judges re-check via Render feed, /api/rest proxy fix) → `a08d055` (lab buttons, honest drill-keys copy) → `8db7cea` (footer/marquee/diagram/FAQ) → `6e4ad34` (wallet decision, docs/TECH_POINT.md) → `93eb6e3` (cinematic hero ridge, honest marquee status, canonical URL).
- **Verdict: NOT SIGN-OFF.** The matrix is not 100% green on the live site. The failing list is §15. This round verifies the parent harsh-review round-1 checklist against the post-fix head; round 2 was NOT SIGN-OFF on `952837e` (116/120 elements, 72/76 gates).

## Method and engines

- Playwright only (no live-browser work). Chromium (local preview 4181) + WebKit (live site). Desktop 1440px + mobile 390px, every route (`/`, `/app`, `/owner`, `/agent`, `/policy`, `/judges`, `/lab`), every CTA, every interactive element, every loading/empty/error state.
- **Chromium-live is blocked by the VM egress proxy** (proven: `example.com` fails `ERR_TUNNEL_CONNECTION_FAILED` identically). Consequence: every Chromium run shows ~28 tunnel-artifact FAILs (console errors + failed external assets on every page, because the external Render feed / raw.githubusercontent snapshot fetch fails). These are adjudicated by the WebKit/live runs, where external fetches work. A Chromium FAIL that is a tunnel artifact is labelled as such; it is not an app defect.
- Probe scripts (backed up at `~/workspace/regent-judge-r3/`): `regent-r3m.mjs` (consolidated matrix: renders + gates + flows), `regent-r3g4.mjs` (seal continuous sweep, alpha-correct 2D-grid sampler), `regent-r3h2.mjs` (nav-instant + 3× fresh /judges trials), `regent-r3p.mjs` (parent harsh-review checklist), `regent-r3x.mjs` (agent feed B6 + flow pulses), `regent-r3y.mjs` (owner overflow root-cause), `regent-r3z.mjs` (agent feed 45s poll + owner overflow at 3s + nav re-probe), `regent-r3b7.mjs` (B7 throttle isolation), plus one-off probes `regent-r3u.mjs` (agent card count with settle), `regent-r3v.mjs`, `regent-r3w.mjs`.
- **Standing rules applied:** (a) nothing is "done" from a local pass — the verdict is gated on the LIVE site at the pinned head; (b) NO LOADING on navigation — every route/tab switch must be instant, no spinner, no blank, no reload; (c) the parent-approved wallet decision (6e4ad34): ProxyPolicy was deliberately removed (D2); native authz (MsgGrant/MsgRevoke) IS the enforcement; there is no contract gate to restore and it is NOT flagged as a finding; the wallet flow (QoreX connect → grants → feed → Stop → MsgRevoke) is gated on the parent's live probe, pending, not a defect; copy must present native authz, never a contract, as the enforcement.
- Screenshots: `design/captures/round3/` (159 PNGs; index in §14). Captures overwritten by later runs carry the later head's content; the file list is the evidence set.

## Summary counts

| Probe | Engine / env | Head | PASS | FAIL | CHECK | Rows | Notes |
|---|---|---|---|---|---|---|---|
| R3M consolidated | Chromium / local 4181 | 93eb6e3 | 75 | 31 | 2 | 108 | 28 tunnel artifacts; real: CLS 0.1556, B7 27 fps, reduced-motion tunnel |
| R3M consolidated | WebKit / live | 93eb6e3 | 88 | 17 | 2 | 107 | 14 CSP font; nav @0.2 top=-8 (settle artifact, re-probe PASS); agent 0-cards (probe race, re-probe PASS); pulses PASS |
| R3G4 seal | Chromium / local | 93eb6e3 | 8 | 2 | 2 | 12 | 2 FAIL = stale tooltip on scroll |
| R3G4 seal | WebKit / live | 93eb6e3 | 8 | 2 | 2 | 12 | 2 FAIL = stale tooltip on scroll (byte #325 · 0xF3 persists) |
| R3H2 nav-instant | Chromium / local | 93eb6e3 | 12 | 1 | 1 | 14 | 1 FAIL = sidebar → Agent "Loading the signed log…" |
| R3H2 nav-instant | WebKit / live | 93eb6e3 | 10 | 3 | 1 | 14 | How-it-works 3.99s, For-judges 3.58s, Agent loading text |
| R3P parent checklist | Chromium / local | 93eb6e3 | 40 | 21 | 11 | 72 | Old probes (footer-contact + hero-stats label superseded by the fixed-probe live run); 10 judges re-check FAILs = vite preview has no /api/rest proxy + tunnel |
| R3P parent checklist | WebKit / live | 93eb6e3 | 54 | 8 | 10 | 72 | 8 FAILs: judges CSP font 1, hash duplication 2, mobile390 CSP font 4, mobile /owner overflow 1 |
| R3X feed + pulses | WebKit / live | 93eb6e3 | 2 | 2 | 0 | 4 | Pulses PASS ×2; agent FAIL ×2 = probe race (settled by R3U) |
| R3Z re-probes | WebKit / live | 93eb6e3 | 2 | 2 | 0 | 4 | Agent FAIL (race), owner overflow FAIL (reproduced), nav re-probe PASS |
| R3U agent count | WebKit / live | 93eb6e3 | 1 | 0 | 0 | 1 | 28 h3s at 7.8s — B6 PASS |
| R3B7 throttle isolation | Chromium / local | 93eb6e3 | 0 | 1 | 0 | 1 | 11.8 fps (5 measurements total: 11.8–27, all <30) |
| Official vitest (`npm test`) | local pin5 | 93eb6e3 | 30 | 0 | 0 | 30 | core + mcp, 12.68s |
| Playwright e2e (`app/test:e2e`) | Chromium / local 4181 | 93eb6e3 | 5 | 7 | 0 | 12 | 6 tunnel artifacts + 1 real strict-mode failure (lab broadcast) |

## Parent harsh-review round-1 checklist — verification (all on live, 93eb6e3)

| # | Item | Status | Evidence |
|---|---|---|---|
| MOSAIC-1 | Hover highlights only one cell | PASS | Seal sweep: drawn steady 992–997 throughout a 60-step continuous sweep; no blanking (pre-fix: hits 0 mid-sweep) |
| MOSAIC-2 | Tooltip tracks the cursor, including scrolled | **FAIL** | Stale tooltip persists after scrolling 200px without moving the mouse — Chromium/local AND WebKit/live, byte #325 · 0xF3. The 5c74922 fix clears the tooltip only when hovering blank space, never on scroll. No scroll listener clears hover. |
| MOSAIC-3 | Grid never shears on scroll | PASS | Scroll shear series drawn 997→995→992→992 (was 1529→1285→946→693 pre-fix); no shear |
| MOSAIC-4 | Composition balanced + fully visible | PASS | Seal 562×560 at x=998, y=253 in a 1920×842 viewport; two-column hero, legend present |
| MOSAIC-5 | Legend for blue cells present | PASS | Legend line names the 4 permissions and the cell-shade scale (wraps awkwardly: "■ ≥60 · ■ <60" on a second line; slightly harder to read against the ridge stipple) |
| C1 | /judges Re-check verifies all three live | PASS | All 10 re-checks MATCH live via the Render monitor feed (code 0/0/4/5/0/2/0/4/3/0 as claimed, heights 10890439–10890847). /api/rest also 200 by curl (DF91D0 code 4 height 10890458; 77652E code 0 height 10890439) |
| C2 | /judges FIRST navigation never hangs | PASS | 3/3 fresh-context trials live: 1012–2308ms, loadingSeen=false, no blank. (The pre-fix 20+s blank "Loading…" race is gone — eager imports, Suspense removed) |
| C3 | Lab Simulate + Fire produce a VISIBLE change | PASS | Simulate #1–#5 all changed=true with a verdict word, live; Fire the forced transfer → "refused". Result panel + toast + scroll-into-view + label change |
| M4 | How-it-works steps readable at all times | PASS | Inactive steps op 0.78 at scroll 0.15/0.25/0.35/0.45 (was 0.28 ≈ 2.2:1); ink #0B0F14 at 0.78 ≈ 9.5:1 |
| M5 | Real footer + filled CTA | PASS | © 2026 DEVMO · MIT licence; Status: Diana testnet · figures RECORDED, re-verified live · report an issue (GitHub Issues); Open the app + Owner/Agent/Policy/Judges/Lab links; Repo is a real link. CTA filled: 4 permission chips (PAY 5 QOR Rent only, STAKE 20 QOR Graviton only, CLAIM to your own address, VOTE never veto) + grant hash + re-check-the-grant link |
| M6 | Self-contradictory copy fixed | PASS (with 2 latent items) | 4,627 everywhere (4,629 absent); fee 0.06 (0.04 absent); drill keys honestly NOT published everywhere; NO_WITH_VETO only as the G4 prohibition; Alice absent from live rendered text; Live label absent, all RECORDED; no contract-gate language (native authz presented). Latent: fixture-13 still pays Alice 0.4 QOR (see §15-11); grant hash listed 6× (see §15-5) |
| M7 | Scroll-margin: pill never covers headings | PASS | How-it-works heading top=142 vs pill bottom=76; Proof top=303 vs pill bottom=74 |
| M8 | No duplication/voids | **PARTIAL FAIL** | FAQ chevron 5 ✓; all 5 typos absent ✓; diagram card connectors static and visible, memo line real wrapping HTML ✓; marquee single forward, honest statuses (FAILED 50E58554, not MINED) ✓; story 300vh→200vh (step-4-end alignment not independently re-measured). **FAIL: proof hashes listed 6× (grant 77652E…) and 4× (refusal DF91D0…) on the landing** — the 8db7cea CTA added one more grant-hash occurrence |
| M9 | Typos fixed, FAQ chevron, Agent float, Worst case | PASS | RecordedBounds, ownqor1…address, "DEVMO enrols it", "2 QOR test-QOR", "cannot send to qor1... address: unauthorized" — all absent everywhere (the "your ownqor1…address" typo the builder could not reproduce does not exist in source or rendered text). FAQ chevrons 5; Owner "Agent float" 3 QOR; "Worst case" visible |
| M10 | Hero stats, mosaic, links, cinematic | PASS | Stats [4,627, 5, 0, 4] at 0/400/1000/2000/3000ms — never 0,0,0,0; mosaic fully visible 1920×842; "Open /agent" and "Open /policy" are real links; hero-ridge.webp 128,362 bytes full-bleed stipple backdrop behind the rings + seal |
| ALSO-1 | Console errors zero | **FAIL** | CSP `font-src 'self'` blocks the inlined data: fonts on EVERY live page (14 R3M rows + 5 R3P rows). One-line fix (`font-src 'self' data:`) never landed in any fix-back |
| ALSO-2 | 390px mobile, no overflow/breakage | **PARTIAL FAIL** | / /app /agent /policy /judges /lab: no overflow, no console errors beyond the CSP font issue. **/owner: transient overflow at ~3s (scrollWidth 503 vs 390, reproduced 2× in sequential-nav conditions, gone by 5s, no wide element capturable — consistent with an entrance-animation overshoot)** |
| WORKING | No regressions | PASS | Landing anchors, Lab, Overview, Owner, Agent, Policy, Open the owner console, Try to steal it, FAQ expansion, DF91D0…9423 explorer link — all instant, no 404s |

## R3M consolidated matrix — detail

### Chromium / local (93eb6e3, 4181): 75 PASS / 31 FAIL / 2 CHECK
- All 14 renders PASS on both viewports (render, overflow, CLS except landing desktop).
- Real FAILs: landing desktop **CLS 0.1556** (unchanged from a08d055; gate <0.1); **B7 throttle 27 fps** (4x CPU, mobile); reduced-motion zero-errors (tunnel artifact).
- 28 FAILs are tunnel artifacts (zero console errors + zero failed non-API assets on all 14 renders — Chromium cannot reach the external feed/snapshot).
- Pulses PASS both viewports (x+y+opacity, 1400ms apart). Start-here counter 0→1 PASS. Overlap CHECKs are the known heuristic false positives (nav links vs hero text; mobile marquee wrapping).

### WebKit / live: 88 PASS / 17 FAIL / 2 CHECK
- 14 FAILs are the CSP font console errors (all 7 pages × 2 viewports).
- 1 FAIL: nav at scroll stop @0.2 mobile top=-8 — **re-probe (R3Z) PASS**: top=12 at all six stops (0.1/0.2/0.3/0.5/0.7/0.9). The R3M row was a spring-settle artifact at measurement time.
- 1 FAIL: agent decision cards 0 on live desktop (locatorCards=0, mentions=2, zeroState=true) — **probe race, settled by R3U**: the feed takes ~8s to populate; 28 h3s at 7.8s. B6 PASSES live in substance.
- Pulses PASS live both viewports (opacity animates 1 → 0.47/0.38; WebKit does not animate SVG `cx` as a CSS property, so the dot fades in place rather than travelling — visibly pulsing).
- CLS all 0.0000 on live WebKit — likely a measurement artifact (WebKit may not emit layout-shift PerformanceObserver entries). The CLS gate is judged on the Chromium/local 0.1556 FAIL; the parent's Chrome check decides live CLS.
- Overlap CHECKs: same heuristic false positives as local.

## R3G4 seal probe — detail
- Continuous 60-step sweep, alpha-correct 2D-grid sampler (step 7px), poll-until-drawn>200 before baseline (live).
- Chromium/local: drawn steady 980–983 throughout the sweep; shear series 982/982/980/980; grid back 980 vs baseline 980.
- WebKit/live: drawn steady 992–997; shear series 997/995/992/992; grid back 992 vs baseline 992.
- **Flicker FIXED** (pre-fix: sweep samples hit 0, grid blanked; the hover-React-state-in-effect-deps root cause is gone — hover now lives in a ref the draw loop reads per frame; scroll-scatter removed).
- **Stale tooltip on scroll STILL FAILS, both engines, both viewports** (Chromium/local ×2, WebKit/live ×2): hover a cell (byte #325 · 0xF3), scroll 200px without moving the mouse → the tooltip still shows the old byte. The fix clears the tooltip only on blank-space hover, never on scroll. On a08d055 the WebKit/live stale-tooltip rows passed (pointerleave fired on scroll that run); on 93eb6e3 they fail — the behaviour is racy in WebKit and deterministic in Chromium (the parent's Chrome sees the Chromium behaviour).

## R3H2 nav-instant — detail (no-loading rule)
- Chromium/local: 12 PASS / 1 FAIL / 1 CHECK. /judges first-nav trials 704–1471ms, loadingSeen=false. Landing anchors (How it works 800ms, Proof 613ms, Overview 579ms) PASS. The 1 FAIL: sidebar → Agent, 1591ms, loadingSeen=true — the Agent page shows "Loading the signed log…" while the 24 signatures verify in-browser (~1.5s); a content-loading state, not a route chunk, but the rule's letter makes it a FAIL.
- WebKit/live: 10 PASS / 3 FAIL / 1 CHECK. /judges first-nav trials 1012–2308ms, loadingSeen=false, PASS. FAILs: landing → How it works 3992ms (loadingSeen=false — click-actionability latency while the header spring settles under load, not a spinner/blank/reload); landing → For judges 3580ms (same); sidebar → Agent 758ms, loadingSeen=true (same "Loading the signed log…" text as local). Owner tabs: no tablist exists (rule vacuous for tabs).
- The eager-imports fix works: no Suspense "Loading…" fallback, no blank frame, no full reload on any switch.

## R3P parent checklist — detail
- WebKit/live: 54 PASS / 8 FAIL / 10 CHECK (see the checklist table above for the PASS/FAIL mapping).
- The 10 CHECKs: how-it-works contrast (4 rows, op 0.78 — readable); hero bytes 4,627 ✓; budget 5 vs stake 20 (both present — the sentences are separate and consistent: "5 QOR payment budget — pay only (staking is capped separately at 20 QOR)"); Alice absent live; "every decision" only in generic phrasing + the dynamic fixture heading; fee 0.06 only; Live label absent / Recorded present.
- Chromium/local: 40 PASS / 21 FAIL / 11 CHECK. 10 judges re-check FAILs are the vite-preview artifact (no /api/rest proxy; the Render feed unreachable from Chromium). Footer-contact and hero-stats rows in this run used the pre-fix probes and are superseded by the fixed-probe live run (both PASS live).

## Focused re-probes
- **R3U (agent feed, live WebKit, 60s poll): PASS** — 28 h3s (24 decision cards + "Refused by the chain" headings) at 7.8s after navigation; banner "These 24 decisions are a signed fixture". **B6 (≥20 decisions) PASSES live.** Caveat: the feed takes ~8s to populate (the live-log fetch races the fixture fallback; while loading it shows "These 0 decisions are a signed fixture" + "Loading the signed log…" — a misleading zero-state flash).
- **R3X (live WebKit): pulses PASS ×2; agent FAIL ×2** — probe race (counted h3s the instant the banner appeared, before the cards rendered). Settled by R3U.
- **R3Y (owner overflow, fresh load, 5s): sw=390** — no overflow. **R3Z (owner overflow, exact R3P conditions — sequential / → /app → /owner, 3s): sw=503, reproduced.** **R3W (owner overflow, fresh load, 500ms poll 0.5–4s): sw=390 throughout.** Conclusion: the /owner mobile overflow is transient (~3s after load, gone by 5s), reproducing only when the page renders fast enough for the measurement to catch the entrance animation. No wide element was capturable (it resolves between the measurement and the scan) — consistent with a framer-motion entrance overshoot.
- **R3Z nav re-probe (mobile): PASS** — pill top=12, bottom=78 at all six scroll stops.

## B7 — 4x-throttled mobile scroll
Five measurements on the pinned heads, all below the ≥30 fps gate: R2 5.4/9.4 fps; c6d644b 22; 5c74922 25.5; a08d055 13.8; **93eb6e3: 27 fps (R3M local) and 11.8 fps (isolated re-run, 48 frames, 33 long)**. The number is load-sensitive on this 1.5-CPU VM (other agents' builds run concurrently), but every measurement is <30. **B7 FAILS.** (Unthrottled scroll on live WebKit was 10.2 fps in the R3E-WK reference — also under a loaded VM, not comparable to a real phone.)

## Hard-bans audit (per page, per viewport — live, 93eb6e3)
1. **No clutter/crowding — PASS.** One visual world (ink/paper/regent purple + stipple ridge); generous gutters; the landing reads as hero → mechanism → story → diagram → marquee → checklist → policy table → FAQ → CTA → footer, each section breathing.
2. **No overlapping text at any viewport — PASS with one note.** No real overlaps found visually on any page/viewport. The overlap heuristic still flags nav links vs hero text and mobile marquee pills (false positives: elements that share a bounding box only because one is fixed/absolute). The fixed pill covers content mid-scroll (expected for a fixed nav; anchor landings are correctly offset).
3. **One card system — PASS.** Same radius (12px), padding, border + shadow language on mechanism cards, decision cards, claim cards, FAQ card, policy table, CTA chips. The dark diagram cards and the black CTA are the same system in inverse.
4. **Delete useless things — PASS.** No decorative widgets, no fake stats, no padding content. Every number is a recorded chain figure (RECORDED) or an honestly-labelled fixture.
5. **No dashboard filler — PASS.** The Overview/Owner/Agent/Policy pages carry only real state (recorded grants, the signed log, the policy text). No decorative widgets.
6. **Buttons/icons with real gaps, weight, hierarchy — PASS.** Hero CTAs, filter pills, Re-check buttons, lab buttons all have real gaps and a clear primary/secondary hierarchy. One note: the hero CTAs are half-cut below the fold at 1440×900 (the primary CTA is not fully visible above the fold at that viewport height).

## Anti-clone audit (Pocket Drop)
- Zero emerald/hexagon/Pocket-Drop greens in `app/src` (re-verified by grep on the pinned head). Palette is ink `#0B0F14` / paper `#F6F4EF` / flat regent `#5B3DF5` only. No follower cursor. No hexagon motif. The seal is a round disc of grant/refusal bytes, not a Pocket Drop hexagon. The hero ridge is a stipple dot-art landscape (Ref 1 direction), not a Pocket Drop emerald field. The nav-on-scroll pill and the footer are the Regent design, correct at every viewport. **Anti-clone: PASS.**

## Copy / evidence audit (source, pinned head 93eb6e3)
- No TODO/FIXME/lorem; no `dangerouslySetInnerHTML`; no linear/radial gradients; no hype copy.
- `localStorage` only for UI prefs (`rg-sidebar`, `rg-starthere`, `rg-visited-*`); the owner vault is IndexedDB (`regent` DB, `vault` store, key `owner`); the mnemonic is held in memory 15 min, never in localStorage.
- `backdrop-filter: blur(14px)` is the morphing nav pill only (mobile pill explicitly drops it) — informational.
- `snapshot.json`: 10 claims / 4 grants; send limit 5 QOR (3.5 left) to ["Rent (team-run)"]; stake limit 20 QOR with Graviton; vote grant "YES / NO / ABSTAIN only — never NO_WITH_VETO (policy G4)"; `numbers`: agentFloatQor 3, bondedQor 338170844, govMinDepositQor 10, hybridSignatureBytes 4627, ownerStakeQor 400, validators 4; `stats`: outsidePayees 0, claimsRecorded 10, refusalsRecorded 5.
- Fixture: `app/public/log-fixture.jsonl` — 24 decisions. **Fixture-13 still pays Alice 0.4 QOR** ("Pay Alice 0.4 QOR from the approved inbox request" / "Alice is a listed payee and the request is for 0.4 QOR, inside the 1 QOR soft limit") while the site claims outsidePayees: 0 and the allow-list is Rent-only. Latent contradiction: when the fixture loads, the feed shows a payment to Alice. On live, the R3P run's joined text had no Alice only because the feed was still loading at probe time.
- Wallet decision (6e4ad34, docs/TECH_POINT.md): ProxyPolicy evaluated and REJECTED; native authz is the enforcement. Copy check on live: no contract-gate-as-enforcement language; the footer Scope column says "Regent has no contract by design"; the judges page "What it does, in five lines" says "There is no contract, no vault, no relayer in the trust path." **PASS.**

## On-chain / live-backend evidence (curl, 2026-11-29 ~06:00 UTC)
- Grant tx `77652EC112CD861D11139C6D3E1F89D11DC27D712FC5021941304C05E5317B8B`: live /api/rest → 200, code 0, height 10,890,439. ONE message — MsgGrant SendAuthorization, spend_limit `100000 uqor` = 0.1 QOR (not 5 QOR), allow_list one address, expiration 2026-11-29T04:53:34Z (expired). The site's "Owner grants Regent four powers in one hybrid-signed tx" is overstated for the cited tx (1 message, 1 grant); "up to 5 QOR" contradicts this tx's 0.1 QOR limit. The app's review dialog proposes "MsgGrant ×4" in one tx — the intended flow, not what the recorded tx contains. (Noted as a copy-accuracy caveat, not a matrix FAIL — the re-check verifies the tx matches its claim, and it does.)
- Allowed pay `6B261D9117C1EE87387489CA3D604542A8A2BAC76BEDC27EB9301AD83FCA8140`: code 0. Refused stranger `DF91D0E7F1C373C7F18192C2150A0A78572EA1CF906DF4C258C83278D9EB9423`: live /api/rest → 200, **code 4, height 10,890,458** (matches the builder's claim and the re-check).
- Live snapshot: 10 claims, codes [0,0,4,5,0,2,0,4,3,0]; refusals 5; sigBytes 4627; capturedAt 2026-11-29T01:30:00Z.
- **Live /api/health = 503**: `{"ok":false}` — rest_reachable_chain_id ok (chain qorechain-diana); grants FAIL "owner address not configured"; agent_float FAIL "agent address not configured"; last_anchor / log_head_age / unlogged FAIL "log URL not configured". The function exists and works; the deployment lacks env config.
- **Render monitor-api `https://regent-monitor-api.onrender.com/health` = 200**: rest_reachable ✓, latest_block 10,950,359 (2s old) ✓, snapshot_freshness ✓, **decision_log: "0 live decision-log rows published yet (evidence/log/regent-log.jsonl does not exist; /log reports this honestly)"** — the live /agent feed is 0 live decisions because no live decision log exists yet; the feed shows the 24-decision fixture instead.
- CSP on live: `connect-src 'self' https://raw.githubusercontent.com https://evm-testnet.qore.host https://regent-monitor-api.onrender.com; font-src 'self'` — `font-src 'self'` blocks the inlined `data:` fonts (fontsource Inter woff2/woff) → the console error on every live page.

## Vitest / e2e (pinned head 93eb6e3)
- **Official test command (`npm test` at root = core + mcp): 30/30 PASS** (12.68s).
- Root `npx vitest run` (monorepo sweep): flaky under parallel load (keystore KDF tests time out; `app/tests/e2e.spec.ts` fails at collect — it is a Playwright spec, not a vitest test; the root has no vitest config excluding it). Not a code defect — load/config flakiness.
- **Playwright e2e (`app/test:e2e`, 12 tests, Chromium, pinned 4181 preview): 5 passed / 7 failed.** 6 failures are the VM tunnel artifact (routes render without console errors: /, /app, /owner, /agent, /policy, /judges — external feed fetch fails in Chromium on this VM). **1 failure is REAL: the lab broadcast test fails with a strict-mode violation** — `getByText('The drill keys are not published yet')` resolves to 2 elements (the intro paragraph AND the `<div role="status" id="lab-broadcast-a">` result panel). The a08d055 copy change put the honest phrase in both places; the spec needs `.first()` (or the copy deduped). The builders' own e2e suite is RED on 93eb6e3 for this reason.

## Screenshot index (design/captures/round3/)
- Hero: `landing-initial-desktop-live.png` (ridge hero, 1440), `landing-initial-mobile-live.png` (390), `landing-full-desktop-live.png` (whole landing, desktop), `landing-full-mobile-live.png`.
- Footer/CTA: `footer-webkit-live.png` (current — filled CTA + real footer; `landing-footer-desktop-live.png` is STALE, 04:27, pre-fix — do not use), `landing-footer-mobile-live.png` (stale, same).
- Judges: `judges-recheck-webkit-live.png` (all 10 "Matches the claim" green), `judges-initial-desktop-live.png`, `judges-initial-mobile-live.png`.
- Agent: `agent-initial-desktop-live.png` (24 cards), `agent-feed-reprobe-webkit-live.png`, `agent-feed-reprobe2-webkit-live.png`.
- Owner: `owner-initial-desktop-live.png`, `owner-initial-mobile-live.png`, `owner-overflow-mobile-live.png`, `owner-overflow-3s-mobile-live.png` (transient overflow — visually clean; the overflow resolves before the capture).
- Lab: `lab-initial-desktop-live.png`, `lab-initial-mobile-live.png`, `lab-after-fire-desktop-live.png`.
- Seal: `seal-shear400-chromium-local-d1920.png` (pre-fix shear, for comparison), `seal-shear400-webkit-live-d1920.png`, `seal-sweep-*-live.png`.
- Nav: `nav-scroll-*-live.png`. Renders per route/viewport: `<route>-initial-{desktop,mobile}-{local,live}.png`, `<route>-full-*.png`, plus `*-local.png` counterparts for every live capture.
- Full list: 159 PNGs in `design/captures/round3/` (live + local + re-probe captures from the 93eb6e3 runs; same-named files from the a08d055 runs were overwritten by the 93eb6e3 runs).

## 15. Failing list (NOT SIGN-OFF)
1. **CSP font console error on every live page** (14 R3M rows + 5 R3P rows). `font-src 'self'` blocks the inlined data: Inter fonts. Fix: `font-src 'self' data:` or stop inlining the fonts. Never addressed in any fix-back.
2. **Stale seal tooltip on scroll** (Chromium/local + WebKit/live). Hover a cell, scroll 200px without moving the mouse → the tooltip still shows the old byte (#325 · 0xF3). Needs an explicit scroll listener clearing hover (the 5c74922 fix only clears on blank-space hover).
3. **CLS desktop 0.1556 > 0.1** (Chromium/local; unchanged from a08d055; WebKit/live unmeasurable). The parent's Chrome check decides live CLS.
4. **B7 throttled mobile scroll 11.8–27 fps < 30** (5 measurements across heads, all <30).
5. **Proof hashes listed 6× (grant) / 4× (refusal) on the landing** — the parent's "listed once" bar is not met; the 8db7cea CTA added a sixth grant-hash occurrence.
6. **Mobile /owner transient overflow at ~3s** (scrollWidth 503 vs 390, reproduced 2×, gone by 5s, entrance-animation overshoot).
7. **Agent feed slow to populate (~8s)** with a misleading zero-state flash ("These 0 decisions are a signed fixture" + "Loading the signed log…"); the Agent route also shows "Loading the signed log…" on navigation (no-loading rule, letter).
8. **Nav anchor clicks slow on live WebKit** (How it works 3.99s, For judges 3.58s — click-actionability latency while the header spring settles under load; no spinner/blank/reload, but over the 3s gate).
9. **Builders' e2e suite red on the head** (lab broadcast strict-mode violation — the drill-keys phrase in 2 places; spec needs `.first()`).
10. **Live /api/health 503** (owner/agent/log env not configured) — backend config, not frontend code.
11. **Fixture-13 still pays Alice 0.4 QOR** while the site claims outsidePayees: 0 and a Rent-only allow-list (latent contradiction; visible when the fixture loads).
12. Minor: hero legend slightly harder to read against the ridge stipple (wraps awkwardly); hero CTAs half-cut below the fold at 1440×900; the fixed pill covers content mid-scroll (expected, but the FAQ question "Is this mainnet money?" is visibly half-covered in the footer capture).

## 16. What was fixed since a08d055 (verified live)
- Footer: real (copyright, year, contact, status, Open-the-app, Repo link) + CTA filled with the 4 permission chips + grant hash + re-check link.
- FAQ: two columns + sticky "Ask the chain" card; 5 chevrons.
- Diagram card: connector lines static and visible; memo line real wrapping HTML.
- Marquee: single forward marquee; statuses honest (FAILED 50E58554, not MINED).
- Hero: cinematic ridge (hero-ridge.webp 128,362 bytes, full-bleed, palette-locked).
- Wallet decision recorded (6e4ad34): copy presents native authz, never a contract.
- Judges re-check: 10/10 MATCH live via the Render feed; /api/rest 200.
- Lab: 5/5 simulates + fire produce visible change.
- The story 300vh→200vh change and the diagram-connector change are verified visually (diagram) / by commit message only (story tail alignment not independently re-measured).
