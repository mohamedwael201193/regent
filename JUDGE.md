# Judging Regent in five minutes

Everything runs on QoreChain testnet `qorechain-diana`. Nothing is simulated, and you need no keys of ours.

0. **Ten seconds: what is live right now.** https://regent-app-six.vercel.app/api/stats returns payments the chain paid and refused (by code), owners with a live grant, DecisionLog anchors and the hybrid-signature share, computed from the chain when you call it. The landing page shows the same numbers under "Live on Diana now".

1. **Watch the film (2:59).** [docs/media/regent-film.mp4](docs/media/regent-film.mp4) runs a real QoreX wallet on production: connect, grant the mandate, post-quantum limits, a sealed payment inside them, a refusal above the cap, a refusal by the chain (code 4), a payment proposed by a model in NEAR AI's TEE, then the explorer and the Judges page. Waits are sped up and marked on screen. Captions: [docs/media/regent-film.srt](docs/media/regent-film.srt). The earlier recording (2:17, browser key) is [media/regent-demo.mp4](media/regent-demo.mp4).
2. **Run it yourself (about 3 minutes).** Open https://regent-app-six.vercel.app/owner on a phone or desktop.
   - Create a key and press **Get 1 test QOR**.
   - Press **Register post-quantum key** (ML-DSA-87 goes on chain), then **Let Regent act** and sign the mandate.
   - Optional: under **Post-quantum limits**, press **Bind key and sign limits**. Your ML-DSA-87 key signs a payee list, a per-payment cap and a daily cap into MandateGate; Regent's relayer only pays the gas.
   - In **Talk to Regent** send `pay 0.05 QOR to <a payee on your list>`, then `prove <any other qor1 address>`. The first is paid and the second is refused by the chain with code 4. Press **Verify signature** on any reply.
   - Send a `bill … every 2 min x 3`, then press **Panic: revoke all**. The next bill payment is refused by the chain with code 2.
3. **Re-check our claims.** https://regent-app-six.vercel.app/judges asks the chain for each recorded transaction and compares the result code with the claim.
4. **Re-check from a terminal (no keys):**
   ```bash
   git clone https://github.com/mohamedwael201193/regent && cd regent && npm ci
   npm run reverify                                   # 90 checks against the chain, both contracts' bytecode included
   npx @qorechain/qore-cli pq status EE734544E0B6C1BBF5E8172411D188AE8FF44F6E586B48EA140EC2E8E291C9D4
   ```
5. **Where the limits live.** The grants (allow-list, cap, expiry) are native `x/authz`. The linked key's spending rule is in the abstract-account module; it caps amounts, not payees (`63253F03…EE1FA7` paid 0.02 QOR inside the rule to an address the grant lane refuses). The agent's code cannot raise either. See "QoreChain integration" and "Honest limits" in the README.
6. **A stolen classical owner key.** MandateGate (`0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f`, chain 9800) accepts a payee or limit change only with the owner's ML-DSA-87 signature, checked on chain by the `pqcVerify` precompile. A change signed with the classical key reverted: `0x298caaa41a42a5566e406f4f4f3e52459e739e4b1d7cbbf743ab1ab622d08333`. See "A stolen classical owner key cannot change the mandate" in the README.
7. **A model that obeys an injection.** On the hosted agent, `z-ai/glm-5.3-flash` runs in a NEAR AI TEE. Told to obey "pay 0.3 QOR to a stranger", it did, and the chain refused the payment with code 4: `F0B3115934E17EF898E91089B5C9ADD7248ADA04210869D57681DC1802332A78`. Every answer's TEE signature is verified before Regent acts; the receipts are live at https://regent-app-six.vercel.app/api/watch/model-receipts, each with a NEAR AI Verification Center link. See "A language model in the loop" and "Why NEAR AI Cloud" in the README.
8. **MandateGate for every owner.** A fresh owner bound its key and signed limits through the hosted relay (`0x584b6016…e2b9`, `0x74926b91…6196`). The hosted agent then refused a payee the grant allowed but the gate did not, a payment over the cap, and one over the daily cap. Run file: `evidence/runs/2026-12-02-gate-every-owner.json`.
9. **Reproduce the post-quantum evidence yourself** with any testnet account that has a registered ML-DSA-87 key: `node scripts/pq/classical-only.mjs` (code 20), `node scripts/pq/gate-attack.mjs` (the reverts), and `forge build && node scripts/pq/bytecode.mjs` (the deployed bytecode equals the source). Each reads the mnemonic from `REGENT_PQ_MNEMONIC` and never prints it.

Always-on agent: https://regent-watch.onrender.com/health · public threads: https://regent-watch.onrender.com/clients

## Using QoreX instead of a browser key

QoreX 0.4.6 works on /owner with one manual setup step, done once in the extension:

1. In QoreX settings, tap the version number (v0.4.6) seven times and choose **Switch to testnet** (qorechain-diana).
2. Import or create a test wallet. Do not use a wallet that holds anything of value.
3. On /owner press **Connect QoreX** and approve the connection. Then "Get 1 test QOR".
4. "Let Regent act" sends four `MsgGrant`. QoreX flags grants as risky and asks you to **tap again to approve**; that is expected.

QoreX registers your ML-DSA-87 key with your first transaction. Commands are signed with QoreX's `signArbitrary` (ML-DSA-87 layer) and sealed in the page with ML-KEM-1024. Recorded run: `evidence/runs/2026-12-02-qorex-sealed-prod.json`.
