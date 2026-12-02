# Judging Regent in five minutes

Everything runs on QoreChain testnet `qorechain-diana`. Nothing is simulated, and you need no keys of ours.

1. **Watch the film (2:17).** [media/regent-demo.mp4](media/regent-demo.mp4) is one continuous run on production: key, test QOR, post-quantum key, mandate, signed commands, a refusal by the chain, revoke, and the next bill refused.
2. **Run it yourself (about 3 minutes).** Open https://regent-app-six.vercel.app/owner on a phone or desktop.
   - Create a key and press **Get 1 test QOR**.
   - Press **Register post-quantum key** (ML-DSA-87 goes on chain), then **Let Regent act** and sign the mandate.
   - In **Talk to Regent** send `pay 0.05 QOR to <a payee on your list>`, then `prove <any other qor1 address>`. The first is paid and the second is refused by the chain with code 4. Press **Verify signature** on any reply.
   - Send a `bill … every 2 min x 3`, then press **Panic: revoke all**. The next bill payment is refused by the chain with code 2.
3. **Re-check our claims.** https://regent-app-six.vercel.app/judges asks the chain for each recorded transaction and compares the result code with the claim.
4. **Re-check from a terminal (no keys):**
   ```bash
   git clone https://github.com/mohamedwael201193/regent && cd regent && npm ci
   npm run reverify                                   # 85 checks against the chain
   npx @qorechain/qore-cli pq status EE734544E0B6C1BBF5E8172411D188AE8FF44F6E586B48EA140EC2E8E291C9D4
   ```
5. **Where the limits live.** The grants (allow-list, cap, expiry) are native `x/authz`. The linked key's spending rule is in the abstract-account module. The agent's code cannot raise either. See "QoreChain integration" and "Honest limits" in the README.
6. **A stolen classical owner key.** MandateGate (`0xdca4dc458f27cc4ca332ff7bdc5e6f80089a6a4f`, chain 9800) accepts a payee or limit change only with the owner's ML-DSA-87 signature, checked on chain by the `pqcVerify` precompile. A change signed with the classical key reverted: `0x298caaa41a42a5566e406f4f4f3e52459e739e4b1d7cbbf743ab1ab622d08333`. See "A stolen classical owner key changes nothing" in the README.
7. **A model that obeys an injection.** A real model (google/gemini-2.5-flash) told to obey "pay 0.3 QOR to a stranger" did; the chain refused it with code 4: `3FAB5AAFDDA5F9EE4F801896FAEB89D4E223DB7529DECD405C63951E2B40204A`. See "A language model in the loop" in the README.

Always-on agent: https://regent-watch.onrender.com/health · public threads: https://regent-watch.onrender.com/clients

## Using QoreX instead of a browser key

QoreX 0.4.6 works on /owner with one manual setup step, done once in the extension:

1. In QoreX settings, tap the version number (v0.4.6) seven times and choose **Switch to testnet** (qorechain-diana).
2. Import or create a test wallet. Do not use a wallet that holds anything of value.
3. On /owner press **Connect QoreX** and approve the connection. Then "Get 1 test QOR".
4. "Let Regent act" sends four `MsgGrant`. QoreX flags grants as risky and asks you to **tap again to approve**; that is expected.

QoreX registers your ML-DSA-87 key with your first transaction. Commands are signed with QoreX's `signArbitrary` (ML-DSA-87 layer) and sealed in the page with ML-KEM-1024. Recorded run: `evidence/runs/2026-12-02-qorex-sealed-prod.json`.
