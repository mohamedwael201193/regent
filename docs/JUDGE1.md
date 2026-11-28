# JUDGE 1 — Jury-perspective review of REGENT

Track: QoreChain "Build Before Q-Day", Post-Quantum AI Agents.
Rubric: Works 25 / Tech 25 / PQ 20 / Originality 15 / Clarity 15. Video excluded. QCAI never enters any total. Noise band ±3 — a tie does not pass.
Bar (files 24/25): v1 scored 85 (W21/T21/PQ18/O12/C13), v2 scored **84 (W21/T20/PQ18/O12/C13), TIES −1** vs Invoice Leash 85 / Fenestella 85 (Peal Bidder 84, Leash 84). v2 lost the point because the ProxyPolicy contract was removed (Tech 21→20).
Role: try to REJECT the build as a juror would. Sign-off only when zero BLOCKING/MAJOR findings remain open (MINOR listed explicitly).

---

## ROUND 1 — 2026-11-29 ~01:30 EET (repo at `eff0ce7`)

### Repo state reviewed

- `git log --oneline`: exactly one commit, `eff0ce7 Init Regent: public repo, MIT licence`.
- Tree contents: `README.md` (5-line stub), `LICENSE`, `.gitignore` only. No `packages/`, no `app/`, no `docs/` (other than this file), no `evidence/`, no `scripts/`, no `policy/`, no `ops/`.
- Git identity check: `git log --format='%an <%ae> | %cn <%ce>' | sort -u` prints exactly one line — `DEVMO <72895329+mohamedwael201193@users.noreply.github.com>`. Trailer grep (`co-authored|claude|anthropic|assistant`) prints nothing. **PASS — identity clean at this commit.**
- Secret scan: nothing to scan yet (repo nearly empty). The `app/public/drill-keys.json` whitelist rule (plan §0.5.3) is noted for when it lands; any other private key in the repo is a BLOCKING finding.

### Independent chain checks performed by Judge 1 this round

Plan §1.2 PROVEN hashes re-verified live via `https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/<hash>` (all 4 sampled match the plan exactly):

| Tx | Plan claim | Live read-back |
|---|---|---|
| `77652EC1…B8B` | MsgGrant SendAuthorization, limit 100,000 uqor, allow_list `[qor12kk…]`, +24 h | code 0, height 10890439, granter `qor1wkgs…`, grantee `qor1epnt…`, spend_limit 100000, expiry `2026-11-29T04:53:34Z`, `PQCHybridSignature algorithm_id 1` present |
| `6B261D91…140` | Agent MsgExec MsgSend to allowed payee | code 0, height 10890452, inner MsgSend owner→`qor12kk…` 40000 uqor |
| `DF91D0E7…423` | Stranger refused | code 4, height 10890458, raw_log: `cannot send to qor1cfqy… address: unauthorized` |
| `4D4E0CDA…C35` | Over-limit refused | code 5, height 10890463, raw_log: `requested amount is more than spend limit: insufficient funds` |

Plan foundation holds: authz enforcement is real and the cited hashes are genuine. This verifies the plan, not the build — none of these txs are Regent's own (they are the Round-3 probe accounts).

Governance liveness check (same time): `GET /cosmos/gov/v1/proposals?pagination.limit=100` returns **52 proposals, latest #53 `PROPOSAL_STATUS_PASSED`; zero proposals in `VOTING_PERIOD`**. The plan (§1.2/§4.1) said #53 was open when written (28 Nov). It has since closed with no successor open. See finding J1-R1-03.

---

## Findings

### BLOCKING

**J1-R1-01 — No build exists. Nothing is scorable.**
Location: repo root (whole tree).
Nothing from the plan has landed: no Phase 0 probes (`evidence/probes.json`, `docs/PROBES.md`), no accounts/grants (P01/P02), no MCP server, no decision log, no frontend, no `evidence/claims.json`, no `scripts/reverify.mjs`, no `policy/policy.md`, no `ops/accounts.json`. Every checklist item (1–8) is open. Closes when at least Phase 0–1 artifacts land with mined hashes and Judge 1 can re-verify them. Until then no rubric line can be scored above 0.

**J1-R1-02 — Tech-point decision is unverified, and the plan's recovery claim is REJECTED.**
Location: plan §0.4 (line 57) vs file 25 §3; required artifact `docs/TECH_POINT.md` — **absent**.
File 25 is explicit: the §0.4 claim that the point "recovers elsewhere" (PQ multisig owner, on-chain reasoning, unlogged-activity detector, property tests, larger refusal campaign, keyless re-verifier) **double-counts items already in v1's Tech-21 package** and does not recover the point. The plan itself concedes the price in the same paragraph ("the external judge priced Tech at 21 *with* ProxyPolicy and 20 without") and Appendix D still lists a Tech target of "20-21" — the 21 end is ungrounded on the plan's own evidence.
What closes it (one of these, with evidence, not prose):
- (a) The contract gate is restored with **real on-chain enforcement** (a contract that actually constrains an action the chain alone would permit), mined txs included; or
- (b) Another **real enforcement primitive** is demonstrated that v1 did not already have — e.g. the PQ multisig owner (PR8) mined end-to-end with a multisig-granted exec (P16), or an AuthzLimiter refusal class the v1 package did not cover — with `docs/TECH_POINT.md` naming the primitive, the tx hashes, and why a juror should price it at +1 Tech.
A README sentence saying "no contract by design" does not earn the point. Any score or copy claiming Tech 21 without (a) or (b) is rejected.

### MAJOR

**J1-R1-03 — Works is the fragile line, and the risk is live right now (file 25, F20).**
Location: plan §4.2/§4.5; live chain state 2026-11-29 ~01:30 EET.
File 25 held Works 21 only because the measured proposal cadence (#46–#53 in five days, ~1 per 6–12 h) made a natural vote near-certain — and stated the downside explicitly: **if no natural vote lands, W20 → total 83**. As of this check there is **no open proposal** (#53 PASSED, none in VOTING_PERIOD). The watcher (Phase 5) does not exist yet, so the next 1–4 h window could open and close unrecorded. Closes when: (i) the watcher/rules daemon is running continuously with uptime evidence, AND (ii) at least one natural vote is recorded for the owner (P09, with `votes/{owner}` read-back), OR the §4.5 withdrawal text is in the README and the score is accepted at W20. A team-created proposal under §4.6 does **not** close this: it requires prior explicit owner approval in chat plus the §4.5 condition, and it is never the headline claim — Judge 1 will verify any such approval exists before counting it, and will discount it even then.

**J1-R1-04 — Originality target "12-13" in Appendix D overstates the ceiling.**
Location: plan Appendix D, Originality row ("12-13").
File 24/25 cap Originality at **12** ("authz is ordinary Cosmos", conceded twice in the plan itself; Peal Bidder, the most original agent design in the track, also scores 12). 13 would require the jury to credit the composition/on-chain reasoning as a new mechanism — the plan's own risk register (R4) puts the realistic ceiling at 12 and target at "12-13". Any README or submission copy presenting 13 as the expected score, or claiming O5/O7/O9 as mechanisms rather than composition, is rejected. Closes when README copy states 12 as the target with 13 labelled stretch-only, and O1–O9 each have their own checkable artifact (none exists yet).

### MINOR

**J1-R1-05 — Funding path in the plan references Windows-local files not present on this VM.**
Location: plan §6.3 (`D:\route\QORE\.env`, var `seed`) and §0.3 probe-copy sources (`D:\...`, `C:\Users\LOQ\...`).
Builders must record the actual funding source and amounts in `evidence/spend.json` (per the plan's own ledger rule) rather than assuming the Windows paths exist. Not scored; flagged so a missing spend ledger is not discovered at submission time. Watch item for Round 2.

**J1-R1-06 — No checklist item can yet be checked.**
Checklist status at end of Round 1: (1) Originality O1–O9 artifacts — none; (2) outside users — none, "Alice" placeholder counts as zero; (3) 1,000-refusal campaign — 0 of 1,000; (4) on-chain reasoning — no memos; (5) PQ multisig PR8 — no result, no download (no download may happen without explicit owner approval — none sought yet, correctly); (6) claims.json — absent; (7) fake-data audit — nothing to audit; (8) testnet-only/identity/secrets — identity clean, rest untestable. All carry forward to Round 2.

---

## Re-score (as a juror, of the build as it stands)

| Line | Score | Reason |
|---|---|---|
| Works | 0/25 | No actions, no payees, no votes, no campaign, no watcher. |
| Tech | 0/25 | No code, no `reverify`, no tests, no TECH_POINT decision. |
| PQ | 0/20 | No Regent accounts registered; the verified hybrid txs are Round-3 probe accounts, not Regent's. |
| Originality | 0/15 | O1–O9 have no artifacts; the combination exists only on paper. |
| Clarity | 0/15 | README is a 5-line stub; no claim table, no labels, no honest-limits box. |
| **Total** | **0/100** | **Nothing built yet. This is a statement about the repo state, not the plan.** |

Predicted score **if fully executed exactly as planned** (file 25, not Judge 1's invention): **84 (W21/T20/PQ18/O12/C13), TIES −1** vs Invoice Leash 85 / Fenestella 85. That prediction is conditional on: the natural vote landing (else W20 → 83), the Tech point staying at 20 unless J1-R1-02 is closed with a real primitive, and Originality staying at 12 (J1-R1-04).

## Verdict — Round 1: NOT SIGN-OFF

2 BLOCKING, 2 MAJOR, 2 MINOR findings open. The plan's evidence foundation (probe hashes) verifies live, which is the one positive check this round — but there is no build to judge yet. Next review when builders land Phase 0–1 work; Judge 1 will re-run `scripts/reverify.mjs`, spot-check ≥10 claims by hand via REST, and re-check the proposals feed for the next voting window.
