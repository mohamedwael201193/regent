# Regent — Round-2 click-test matrix

Judge: design + frontend QA (round 2). I test, screenshot, and verdict. I do not
write product code.

## Test basis — read this first

- **Tested commit: `952837e`** ("Record Vercel wrong-account stop, build failure, and
  liveness first run"), local checkout `~/workspace/regent`, built with
  `npm run build` (`tsc -b && vite build`, exit 0, vite built in 55.34 s) and served
  with `vite preview` on `http://127.0.0.1:4173`. All Playwright runs below are
  Chromium against that preview, desktop 1440×900 + mobile 390×844, unless noted.
- **The tree moved during the round.** While the matrix ran, Builder 3 landed on
  origin/main: `26cf9a0` (add `@types/node` — the tsc fix), `40b43c8` (shorten the
  mobile nav CTA), `5bd3864` (capture script, og.png, stills, videos). New head
  `5bd3864`. **None of those commits was tested in this round** (the gate requires
  testing the committed tree as pinned at test time, and the working tree went dirty
  with Builder 3's uncommitted edits mid-round). Round 3 must re-pin to `5bd3864`,
  rebuild, and re-run — especially the header (finding J2-R2-B5) and the clean
  `tsc` build.
- **Live URL: pending.** `https://regent-app.vercel.app` returns **404** (checked
  2026-11-29). No deployment exists: Vercel is on the wrong-account stop
  (OPERATIONS.md) and the coordinator owns re-linking. Everything below is local
  preview; anything that needs `/api/*` (Vercel serverless functions) is marked
  ENV, not app failure — `vite preview` does not run serverless functions, so
  `/api/rest/*` and `/api/rpc` return 404 there.
  [Update 2026-11-29: the canonical live URL is now
  `https://regent-app-six.vercel.app` (200, auto-deploy on push to main).
  The "pending" line above is the historical record of the state at
  capture time and is left as written.
  CORRECTION 2026-11-29 ~09:00 EET (link-agent verification): the
  "auto-deploy on push to main" claim is FALSE — 0 GitHub deployments on
  the repo ever, no Git repo connected to any Vercel project; every
  deploy so far was manual/CLI. A push to main does NOT deploy until the
  Vercel project is linked to the GitHub repo (production branch main).]
- **Run 1** (`/tmp/regent-r2-matrix.mjs`, 2026-11-29 ~00:52–01:02 UTC): 120 element
  rows + 76 gate rows. **Re-probes** (`/tmp/regent-r2-reprobe2.mjs`, ~01:06–01:09
  UTC): every run-1 FAIL/CHECK re-tested in isolation, plus header geometry at
  375/390 px and a direct focus-ring probe. Re-probe verdicts are folded into the
  tables below; the run-1 status is kept in the "Run 1" column so nothing is
  silently rewritten.
- **Existing suite:** `npx playwright test --project=chromium` → **11/11 passed**
  (56.7 s) on the same build. WebKit was not run (Chromium only in this round;
  the plan asks for Chromium + WebKit — WebKit is a round-3 item).

## Totals

| Scope | Rows | PASS | FAIL | ENV | CHECK |
|---|---|---|---|---|---|
| Elements, run 1 | 120 | 107 | 11 | 2 | 0 |
| Elements, **after re-probes** | 120 | **116** | **2** | 2 | 0 |
| Quality gates, run 1 | 76 | 58 | 3 | 0 | 15 |
| Quality gates, **after re-probes** | 76 | **72** | **3** | 0 | 1 |

After re-probes, the 2 standing element FAILs are one underlying gap counted on
both viewports (Lab broadcast button, desktop + mobile). The 11 run-1 FAILs break down as: **9 resolved as
script/load artifacts on re-probe** (mobile-menu strict-mode match, overview CTAs
after dismiss, agent verify timing, policy-hash async timing, sidebar
not-reproduced) and **2 standing** (Lab "broadcast for a real hash" missing,
desktop + mobile — one gap, two rows). The 3 standing gate FAILs are all CLS
(deterministic, re-measured twice each). The 15 run-1 CHECKs resolve to 14 PASS
(focus: default outline on links + verified 3 px regent ring on `.rg-btn`) and
1 standing CHECK (4x-throttled scroll fps).

## Findings

| ID | Sev | Location | Finding | Evidence | Closes when |
|----|-----|----------|---------|----------|-------------|
| J2-R2-B1 | BLOCKING | `/lab`, `app/src/routes/Lab.tsx` | **"Broadcast for a real hash" button is missing.** Plan §4 requires an optional broadcast button per attempt (3 per IP per hour at the proxy, ~0.04 QOR of drill float). Only "Simulate the attempt" buttons exist; the copy still promises broadcasting. | Matrix rows Lab desktop+mobile FAIL; source read of `Lab.tsx` (no broadcast control). | A broadcast control exists per attempt (or the plan text is amended), labelled dry-run vs mined. |
| J2-R2-B2 | BLOCKING | `/owner`, `/judges` | **CLS fails the < 0.1 gate, deterministically.** `/owner` desktop CLS 0.1679, mobile 0.3481; `/judges` desktop 0.235. Same values on re-measure (2 runs each). `/agent` is borderline (0.099 desktop / 0.088 mobile). Cause is consistent with snapshot data popping content in after fetch (no reserved space / skeleton). | Gate rows + re-probe CLS re-measure (identical values). | CLS < 0.1 on every route × viewport, re-measured twice. |
| J2-R2-B3 | BLOCKING | `/owner` grant review, `app/src/routes/Owner.tsx` (`openGrantReview`) | **The review dialog shows a ZERO policy hash.** Memo row reads `regent-policy:v1:000000000000…` — `policyHash` is hardcoded as `'0'.repeat(64)` in `openGrantReview`. The real hash computed on `/policy` is `ebe6c42e72a7…9680c`. A signed grant would anchor a zero hash, not the mandate hash. | `owner-grant-review-desktop.png` (memo row visible); source read Owner.tsx; `/policy` hash `ebe6c42e…` measured in-browser. | The review dialog (and the signed memo) carry the browser-computed `policyHash` for the policy being granted. |
| J2-R2-B4 | MAJOR | `/` landing, `app/src/components/bits.tsx` (`Rise`), `app/src/routes/Landing.tsx` | **Hero H1 and three section H2s render at 16 px / weight 400 — body size.** Tailwind preflight resets heading sizes to inherit and every `Rise` call passes `className=""`. Measured computed styles: H1 "Give your AI a mandate, not your key." 16 px/400; H2 "A classical key breaks…", "The reasoning is on the chain…", "Write the mandate. Keep the key." 16 px/400. Only the inline-styled headings ("How it works" 34 px, "Check it yourself" / spec matrix / FAQ 30 px) have display size. The landing has no visual headline hierarchy. | `landing-initial-desktop.png`, `landing-initial-mobile.png`; computed-style probe of all `h1,h2`. | H1/H2s have explicit display sizes (and the screenshots show a headline hierarchy). |
| J2-R2-B5 | MAJOR | `/` landing nav, `app/src/components/Nav.tsx`, `app/src/index.css` | **Mobile nav is critically cramped at 375/390 px.** On the tested `952837e` build the CTA wraps to 3 lines and the hamburger sits at the extreme right edge (`landing-initial-mobile.png`; run-1 menu click passed, but only just). A later geometry probe against the preview dist after Builder 3's rebuild (containing `40b43c8`, shortened "Owner console" CTA) measured the hamburger **fully off-screen: x=392, right=430 at viewports 375 and 390**, `docOverflow=0` (no horizontal scroll can reach it); `landing-header-390.png` shows no menu button at all. That measurement is NOT a `952837e` result — it is labelled by provenance and must be re-verified on the new head in round 3. | `landing-initial-mobile.png` (952837e), `landing-header-375.png`, `landing-header-390.png` (rebuilt dist incl. 40b43c8), geometry probe. | Hamburger reachable by touch at 375/390/768 px on the pinned head, CTA on one line, no edge-clipping. |
| J2-R2-B6 | MAJOR | `/agent`, plan Phase 4 acceptance | **12 decisions shown; the plan requires ≥ 20 signed decisions** with the green browser check. The 12 are honestly labelled ILLUSTRATION (signed fixture under a throwaway key) and all 12 verify in-browser (~2 s on a quiet machine), but the count is below the acceptance bar. | Matrix rows (12 cards, 12/12 verified on re-probe); `Agent.tsx` fixture banner. | `/agent` shows ≥ 20 signed decisions (live log, or a larger fixture labelled as such). |
| J2-R2-B7 | MAJOR (CHECK) | `/` landing, mobile 390 px, 4x CPU throttle | **Throttled scroll is far below smooth: 5.4 fps (run 1), 9.4 fps (re-run), 35–53 long frames (> 50 ms).** Shared loaded VM is a caveat, but two runs on the same method both land an order of magnitude under 30 fps. | Gate rows; `capture.mjs` uses the same method. | ≥ 30 fps at 4x throttle on a quiet run, or a named cause + fix. |
| J2-R2-N1 | NOTE | `/app`, `app/src/routes/Overview.tsx` | Start-here card reads "START HERE · 0 OF 3 DONE" with a 0%-width progress bar, hardcoded — every step has `done: false` literally. It can never show progress. | Source read; `app-initial-desktop.png`. | Progress reflects visited/done steps, or the counter is removed. |
| J2-R2-N2 | NOTE | `/owner`, `app/src/routes/Owner.tsx` | Payee/validator textareas are pre-filled with placeholder-looking addresses (`qor1rent000…`, `qor1alice000…`, `qorvaloper1gyvj…`). The page warns to replace them before signing, but a user could sign a grant to an invalid address list. | Source read; `owner-initial-desktop.png`; review dialog shows the same addresses. | Pre-filled values are valid bech32 addresses or the fields start empty with validation on submit. |
| J2-R2-N3 | NOTE | `/judges`, `/agent`, `/owner` | `/api/*`-dependent features are **untestable on local preview**: Judges re-check returns "Could not fetch the transaction: REST /cosmos/tx/…" (ENV, both viewports); Agent memo read-back and Owner PQ-status lookup hit the same 404. Needs the Vercel deployment. | Matrix ENV rows; `judges-recheck-desktop.png`. | Re-tested against the live deployment once it exists. |
| J2-R2-N4 | NOTE | repo / build | **Clean-build verification is outstanding.** My `npm run build` passed at `952837e`, but that commit's `package.json` lacks `@types/node` (the recorded TS2307 failure); the fix landed after testing as `26cf9a0`. A fresh-checkout Vercel build from `952837e` is still expected to fail. Round 3 must build the new head clean. | `git log origin/main`; OPERATIONS.md build-failure record. | `npm run build` passes from a clean checkout of the pinned head (or Vercel build succeeds). |
| J2-R2-N5 | NOTE | `/agent` | Verification is CPU-bound: under the loaded VM the feed read "0 of 12 signatures verified" at 3 s; on a quiet machine it completes in ~2 s (12/12). No loading state distinguishes "verifying…" from "failed". | Run-1 FAIL rows (resolved on re-probe); re-probe timing samples. | A "verifying…" state while checks run, so 0-of-N never looks like failure. |
| J2-R2-N6 | NOTE | `app/src/components/AppShell.tsx` | Mobile sticky header uses `backdrop-filter: blur(12px)`. Not a violation (the ban is on glassmorphism 3-card grids), recorded for the smell test only. | Source read. | None — informational. |
| J2-R2-N7 | NOTE | `app/src/components/Nav.tsx` | Mobile-menu links for `/judges` and `/lab` are plain `<a href>` (full page reload) while the rest use `<Link>`. | Source read. | Use client-side navigation consistently. |

## Copy audit (letter-by-letter, against plan §4 + IDENTITY_BRIEF)

- **No lorem / TODO / placeholder copy** in `app/src` (grep: 0 hits for
  `TODO|FIXME|lorem|placeholder copy`).
- **No gradients, no glassmorphism, no `dangerouslySetInnerHTML`** in `app/src`
  (grep: 0 hits). Purple `#5B3DF5` is flat-only (buttons, dots, active states).
- **No `localStorage` key material**: `localStorage` is used only for UI prefs
  (`rg-starthere`, `rg-sidebar`); the vault is IndexedDB + WebCrypto PBKDF2/AES-GCM
  (`app/src/lib/vault.ts`).
- **Numbers carry tags.** Landing big-number strip: 4,629 B / 5 QOR / 0 QOR / 4
  grants, all RECORDED with a footnote ("Figures are recorded chain proofs from
  the Round-3 probes (28 Nov 2026), not live usage"). Judges health, Owner grants,
  Agent feed all tag LIVE / RECORDED / ILLUSTRATION. Outside activity prints zero
  as zero.
- **Copy deviations found (not copy errors, recorded for the builder):**
  - `/agent` filters are All / Pay / Stake / Vote / Refused / Flagged; the plan
    names them all / paid / staked / voted / refused / flagged. Functionally
    equivalent, names differ.
  - `/lab` copy promises a broadcast path ("Broadcasting for a real hash costs
    about 0.04 QOR… rate-limited to 3 per IP per hour") that has no control
    (finding B1).
  - `/owner` "The payee and validator addresses above are the recorded ones from
    the build plan" — they are placeholder-pattern addresses (finding N2).
  - Landing receipt block prints a static `reverify` transcript ("10 claims ·
    0 failed") — it is a literal, not a live run; it matches `snapshot.json`
    (10 claims) but is not generated from a run.

## Evidence verification (read, not re-run)

- `contracts/test/ProxyPolicy.t.sol`: exactly **52 `function test…`** — matches
  `docs/TECH_POINT.md` "52 tests, 52 passed, 0 failed". Foundry was **not**
  re-run (heavy; tree busy) — the count was verified by grep, the pass claim is
  the builder's.
- `packages/core/coverage/coverage-summary.json`: lines **99.25%** (1069/1077),
  functions **100%** (104/104), branches **88.88%** (496/558).
- `app/public/snapshot.json`: **10 claims** at the tested commit (grant/pay/refused×4/
  revoke/stake/vote/proof), **4 grants**, numbers (agentFloat 3,
  hybridSignatureBytes 4629, ownerStake 400, bonded 338,170,844, validators 4),
  stats (outsidePayees 0, outsideAttackers 0, refusalsRecorded 4 at that commit;
  **7 now**, checked live on 30 November 2026 against the app's `snapshot.json`
  and the monitor `/feed`, which both report claimsRecorded 25, refusalsRecorded
  7, outsideAttackers 0, outsidePayees 0). The numbers in this section are the
  state at the tested commit; the live values are the ones in bold. All claim hashes are 64-hex and link
  to `https://explore.qore.network/tx/<hash>` (which lands on Mainnet, because the network is a cookie and not a link parameter, so the docs print hashes as text and they are read after clicking Testnet once; the Dashboard explorer's `/explorer/tx/<hash>` behaves the same way).
- `evidence/`: `claims.json`, `probes.json`, `spend.json` exist.
- `scripts/reverify.mjs` exists; **not run** in this round (it hits the live
  chain; the Judges re-check buttons are its in-browser equivalent and are ENV
  on preview — see N3).
- Since then it has been run: `npm run reverify` on 30 November 2026, 74 checks,
  OK, 0 failed, over the 25 recorded claims.
- `app/tests/e2e.spec.ts` owner test asserts no request body contains key
  material; the suite passed 11/11, and this round's owner flows recorded no
  key material leaving the page.

## Element matrix — run 1 with re-probe verdicts

Status key: **PASS** / **FAIL** (standing) / **ENV** (environment limit, not app
failure) / **R→PASS** (run-1 FAIL resolved on re-probe, reason in Notes).
Screenshots are under `design/captures/round2/`.

### `/` Landing

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | title "Regent — give your AI a mandate, not your key" |
| FAQ items (5) | count | PASS | — | 5 found |
| FAQ #1 | click summary | PASS | — | opens; `landing-faq-open-desktop.png` |
| Nav "How it works" | click | PASS | — | hash `#story` |
| Nav "Proof" | click | PASS | — | hash `#proof` |
| Hero "Try to steal it" | click | PASS | — | lands `/lab` |
| Hero "Open the owner console" | click | PASS | — | lands `/owner` |
| Marquee tx link | inspect | PASS | — | `explore.qore.network/tx/77652E…B8B` (explorer opens on Mainnet; click Testnet once) |
| Seal caption | inspect | PASS | — | "Each cell is one byte…" present |
| Footer links (5) | count | PASS | — | Owner/Agent/Policy/Judges/Lab |
| Mobile menu button | click | — | PASS | overlay opened; `landing-menu-open-mobile.png` |
| Mobile menu "Lab" | click | — | **R→PASS** | Run-1 strict-mode double match (overlay link + underlying nav link) was a script artifact; overlay-scoped re-probe lands `/lab`. BUT see finding B5: the hamburger itself is off-screen at 375/390 on the rebuilt dist. |
| Hero H1 / section H2 sizes | computed style | **FAIL (B4)** | **FAIL (B4)** | H1 + 3 H2s at 16 px/400 |

### `/app` Overview

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| Dismiss start-here card | click | PASS | PASS | card dismissed; `app-dismissed-*.png` |
| Start-here "Open the owner console" | click | PASS | PASS | lands `/owner` |
| Start-here "Open the agent feed" | click | **R→PASS** | **R→PASS** | Run-1 timeout was a script artifact (card dismissed earlier in the same context, so the CTA no longer existed); fresh-context re-probe lands `/agent` |
| Start-here "Open the lab" | click | **R→PASS** | **R→PASS** | Same artifact; fresh-context re-probe lands `/lab` |
| Sidebar collapse / expand | click | **R→PASS** | — | Run-1 "not visible" not reproduced; re-probe: collapse → 76 px, expand → 256 px; `app-sidebar-collapsed-desktop.png` |
| Sidebar nav ×6 | click | **R→PASS** | — | Run-1 timeout not reproduced; re-probe lands all 6 routes |
| Mobile tab bar (6 tabs) | click ×6 | — | PASS | all 6 land correctly |
| Start-here counter | inspect | **NOTE (N1)** | **NOTE (N1)** | "0 OF 3 DONE" hardcoded |

### `/owner` Owner console (throwaway key, full flow, both viewports)

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| "Let Regent act" while locked | click | PASS | PASS | error "Unlock your key first — the grant is signed in this browser." |
| "Panic" while locked | click | PASS | PASS | error "Unlock your key first." |
| Create a new key → mnemonic | click | PASS | PASS | 24 words shown; `owner-create-*.png` |
| Mnemonic word count | inspect | PASS | PASS | 24 words |
| Wrong confirm word | submit | PASS | PASS | "That is not word #23 / #18. Check the words…" |
| Short passphrase | submit | PASS | PASS | "Choose a passphrase of at least 8 characters." |
| Store the key in this browser | submit | PASS | PASS | "Key stored in this browser only" |
| Unlocked state | screenshot | PASS | PASS | `owner-unlocked-*.png` |
| Grant Edit button | click | PASS | PASS | "Editing a grant replaces it on chain — unlock your key, then use 'Let Regent act'…" |
| Copy agent address | click | PASS | PASS | "Agent address copied…" |
| Let Regent act → review dialog | click | PASS | PASS | dialog visible; `owner-grant-review-*.png` |
| Review dialog memo row | inspect | **FAIL (B3)** | **FAIL (B3)** | Row exists (run-1 PASS for presence) but its value is the zero hash `regent-policy:v1:000000000000…` |
| Panic → review dialog | click | PASS | PASS | `owner-panic-review-*.png` |
| Payee addresses textarea | type | PASS | PASS | editable |
| Validator addresses textarea | type | PASS | PASS | editable |
| Lock now | click | PASS | PASS | "Locked. The key is wiped from memory." |
| No key material in request bodies | inspect | PASS | PASS | covered by e2e owner test (11/11); nothing left the page |
| Pre-filled payee addresses | inspect | **NOTE (N2)** | **NOTE (N2)** | placeholder-pattern addresses |

### `/agent` Agent feed

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| Decision cards | count | PASS | PASS | 12 cards (plan: ≥ 20 — finding B6) |
| Browser-verified cards | count | **R→PASS** | **R→PASS** | Run-1 "0 of 12" was load timing; re-probe: 12/12 verified at ~2 s on a quiet machine (see N5) |
| Filter Pay / Stake / Vote / Refused / Flagged | click | PASS | PASS | 2 / 3 / 3 / 2 / 4 cards shown |
| Tamper one byte (test) | click | PASS | PASS | card #4 `data-verify=hash-mismatch`; `agent-tampered-*.png` |
| Refused-attempts section | inspect | PASS | PASS | "Refused by the chain" cards present |

### `/policy` Policy

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| policyHash computed in browser | inspect | PASS | PASS | `ebe6c42e72a7…9680c` (64 hex) |
| Edit policy → hash changes | type | **R→PASS** | **R→PASS** | Run-1 "no differs notice" was async-hash timing under load; re-probe: prose-word edit AND front-matter edit (5→6 QOR) both show "differs from the on-chain mandate"; `policy-edited-*.png` |
| Link to owner console | click | PASS | PASS | (covered in Policy flow) |

### `/judges` For judges

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| Re-check buttons | count | PASS | PASS | 10 buttons = 10 claims |
| Re-check now (first claim) | click | **ENV (N3)** | **ENV (N3)** | "✗ Does not match. Could not fetch the transaction: REST /cosmos/tx/…" — `/api` 404 on preview; `judges-recheck-*.png` |

### `/lab` Steal this agent

| Element | Action | Desktop | Mobile | Notes / shot |
|---|---|---|---|---|
| Route render | goto | PASS | PASS | |
| Simulate attempt a / b / d / e / f | click | PASS | PASS | dry-run notice appears each time |
| Lab after simulations | screenshot | PASS | PASS | `lab-simulated-*.png` |
| Fire the forced transfer | click | PASS | PASS | refusal card shown; `lab-injection-fired-*.png` |
| "Broadcast for a real hash" button | inspect | **FAIL (B1)** | **FAIL (B1)** | MISSING — only Simulate buttons exist |

## Quality gates

| Check | `/` D | `/` M | `/app` D | `/app` M | `/owner` D | `/owner` M | `/agent` D | `/agent` M | `/policy` D | `/policy` M | `/judges` D | `/judges` M | `/lab` D | `/lab` M |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Zero console/page errors | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| Zero failed local assets | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| No horizontal overflow | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| CLS < 0.1 | 0.026 ✓ | 0.008 ✓ | 0.002 ✓ | 0.000 ✓ | **0.168 ✗** | **0.348 ✗** | 0.099 ✓ | 0.088 ✓ | 0 ✓ | 0 ✓ | **0.235 ✗** | 0.004 ✓ | 0.000 ✓ | 0.001 ✓ |
| Keyboard focus visible | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* | PASS* |
| Reduced-motion respected | PASS | — | — | — | — | — | — | — | — | — | — | — | — | — |
| 4x-throttled scroll fps | — | **9.4 CHECK** | — | — | — | — | — | — | — | — | — | — | — | — |

\* Focus was CHECK in run 1 (my heuristic flagged the browser-default `outline:
auto 1px` on links). Re-probe: links show the default outline (visible); a direct
`.focus()` probe on an `.rg-btn` shows the 3 px regent ring
(`outline: solid 3 px rgb(91,61,245)`, `index.css:136-139`). Focus is PASS.
CLS values are the re-measured ones (run 1: `/owner` 0.1668/0.3481, `/judges`
0.2784 desktop — same verdict). `/agent` CLS (0.099/0.088) passes but is within
0.012 of the gate; watch it. The `/` overflow rows list marquee children whose
bounding boxes exceed the viewport (`DIV.rg-marquee__track` etc.) — the marquee
is clipped by design; `scrollWidth-clientWidth` is 0, so no page-level overflow.

Reduced-motion: `prefers-reduced-motion: reduce` → Lenis disabled
(`lenis` class absent), zero page errors, `landing-reduced-motion-desktop.png`.
4x-throttle: 5.4 fps run 1, 9.4 fps re-run (35/53 long frames) — CHECK stands.

## Screenshot index (52 files, `design/captures/round2/`)

Per route, initial + full-page, desktop 1440 + mobile 390, plus every key state.
Note: the `landing-header-*.png` shots were taken against the preview dist after
Builder 3's rebuild (containing `40b43c8`); all other shots are from the pinned
`952837e` build.

| Route | Desktop | Mobile |
|---|---|---|
| `/` landing | `landing-initial-desktop.png`, `landing-full-desktop.png`, `landing-faq-open-desktop.png`, `landing-reduced-motion-desktop.png` | `landing-initial-mobile.png`, `landing-full-mobile.png`, `landing-menu-open-mobile.png`, `landing-header-375.png`, `landing-header-390.png` |
| `/app` | `app-initial-desktop.png`, `app-full-desktop.png`, `app-dismissed-desktop.png`, `app-sidebar-collapsed-desktop.png` | `app-initial-mobile.png`, `app-full-mobile.png`, `app-dismissed-mobile.png` |
| `/owner` | `owner-initial-desktop.png`, `owner-full-desktop.png`, `owner-create-desktop.png`, `owner-unlocked-desktop.png`, `owner-grant-review-desktop.png`, `owner-panic-review-desktop.png` | `owner-initial-mobile.png`, `owner-full-mobile.png`, `owner-create-mobile.png`, `owner-unlocked-mobile.png`, `owner-grant-review-mobile.png`, `owner-panic-review-mobile.png` |
| `/agent` | `agent-initial-desktop.png`, `agent-full-desktop.png`, `agent-tampered-desktop.png` | `agent-initial-mobile.png`, `agent-full-mobile.png`, `agent-tampered-mobile.png` |
| `/policy` | `policy-initial-desktop.png`, `policy-full-desktop.png`, `policy-edited-desktop.png` | `policy-initial-mobile.png`, `policy-full-mobile.png`, `policy-edited-mobile.png` |
| `/judges` | `judges-initial-desktop.png`, `judges-full-desktop.png`, `judges-recheck-desktop.png` | `judges-initial-mobile.png`, `judges-full-mobile.png`, `judges-recheck-mobile.png` |
| `/lab` | `lab-initial-desktop.png`, `lab-full-desktop.png`, `lab-simulated-desktop.png`, `lab-injection-fired-desktop.png` | `lab-initial-mobile.png`, `lab-full-mobile.png`, `lab-simulated-mobile.png`, `lab-injection-fired-mobile.png` |

## What was NOT tested in round 2 (open for round 3)

1. **WebKit** — Chromium only; the plan asks for Chromium + WebKit.
2. **Live deployment** — no URL exists yet (404); Judges re-check, Agent memo
   read-back, Owner PQ-status, and `/api/health` all need the Vercel deployment.
3. **Real broadcast paths** — "Sign & send" / "Revoke all now" were tested only up
   to the review dialog + Cancel (no real chain broadcast from the judge run;
   the e2e suite covers the flow to the signing screen). The zero-hash memo
   (B3) must be fixed before any real grant is signed from the UI.
4. **Real phone (PR12)** — laptop browser + 390 px emulation only; no Android
   Chrome run.
5. **New head `5bd3864`** — `26cf9a0` (tsc fix), `40b43c8` (nav CTA), `5bd3864`
   (capture script + stills) landed mid-round and were not tested. Round 3
   re-pins, rebuilds clean, and re-runs this matrix.
6. **`scripts/reverify.mjs`** — file exists, not executed in this round.
7. **Foundry** — ProxyPolicy 52-test count verified by grep; the suite was not
   re-run.
