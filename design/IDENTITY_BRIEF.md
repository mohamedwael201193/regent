# Identity Brief — Regent

## Core mechanism
Give your AI a mandate, not your key.

## One true object
The signed decision log entry: a hash-chained decision (`regent1:<decisionHash>|<kind>|<why>`)
whose hash rides in the memo of a hybrid-signed transaction — ML-DSA-87 + secp256k1,
4,629-byte `PQCHybridSignature`, verified by consensus (`pqc_hybrid_verify status=verified`).
The hero artefact is built from real bytes: the grant transaction hash
`77652EC112CD861D11139C6D3E1F89D11DC27D712FC5021941304C05E5317B8B` and the refusal
transaction hash `DF91D0E7F1C373C7F18192C2150A0A78572EA1CF906DF4C258C83278D9EB9423`
(Recorded, Diana testnet). Every cell of the hero seal is one byte of those hashes;
hovering a cell shows its exact byte offset and hex. Nothing decorative is invented.

## Audiences & jobs
1. First-time visitor → understand in 5 s that the agent cannot pay a stranger even
   if its key is stolen, and try the refusal in `/lab`.
2. Evaluator / judge → re-check any claim with one click (`/judges` re-check button,
   same logic as `scripts/reverify.mjs`) or one command (`node scripts/reverify.mjs`).
3. Returning owner → jump straight to `/owner`, unlock the key vault, renew or
   panic-revoke the mandate.

## Existing brand lock (from the build plan §4.5, never guessed)
- Ground / surface: paper `#F6F4EF` / white `#FFFFFF`
- Contrast dark stage: ink `#0B0F14`
- Primary accent (< 10% of viewport, flat only): regent `#5B3DF5`
- Ok: `#1F9D6B` · Refused: `#D6453D` · Warn: `#C98A12`
- Fonts: Inter (display/body) / JetBrains Mono (hashes, CLI, addresses, figures)
- The plan's purple accent conflicts with the design skill's hard ban on
  purple-blue gradients: purple is used ONLY as a small flat accent
  (buttons, dots, active states), NEVER as a gradient, glow, or background wash.

## One signature interaction
The Mandate Seal: a square seal of cells, each one byte of the real grant/refusal
hashes, with a key silhouette cut from its centre. Hover inspects a byte's hex;
scrolling scatters the cells (shatter) while the refusal card — "Refused by the
chain" in refused red — holds steady beside it. The seal IS the mandate: the same
bytes the chain verified.

## Visual language (own identity, not Pocket Drop's)
- Pocket Drop's language: green pocket / hexagon, drop silhouette, emerald.
  Regent keeps the same ease (paper ground, hairline rules, tabular numerals,
  morphing pill nav, pinned story) and a DIFFERENT identity: the mandate document
  and the seal. Motifs: the seal, the grant sentence ("Regent may…"), the red
  refusal card, the hash-chained log line. No hexagon, no drop, no green hero.
- Cards carry a left status bar (ok green / refused red / warn amber), never
  glassmorphism, never a 3-card grid.
- Every number carries a LIVE / RECORDED / ILLUSTRATION / SNAPSHOT tag.
  `snapshot.json` (committed, captured from the plan's recorded proofs) paints
  first; live chain reads upgrade tags to LIVE in place. Never 0 / NaN / spinner.

## Signature sections (landing, 8)
1. Artefact hero — Mandate Seal + "Give your AI a mandate, not your key."
2. Live big-number strip — 4,629 B signature · 5 QOR payment budget ·
   0 QOR reachable by a stranger · 4 grants (all RECORDED).
3. Pinned story — Let Regent act → agent votes / pays → refused → revoke.
4. Shatter — classical-only key shatters; the hybrid mandate holds.
5. Dark stage — live decision-log terminal + SVG stroke-draw grant→exec→memo.
6. Dual marquee — real tx hashes, both directions, clickable to the explorer.
7. Checklist + CLI receipt — judge verification steps with self-drawing checks.
8. Spec matrix + FAQ + expanding CTA.

## App shell
Desktop sidebar (256px / 76px rail) · mobile bottom tab bar (Owner, Agent,
Policy, Judges, Lab) · `/app` overview with a 3-step StartHere card.
Owner key vault: WebCrypto PBKDF2 (600k) + AES-GCM in IndexedDB, 15-minute
in-memory unlock, never localStorage, never in any request body.
