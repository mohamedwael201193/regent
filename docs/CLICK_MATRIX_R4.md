# CLICK MATRIX — Independent review round 4 (Regent)

Pinned head: `35b48a3` (12 commits on top of `d08f241`, all DEVMO).
Live URL: https://regent-app-five.vercel.app/ (canonical; `regent-app.vercel.app` 404s, squatted).

## Gate (passed — live IS the pinned head)

- Live `/` returns **200**. Live bundle `index-BY_W_N6b.js`, sha256
  `0047c70139c68e728bf8b0d9ae0b4ad86dc296919d5f8a6b69b904f3d4d0e4c4` —
  **byte-identical** to the local build from `35b48a3` (same sha256, same
  704,178 bytes). Local `npm run build` from the pinned head produces the
  identical bundle name. Testing the local build IS testing the live build
  for every rendering/behaviour surface; the live-only deltas (served
  `/api/*` functions, served fixture/snapshot files) were verified by curl
  (see below).
- Live fixture `log-fixture.jsonl` and `snapshot.json` are **byte-identical**
  to the repo files (sha256 `1277d098…` / `7fda5b60…`).
- Live CSP header: `font-src 'self' data:` — present (see B1).

## Engines and environment (read this before trusting a row)

- **Chromium (Playwright bundled) against local `vite preview` on
  `127.0.0.1:4173`** (dist built from `35b48a3`): CLS, FPS, seal, anchors,
  agent feed, hash counts, N1/N3, judges re-check diagnosis, lab, overflow,
  hero stats, FAQ/footer/marquee. Desktop 1440×900 + mobile 390×844.
- **Live browser: ENV-BLOCKED, both engines.** (1) Chromium cannot reach
  ANY external HTTPS host from this VM right now — `ERR_TUNNEL_CONNECTION_FAILED`
  for `example.com`, `api-testnet.qore.host`, `regent-monitor-api.onrender.com`
  and the live site alike — while `curl` reaches all of them (200). This is
  the same VM egress-proxy condition round 3 recorded, now total for
  Chromium. (2) WebKit cannot launch: `libgstreamer-1.0.so.0` missing from
  the system; `apt-get update` hung >8 min through the proxy and was killed;
  direct `.deb` downloads from `archive.ubuntu.com` timed out (120 s for two
  files). No live-browser console sweep, live CLS, or live anchor latency
  was possible in this round. Live surfaces were instead verified by curl
  (headers, bundle hash, fixture/snapshot bytes, feed, chain REST) and by the
  byte-identical local build. **Live CLS and live anchor latency remain the
  parent's Chrome call**, as the brief already assigns.
- VM load during the round: load average ~4.1 on 1.5 CPUs (other agents'
  builds running, incl. a Coldread `vite build` at ~105% CPU during the
  first FPS runs). FPS numbers must be read with that in mind — and B4 is
  still a FAIL under the brief's rule (see B4).
- My own probe bugs, found and fixed in-round (not hidden): the first seal
  run hovered the MandateRings canvas instead of the seal canvas (4 canvases
  on the landing; the seal is `.rg-hero-art canvas` nth(1)); the first
  `/#story` check forgot the −140 offset; the first hash count searched for
  full 64-hex in visible text (hashes render truncated); the first touch-tap
  tapped below the viewport (seal below the fold on mobile); the judges
  re-check counter used `/MATCH/g`, which never matches "✓ Matches the
  claim." Every affected item was re-probed with the fix; the corrected
  numbers are the ones below.

## Verdict table (the 11 + 3)

| ID | Verdict | One-line evidence |
|----|---------|-------------------|
| B1 CSP font error | **PASS** (live-console sweep parent-confirm) | Live header `font-src 'self' data:`; zero non-tunnel console errors on all 7 routes × 2 viewports on the identical bundle |
| B2 Stale seal tooltip | **PASS** | Hover `byte #63 · 0x53`; 200 px scroll → null; 60-step sweep alpha-pixels 47,628–47,772 (never ~0); scrolled hover `byte #126 · 0xE9`; tap `byte #105 · 0xBA` |
| B3 CLS | **PASS** (local; live = parent's Chrome) | 0.0000 on all 7 routes × 2 viewports, 2 runs, lenis ON |
| B4 Throttled scroll fps | **FAIL** (blocking) | 8 runs at 4×: mobile 25.4 / 50.4 / 59.8 / 56.8; desktop 25.2 / 53.4 / 49.8 / 54.4 — two runs < 30; brief: <30 FAILS regardless of the contention caveat |
| B5 Hash duplication | **PASS** | 10 hashes; visible text: marquee 2× each (allowed), outside-marquee ≤1 (4 hashes ×1 DarkStage, 6 ×0) |
| B6 /owner transient overflow | **GUARDED, not verified** | Not reproduced: max 0 px over 15 s fresh-load + 15 s SPA-nav @390 px (local only — no live browser could load a page); parent's Chrome is the final call |
| B7 Agent feed | **PASS** | First paint 377 ms, 24 cards at 377 ms, zero flashes, nav 293 ms, no loading text |
| B8 Anchor clicks | **PASS** (local; live latency parent-confirm) | /#story 182 ms, /#proof 159 ms, /judges 429 ms, no Loading |
| B9 e2e | **ENV-BLOCKED (6/12 on this VM)** | 6/12 pass; all 6 failures are the console-error tests tripping on the onrender feed `ERR_TUNNEL_CONNECTION_FAILED` (VM proxy; feed is alive, curl 200). Builder's 12/12 not reproduced here |
| B10 /api/health 503 | **TRUTHFUL, not a fail** (builder's reasons partly wrong — see note) | Live 503: REST ok, owner/agent/log "not configured". Chain: owner grants 0 (expired 29 Nov, pruned); agent float **0.13 QOR, not 0** as claimed (still < 1 QOR threshold) |
| B11 Fixture-13 pays Alice | **PASS** | Live fixture: 4 pays, all Rent (0.5/0.2/0.4/0.5), 0 Alice, 0 Hosting, agent `qor1qkuvghnu5p3aj0enclkz5t5ms5h7hj3sp93qvu` |
| N1 legend + CTAs | **PASS** | Legend solid paper pill `rgb(246,244,239)`; hero CTAs top 629 / bottom 677 @1440×900 |
| N2 grant copy | **PASS** | "Recorded grant: one MsgGrant · 0.1 QOR send-only · expired 29 Nov 2026" + re-check link; chain tx verified: 1 MsgGrant, 0.1 QOR, fee 0.06, expired 2026-11-29T04:53:34Z; "four powers / 5 QOR" strictly mandate-as-written |
| N3 story-tail alignment | **PASS** | Step 4 ("Refused by the chain") active at story end; Shatter gap 0 px; slots [96,96,96,96] |

## Detail

### B1 — CSP font error: PASS

- Live response header (curl, 2026-11-29 07:35 UTC):
  `Content-Security-Policy: ... font-src 'self' data:; ...` — the fix is
  in both `vercel.json` and `app/vercel.json` (grep: both files carry
  `font-src 'self' data:`).
- Chromium-local console sweep (byte-identical bundle), all 7 routes ×
  2 viewports: the ONLY console/page errors are the onrender feed
  `ERR_TUNNEL_CONNECTION_FAILED` (VM proxy; see Engines) — 2 errors on 12
  of 14 renders, 0 on mobile `/agent` and `/policy`. No font error, no
  other error anywhere. The round-3 font error's cause (CSP blocking
  `data:` fonts) is gone at the header level.
- Caveat: no live-browser console sweep was possible (Engines). The parent's
  Chrome should do one live pass; nothing in the evidence suggests it will
  find anything new.

### B2 — Stale seal tooltip: PASS

Targeted at the real seal canvas (`.rg-hero-art canvas` nth(1),
400×400 @ x839,y168 desktop):

- Hover (cell 3,3): `byte #63 · 0x53` — PASS.
- `mouse.wheel(0, 200)` with the mouse unmoved: tooltip `null` — PASS
  (the round-3 stale byte `#325 · 0xF3` is gone).
- Continuous 60-step sweep, alpha-aware pixel count (alpha > 10) sampled
  every 5th step: `[47628, 47772, 47772, 47772, 47628, 47628, 47628,
  47628, 47628, 47772, 47772, 47772]`, min 47,628 — the grid NEVER
  vanishes; tooltip seen in 6/12 samples. The user's original flicker
  (whole grid disappearing) stays fixed — PASS.
- Scrolled hover (scroll 200 px, seal still visible): `byte #126 · 0xE9`
  — PASS. A second move onto the key bow cutout cleared the tooltip, which
  is by-design blank-space clearing, not a defect.
- Touch tap (mobile 390 px, seal scrolled into view): `byte #105 · 0xBA`
  — PASS. (First attempt tapped below the viewport and saw nothing — probe
  bug, fixed by `scrollIntoViewIfNeeded`.)
- Fix present in code: capture-phase `window` scroll listener +
  IntersectionObserver clear in `SealField.tsx`.

### B3 — CLS: PASS (local)

PerformanceObserver `layout-shift` (hadRecentInput excluded), lenis ON,
full scroll-through per route, 2 runs on `/`:

| Route | Desktop 1440 | Mobile 390 |
|---|---|---|
| / | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| /app, /owner, /agent, /policy, /judges, /lab | 0.0000 each | 0.0000 each |

Gate < 0.1. Round-3 baseline was desktop 0.1556 — the fix (font preloads,
constant pill geometry, fixed-height story slots) holds locally. Live CLS
is the parent's Chrome call (WebKit cannot measure layout shift; no live
browser was available in this round).

### B4 — Throttled scroll fps: FAIL (blocking)

CDP `Emulation.setCPUThrottlingRate` 4, rAF count over 5 s while scrolling:

| Run | Mobile 390 px | Desktop 1440 px |
|---|---|---|
| 1 | **25.4** | **25.2** |
| 2 | 50.4 | 53.4 |
| 3 | 59.8 | 49.8 |
| 4 | 56.8 | 54.4 |

Gate ≥ 30. Runs 1–2 ran under peak VM load (Coldread `vite build` at ~105%
CPU, load avg 4.14 on 1.5 CPUs); runs 3–4 ran after it eased. Unthrottled
desktop baseline measured 44.3 fps while scrolling — below 60 even with no
throttle on this VM, so the page carries real main-thread cost under scroll
(Lenis + canvas rAF loops + Lattice), not only contention. The brief's rule
is explicit: if <30 is seen, it FAILS regardless of the contention caveat.
Two sub-30 runs were seen. **B4 FAILS.** Closes when ≥30 fps is measured
in a clean run AND no sub-30 run appears in the same session (or the brief's
rule is revised by the parent).

### B5 — Hash duplication: PASS

Hashes render truncated (`shortHash(hash, 8, 8)` in the marquee,
`shortHash(hash, 10, 8)` in DarkStage), so counting is by 8-char prefix
in visible text, split by inside/outside `.rg-marquee`:

- 10 known prefixes found. Marquee: 2× each (visible pill + aria-hidden
  loop copy — the allowed repeat).
- Outside the marquee: 4 hashes ×1 (DarkStage lists the first 4 claims;
  their 10-char form registers under a tail artifact, mapped back:
  `652EC112`→`77652EC1`, `261D9117`→`6B261D91`, `91D0E7F1`→`DF91D0E7`,
  `4E0CDA30`→`4D4E0CDA`), 6 hashes ×0. Max outside-marquee = 1. The
  builder's claim holds on the visible surface.
- Full 64-hex hashes appear only in link hrefs (marquee 2× each; grant
  hash 3× — 2 marquee + 1 footer re-check link). No visible-text
  duplication beyond the allowed marquee repeat.

### B6 — /owner transient overflow: GUARDED, not verified

- Local Chromium @390 px, `scrollWidth − clientWidth` sampled every 500 ms
  for 15 s: fresh load max **0 px**, SPA-nav max **0 px**. (No live-browser
  overflow check was possible — see Engines.)
- The builder could not reproduce it either. Guard is in place
  (`app/src/index.css:22 overflow-x: clip`, `:38 overflow-x: hidden`,
  commit `6c7f35d`). Mark **GUARDED-not-verified**; the parent's Chrome is
  the final call, as the brief assigns.

### B7 — Agent feed: PASS

- Direct load `/agent`: first decision card at **377 ms**, 24 cards at
  **377 ms**; sampled every 100 ms — the strings "0 decisions" and
  "Loading the signed log…" were **never observed**; final cards = 24.
- Navigation from `/` to `/agent`: 24 cards in **293 ms**, no loading text.
- The feed paints from the signed fixture in the state initializer
  (commit `ef7c3c3`); live fixture bytes are identical to local, so the
  live paint is the same path.

### B8 — Anchor clicks: PASS (local; live latency parent-confirm)

Local Chromium, desktop, lenis ON:

- `/#story` (nav "How it works", offset −140): **182 ms**, no Loading.
- `/#proof` (nav "Proof", offset −140): **159 ms**, no Loading.
- `/judges` route click: **429 ms**, no Loading.
- Gate < 3000 ms. (Round-3 live WebKit was 3.99 s / 3.58 s on the old
  handler; the new handler — delegated, `lenis.scrollTo` immediate, native
  instant fallback, commit `35b48a3` — is an order of magnitude faster
  locally. Live latency still needs the parent's Chrome.)

### B9 — e2e: ENV-BLOCKED (6/12 on this VM)

`PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173 npx playwright test
--project=chromium` on the pinned head: **6 passed / 6 failed** (49 s).
The 6 failures are all the `routes render without console errors` tests
(`/`, `/app`, `/owner`, `/agent`, `/policy`, `/lab` — `/judges` passed);
the 6 passes are mobile-overflow, agent-tamper, owner-signing,
untrusted-text, lab-broadcast. Every failure is the single error
`Failed to load resource: net::ERR_TUNNEL_CONNECTION_FAILED` for
`https://regent-monitor-api.onrender.com/feed` — the app fetches the live
feed on every route, and Chromium's egress is broken for ALL hosts on this
VM right now (proven: `example.com` also fails in Chromium while `curl`
returns 200). The feed itself is alive (`curl` 200, 6,049 bytes, valid
JSON). The builder's "12/12 green" is **not reproduced here**, but the
cause is environmental, not an app defect — so B9 is ENV-BLOCKED, neither
PASS nor FAIL. The first `playwright test` invocation also timed out
starting its own preview server (60 s, loaded VM); the suite ran only
against a manually started preview on 4173.

**Note for the builder (not blocking):** the suite asserts zero console
errors while the app fetches a live external feed on every route, so any
network blip fails 6 tests. Consider filtering the known feed URL in the
assertion or making the feed fetch not surface as a page console error.

### B10 — /api/health 503: TRUTHFUL, not a fail (with corrections)

- Live `GET /api/health` → **503**,
  `{"ok":false,"checks":[{"rest_reachable_chain_id":ok,"chain id qorechain-diana"},
  {"grants":fail,"owner address not configured"},
  {"agent_float":fail,"agent address not configured"},
  {"last_anchor"/"log_head_age"/"unlogged":fail,"log URL not configured"}]}`.
- Code read (`app/api/health.ts`): reads `UPSTREAM_REST_URL` (default
  `https://api-testnet.qore.host`), `VITE_REGENT_OWNER`/`REGENT_OWNER`,
  `VITE_REGENT_AGENT`/`REGENT_AGENT`, `VITE_REGENT_LOG_URL`/`REGENT_LOG_URL`.
  It does **not** read `UPSTREAM_RPC_URL` (that is `app/api/rpc.ts:91`) or
  `VITE_REGENT_POLICY_URL` (documented in `docs/OPERATIONS.md:54`, read by
  **no code**). The builder's claim that health "lists" all six names is
  inaccurate in attribution; the four it does read are exactly the ones
  failing live.
- Chain verification (direct REST, `api-testnet.qore.host`):
  - Grants for owner `qor1wkgs47fhavnr7kewyspj3vlx8yx34kq40guwle`: **0
    grants** — the single recorded grant expired 2026-11-29T04:53:34Z and
    is pruned. "Grant expired 29 Nov" is consistent.
  - Agent `qor1epntptf4dhcwnuqdkp3xvajtvjeq4l8gcschty` balance: **130,000
    uqor = 0.13 QOR** — the builder's "agent float 0" is **wrong** (0.13,
    still below the 1 QOR health threshold, so the check would fail either
    way — but the stated reason is factually incorrect and must be
    corrected in the builder's record).
  - So the 503 is truthful on both layers: env missing in the `-five`
    deployment (the six vars were set on the wrong-account project
    `regent-app`, `prj_HNEFkiZsgUbYU2vERUCKvpglM3CD`, per OPERATIONS.md —
    that is why `-five` has none), and the underlying state would fail too
    (0 grants, 0.13 QOR float). Configuring env on `-five` is a
    coordinator/parent action, not code.
- Side finding: live `/api/rest/cosmos/tx/v1beta1/txs/77652EC1…` **works**
  (returns the grant tx). OPERATIONS.md's claim that `/api/rest/...` 404s
  in production is **stale** — the fallback path for judges re-check is
  live too.

### B11 — Fixture-13 pays Alice: PASS

Live `/log-fixture.jsonl` (curl, byte-identical to repo): 24 rows, 4 pays —
`fixture-02` Rent 0.5, `fixture-12` Rent 0.2, `fixture-13` Rent **0.4**,
`fixture-20` Rent 0.5 — all `qor1qkuvghnu5p3aj0enclkz5t5ms5h7hj3sp93qvu`.
**0 occurrences of "alice", 0 of "hosting"** (case-insensitive). The R3
contradiction is closed.

### N1 — Legend contrast + CTAs: PASS

- Legend: solid paper pill, computed `background-color rgb(246, 244, 239)`,
  `color rgb(11, 15, 20)`, top 662 — PASS.
- Hero CTAs @1440×900: "Open the owner console" top 629 / bottom 677,
  "Try to steal it" top 629 / bottom 677 — fully above the fold, exactly
  the builder's claimed geometry — PASS. (A third match at top 23 is the
  nav CTA, not the hero.)

### N2 — Grant copy: PASS

- Landing footer: "Recorded grant: one MsgGrant · 0.1 QOR send-only ·
  expired 29 Nov 2026" + re-check link to the real tx — PASS.
- Chain tx `77652EC112CD861D11139C6D3E1F89D11DC27D712FC5021941304C05E5317B8B`
  (REST, live): **one** `MsgGrant`, `SendAuthorization`, spend limit
  100,000 uqor = **0.1 QOR**, allow-list one address, expiration
  **2026-11-29T04:53:34Z**, fee 60,000 uqor = **0.06 QOR**, code 0,
  height 10890439, timestamp 2026-11-28T04:53:35Z — every element of the
  copy verified.
- "Four powers / 5 QOR" is framed strictly as mandate-as-written
  everywhere ("One tap grants four powers — the mandate as written";
  Overview: "Four grants, expiring 17 Dec 2026 — the mandate as written.
  Recorded on chain so far: one 0.1 QOR MsgGrant, expired 29 Nov 2026.").
  The `Judges.tsx` copy change in this round ("4 of 4" → "Recorded grant:
  1 of 4 powers — send-only, 0.1 QOR, expired 29 Nov 2026") fixes the
  last wrong "4 of 4" claim — PASS.

### N3 — Story-tail alignment: PASS

- Story is 200vh; stepping scroll 0→100% of the story range: cards
  `My mandate | My mandate | My mandate | Let Regent act | Let Regent act |
  Voted as you | Voted as you | Voted as you | Refused by the chain |
  Refused by the chain | Refused by the chain` — step 4 active at story end.
- Shatter top − story bottom gap = **0 px**. Story slots = **[96, 96, 96, 96]**.
  Exact match to the builder's claim — PASS.

## Standing items (re-verified, not regressed)

- **Judges re-check 10/10 — data path VERIFIED, button-click UI ENV-BLOCKED.**
  Replicated the re-check's primary path by hand: live feed
  (`regent-monitor-api.onrender.com/feed`, curl 200) `onChainCode` vs the
  snapshot's claimed codes — **10/10 MATCH** (codes 0/0/4/5/0/2/0/4/3/0,
  heights 10890439–10890847, identical to round 3). `Judges.tsx` changed
  only one copy line since round 3 (`93eb6e3..35b48a3` diff); the re-check
  logic is untouched. The button-click run could not execute: locally the
  feed fetch tunnel-fails in Chromium and `/api/*` 404s under `vite preview`
  (no serverless runtime), so the click produced 0 matches in 60 s — both
  causes are environmental. Live button-click is the parent's Chrome.
- **/judges first-nav no hang**: route click 429 ms, no Loading — PASS.
- **Lab buttons**: 5/5 Simulate produce a visible change; "Fire the forced
  transfer" produces a visible change — PASS.
- **Mosaic**: 60-step sweep pixel-stable (B2); no shear (seal is pinned;
  scatter lives in Shatter) — PASS.
- **Footer**: real — © 2026 DEVMO, MIT licence, App links (6), Scope
  ("Regent has no contract by design"), Status line, `report an issue`
  → GitHub issues, repo link → `github.com/mohamedwael201193/regent` —
  PASS.
- **FAQ**: 5 questions, all with `▸` chevrons; click opens the first
  (`<details>` now open) — PASS.
- **Marquee**: 1 marquee, 20 pills (10 × 2 loop copies); `50E58554`
  reads **FAILED** (code 3) in both copies — honest — PASS.
- **Hero**: header `background-image: url(/hero-ridge.webp)`,
  128,362 bytes — PASS.
- **Copy**: `4,627` present on the landing; fee `0.06` on `/lab`
  ("Broadcasting for a real hash costs about 0.06 QOR"); drill keys
  honestly "not published yet" on `/lab`; **Alice 0** in live landing
  text; zero `linear-gradient` computed backgrounds anywhere on the
  landing — PASS.
- **Hero stats**: final `[4,627, 5, 0, 1]`; first sample at commit is empty
  (pre-hydration), never `0,0,0,0` — PASS.
- **Agent feed**: 24 decisions — PASS (B7).
- **Wallet decision**: zero contract-gate language in `app/src`
  (grep: `contract gate|contract enforces|ProxyPolicy|enforced by the
  contract|smart contract enforces` → 0 hits). Native authz presented as
  the enforcement everywhere ("There is no contract, no vault, no relayer
  in the trust path"; "Why no contract or vault? The chain already
  enforces the limits…"). ProxyPolicy absent. **PASS — not a finding.**
- **Docs correction (122b864)**: the correction is recorded in the commit history
  ("the auto-deploy claim is false") — in place. See also Deploy-path
  below.

## Vitest count discrepancy (standing item)

- `npm test` on the pinned head: **21/21 PASS** (13 lib + 8 api, 17.45 s).
- Round 3 reported "30/30". That was a **round-3 miscount**: the suite at
  `93eb6e3` was already 13 + 8 = 21 (verified with
  `git show 93eb6e3:app/src/lib/lib.test.ts` / `api.test.ts`). The fix-back
  agent's "21 tests (13 lib + 8 api), 21/21" is correct; the round-3 record
  is corrected here, not the builder.

## Deploy-path question (report, do not assume)

- Live serves the byte-identical bundle of head `35b48a3` (committed
  07:23:17 UTC); live `Last-Modified` 07:24:02 UTC.
- GitHub API: **0 deployments ever** on `mohamedwael201193/regent`
  (`gh api repos/.../deployments` → `[]`, checked this round). A
  GitHub-linked Vercel project reports deployments to GitHub; zero means
  **no push-triggered auto-deploy exists for this repo**.
- The deploy agent was BLOCKED at ~09:02 EET (07:02 UTC) — before the
  `35b48a3` commit — with no credential able to access the `-five` project.
- Conclusion from the evidence: the `35b48a3` deploy was a **manual/CLI
  deploy by someone with `-five` access** (OPERATIONS.md calls the live
  deploy "coordinator's deploy"). Push-triggered auto-deploy is
  contradicted by the 0-deployment record. Which credential did it — the
  parent's or the coordinator's — cannot be determined from the evidence
  here. Note the user's 08:43 EET correction ("auto-deploy works normally;
  the missing piece is the LINK"): for Regent the link still does not
  exist by the GitHub-deployments evidence, so that correction is not yet
  demonstrated for this repo.

## New notes (not blocking)

- **J2-R4-N1 — B10 builder claim correction.** "Agent float 0" is wrong:
  live balance is 0.13 QOR. The health check still fails (threshold 1 QOR),
  but the builder's record must say 0.13, not 0. Also the env-name
  attribution: health reads 4 names, not 6 (see B10).
- **J2-R4-N2 — e2e brittleness.** The suite's zero-console-error assertion
  fails 6 tests on any external-feed blip (see B9). Consider filtering the
  known feed URL.
- **J2-R4-N3 — OPERATIONS.md staleness.** (a) "/api/rest/... 404s in
  production" is false now — live `/api/rest` returns the tx. (b) The
  deploy block still says `vercel link # project regent-app` (line 48)
  while the live project is `regent-app-five` and `regent-app` is the
  squatted wrong-account project — a future agent following that line
  would link the wrong project.
- **J2-R4-N4 — Round-3 vitest miscount.** Round 3's "30/30" should read
  21/21 (see Vitest section). No builder action needed; the record is
  corrected here.

## Captures

`design/captures/round4/` — 13 PNGs + `probe-local2.json` (+ probe scripts
in `design/captures/round4/probes/`):

- `r4-d-landing-initial.png`, `r4-m-landing-initial.png`,
  `r4-d-owner-initial.png`, `r4-m-owner-initial.png` (console sweep)
- `r4-seal-hover.png`, `r4-seal-sweep-end.png`, `r4-seal-tap-mobile.png`
  (B2)
- `r4-agent-desktop.png` (B7), `r4-judges-desktop.png`,
  `r4-lab-desktop.png`
- `r4-landing-desktop-full.png`, `r4-landing-mobile-full.png` (standing)
- `r4-faq-open.png` (FAQ)
- No live-browser captures exist in this round: no live browser could load
  any page on this VM (see Engines). The local captures are of the
  byte-identical bundle.

## Verdict

**NOT SIGN-OFF** on pinned head `35b48a3`. Blocking list: **B4 only**
(throttled scroll fps — two sub-30 runs at 4× CPU, 25.4 mobile / 25.2
desktop, failing the brief's explicit rule). Everything else in the 11 + 3
passes, is truthful, or is guarded-not-verified (B6) / env-blocked with a
curl-verified substitute (B9 judges-click UI, B1/B8 live-browser halves).
Fix B4 (or have the parent revise the <30 rule), then re-verify FPS in a
clean session; the rest needs no new round except the parent's Chrome
confirms (live console, live CLS, live anchor latency, B6 overflow,
judges button-click).
