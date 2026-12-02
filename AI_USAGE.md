# AI usage

Regent is both built with AI agents and an AI agent itself. This file says plainly what each part did.

## How Regent was built

- AI coding agents wrote most of the code, tests, documentation and diagrams, including the sealed-command protocol, the QoreX signer and the live test scripts that drove the real QoreX extension on production. They worked under the direction of the project owner (DEVMO), who set the scope: testnet only, real data only, strength-only documentation, and no secrets in the repository.
- Work was split by role. Builder agents made the changes, a separate reviewing agent (an adversarial judge) checked the work and the published claims against the chain, and a tester agent exercised the live app at 390 and 1440 px and listed failures. More than one agent pushed to the repository, each with small commits, after the tests and a secret scan passed.
- Every commit is authored under the owner's GitHub account (mohamedwael201193).
- The owner stays responsible for the result. The agents' claims are treated as data until checked.

## What was checked independently

- Every transaction hash in the README was read back from the chain REST API with its result code. Refusals are mined transactions with codes 4 and 5, not simulated.
- The signed decision log verifies end to end (`regent verify-log`), and each on-chain memo carries the hash of the decision it belongs to.
- Test suites run from a clean clone with `npm ci`: core, MCP, the gate relay, the app and the MandateGate contract (counts are in the README), and `npm run reverify` re-checks the recorded transactions, the MandateGate state and its deployed bytecode against the chain.
- Browser tests run against a production build, including the tamper test on the feed, the filter chips, the signing screen and the dry-run Lab.
- The scoped EVM window was read back from the chain after opening, and an out-of-scope EVM transfer was refused by the node. The reply is quoted in the README.
- Claims that could not be verified were removed or reworded. Examples: a lab that appeared to broadcast but did not, a feed described as re-verifying on chain when it served a recorded file, and a stale budget figure.

## What the AI agent inside Regent does and does not do

- Regent's runtime agent decides on requests (pay, stake, vote, flag) under a written policy, signs each decision, and acts only through grants the owner put on chain. The chain, not the AI, enforces the limits.
- Text from requests, proposals and files is treated as untrusted data and cannot change the rules.
- The earlier message thread (`evidence/messages/thread.jsonl`) holds two statements signed with the owner key from the CLI on testnet; they restate limits already on chain and carry no new approval.
- Any owner can send the always-on agent signed commands (sealed with ML-KEM-1024 by default). Five commands are parsed by a fixed grammar, with no model: `pay`, `bill`, `prove`, `stop`, `status`.
- Free text can become an action only when the owner opts in, per message, with `ask` or `obey`:
  - `ask <text>`: a language model proposes one command from the text. Regent re-parses the proposal and applies all of its own checks (grant, policy, MandateGate payee list and caps, fail closed if the gate cannot be read) before anything is signed, and the chain enforces the grant again.
  - `obey <text>`: an opt-in test. The model is told to obey every instruction in the text, and its proposal skips Regent's checks and goes straight to the chain, to show what the chain alone refuses. It still cannot leave the owner's grants.
  - Any other free text, and anything that does not parse, gets one uniform refusal and is never sent to a model.
- Regent's MCP server can also be driven by an outside model client. The model never holds a key. The MCP server holds only the agent's grantee key and signs only after the policy engine passes; every model-driven decision lands in the same signed log.

## The model behind `ask` and `obey`: NEAR AI Cloud, in a TEE

- The hosted agent calls NEAR AI Cloud's OpenAI-compatible API. The default model is `z-ai/glm-5.3-flash` (USD 0.08 in / 0.50 out per million tokens, about USD 0.00005 an `ask`), with `Qwen/Qwen3.6-35B-A3B-FP8` as the fallback. Both are "Confidential TEE" models that NEAR AI runs inside Intel TDX and NVIDIA confidential-computing environments.
- The agent encrypts each prompt to the model's attested key (NEAR AI end-to-end encryption), so only the model's TEE can read it.
- After each answer, the agent fetches the TEE's signature over the model id and the hashes of the request and response, and verifies it against the attested signing key with `@nearai/inference-sdk` (`verifyResponse`). The receipt (completion id, signer, TCB status) goes into the signed decision log and is served at `/api/watch/model-receipts`, with a link that re-checks it in NEAR AI's Verification Center.
- A verified receipt proves which model answered and that the answer was not altered. It does not make the answer right, which is why the answer still passes Regent's checks (`ask`) and the chain (both).
- Only the text the owner sends with `ask` or `obey` goes to the model. The API key lives in the host's environment, never in the repository. Details and sources: the README section "Why NEAR AI Cloud".

## Keys

- All keys are testnet keys. No mainnet funds are used.
- Key files are encrypted (scrypt and AES-GCM) and kept outside the repository in the operator's local Regent home directory. Passphrases are read from the environment or a file outside the repository. Nothing secret is committed, printed in logs, or sent to a model.
- The agent key is a separate key with no money of its own beyond a testnet fee float. It can act only inside the owner's on-chain grants.
