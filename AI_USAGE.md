# AI usage

Regent is both built with AI agents and an AI agent itself. This file says plainly what each part did.

## How Regent was built

- AI coding agents wrote most of the code, tests, documentation and diagrams, including the sealed-command protocol, the QoreX signer and the live test scripts that drove the real QoreX extension on production. They worked under the direction of the project owner (DEVMO), who set the scope: testnet only, real data only, strength-only documentation, and no secrets in the repository.
- Work was split by role. A builder agent made the changes, a separate reviewing agent checked each change before it was published, and a tester agent exercised the live app and listed failures. Only one agent pushed to the repository, and only after a review passed.
- Every change went in as one reviewed commit authored as DEVMO.
- The owner stays responsible for the result. The agents' claims are treated as data until checked.

## What was checked independently

- Every transaction hash in the README was read back from the chain REST API with its result code. Refusals are mined transactions with codes 4 and 5, not simulated.
- The signed decision log verifies end to end (`regent verify-log`), and each on-chain memo carries the hash of the decision it belongs to.
- Test suites run from a clean clone with `npm ci`: core, MCP and app (counts are in the README).
- Browser tests run against a production build, including the tamper test on the feed, the filter chips, the signing screen and the dry-run Lab.
- The scoped EVM window was read back from the chain after opening, and an out-of-scope EVM transfer was refused by the node. The reply is quoted in the README.
- Claims that could not be verified were removed or reworded. Examples: a lab that appeared to broadcast but did not, a feed described as re-verifying on chain when it served a recorded file, and a stale budget figure.

## What the AI agent inside Regent does and does not do

- Regent's runtime agent decides on requests (pay, stake, vote, flag) under a written policy, signs each decision, and acts only through grants the owner put on chain. The chain, not the AI, enforces the limits.
- Text from requests, proposals and files is treated as untrusted data and cannot change the rules.
- The team thread (`evidence/messages/thread.jsonl`) holds two statements signed with the owner key by the testnet operator's tooling; they restate limits already on chain and carry no new approval.
- Any owner can send the always-on agent signed commands (sealed with ML-KEM-1024 by default). Those are parsed by a fixed five-command grammar, not by a language model: free text is never turned into an action, and anything that does not parse gets one uniform refusal.
- The language model is used through Regent's MCP server (for example from Claude Code). The model never holds a key. The MCP server holds only the agent's grantee key and signs only after the policy engine passes; every model-driven decision lands in the same signed log.

## Keys

- All keys are testnet keys. No mainnet funds are used.
- Key files are encrypted (scrypt and AES-GCM) and kept outside the repository in the operator's local Regent home directory. Passphrases are read from the environment or a file outside the repository. Nothing secret is committed, printed in logs, or sent to a model.
- The agent key is a separate key with no money of its own beyond a testnet fee float. It can act only inside the owner's on-chain grants.
