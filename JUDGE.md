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
   npm run reverify                                   # 76 checks against the chain
   npx @qorechain/qore-cli pq status EE734544E0B6C1BBF5E8172411D188AE8FF44F6E586B48EA140EC2E8E291C9D4
   ```
5. **Where the limits live.** The grants (allow-list, cap, expiry) are native `x/authz`. The linked key's spending rule is in the abstract-account module. The agent's code cannot raise either. See "QoreChain integration" and "Honest limits" in the README.

Always-on agent: https://regent-watch.onrender.com/health · public threads: https://regent-watch.onrender.com/clients
