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
