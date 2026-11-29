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
The ML-DSA-87 signature is 4,627 bytes (NIST FIPS 204; explorer-verified
2026-11-29 — the build plan's 4,629 figure is corrected here).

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

## Visual world (2026-11-29) — "The Four Rings"
One world, committed, drawn from the six user references (2026-11-29 design bar).
Regent's claim: an AI agent holds an ML-DSA key with EXACTLY 4 owner-granted
permissions (pay allowlisted addresses, stake at allowlisted validators,
withdraw rewards, vote). The world that embodies it:

**Four concentric stipple rings around the key.** The Mandate Seal — the key
cut from real grant/refusal transaction bytes — sits at the centre, and four
rings radiate from it, one per permission (PAY · STAKE · CLAIM · VOTE). Every
dot in every ring is placed by a real byte: the rings are stipple/dot-art
rendered live from the recorded grant hash
`77652EC1…17B8B`, the refusal hash `DF91D0E7…EB9423` and the decision-log
entries (SHA-256 stream, deterministic — the same bytes the chain verified).
Data drawn as art, Regent's own, impossible to clone.

Why this world, and what each reference gave it:
- Ref 2 (cyan ASCII angel in targeting circles): the composition — a sacred
  figure at the centre of concentric targeting circles, code drawn as the
  figure. Regent's figure is the key, its circles are the four permissions.
- Ref 6 (stippled blue ripples, lone figure at the centre): the texture —
  stipple dots radiating outward from a single centre. Regent's ripples are
  the permissions radiating from the key; the dot density of a ring is the
  byte stream of that permission's grant.
- Ref 1 (ASCII/dot-art digit mountains on cream): the proof that data-as-art
  works on a light paper ground at huge scale, and the bar for type — HUGE,
  centred, one line carrying the claim, no clutter around it.
- Ref 3 (real dashboard over a blurred backdrop): REJECTED for the hero. The
  owner console is the product to use, not a picture to show — a screenshot
  hero would duplicate the real console and could carry no real bytes.
- Ref 4 (one cinematic image IS the argument): REJECTED as the hero. The
  skull/nun is Sentry's argument ("we see nothing"), not Regent's; a
  generated image cannot be byte-true to the mandate, and Regent's argument
  is verifiability, not mood.
- Ref 5 (pantheon + workflow dashboard): REJECTED. Timelessness is not
  Regent's claim — enforceability is. No classical backdrop, no borrowed
  grandeur.

Rules of the world (hard):
- Paper ground `#F6F4EF`, ink dots, ONE thin flat regent `#5B3DF5` ring line
  per permission boundary — purple only as a flat accent, never a gradient,
  glow or wash (brand lock above).
- Hero: full-bleed rings canvas behind huge centred type
  (`clamp(54px, 9.5vw, 108px)`), one sub-line, two buttons, the Seal at the
  centre of the rings. Nothing else in the first screen.
- Harsh review R1 (2026-11-29) corrected the layout: TWO COLUMNS on desktop
  (type left, rings + seal right) so the whole mosaic is visible above the
  fold at 1920×842; stacked and centred on phones. The seal is PINNED — no
  scroll transform on it (an earlier scroll-scatter sheared the mosaic and
  put the tooltip ~250 px from the cursor; the scatter lives in the Shatter
  section only). Hovering blank space (key cutout / outside the round disc)
  inspects nothing — no stale tooltip. A legend line under the rings names
  the four permissions and the cell-shade scale, so the rings are explained,
  not decoration.
- No generated raster imagery anywhere on the site. The previous hero
  backdrop (`hero-bg.webp`, a generated paper texture) is DELETED — the live
  data-art replaces it, and the hero is never bare because the rings + seal
  are drawn from real bytes on every load. `og.png` / `og.svg` / `seal.svg`
  are kept: they are on-palette brand assets carrying real tx hashes and the
  seal mark, not filler.
- Every other image on the site is audited against the same bar: deliberate,
  sharp, on-palette, making the product felt — anything that does not earn
  its place is deleted. No filler imagery, no stock, no second visual world.
