// GET /api/messages — the owner/agent thread, with every message verified.
//
// The thread file lives in the public repo; this function reads it, checks
// each row against the text it stores, and verifies each signature against
// the signer's registered ML-DSA-87 key on chain. Nothing is cached as a
// verdict: the answer says when it was checked. A file that cannot be read
// answers 503, never an empty list — "no messages" and "could not read" are
// different facts and the page shows them differently.
import { verifyThread, parseThread, MESSAGE_TITLE } from "./src/messages.js";

const SOURCE = "https://raw.githubusercontent.com/mohamedwael201193/regent/main/evidence/messages/thread.jsonl";
const REST = process.env.UPSTREAM_REST_URL ?? "https://api-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";
const CACHE_MS = 20_000;
const FETCH_MS = 8_000;
const VERIFY_MS = 15_000;

type Cached = { at: number; body: unknown };
let cache: Cached | null = null;

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: CORS });

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET") return json(405, { error: { code: "MethodNotAllowed", message: "GET only" } });

  if (cache && Date.now() - cache.at < CACHE_MS) return json(200, cache.body);

  let text: string;
  try {
    // Bounded: a read that stalls must answer "could not read", never hang.
    const res = await fetch(SOURCE, {
      headers: { accept: "text/plain", "user-agent": "regent-app" },
      signal: AbortSignal.timeout(FETCH_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
  } catch (err) {
    return json(503, {
      ok: false,
      error: { code: "ThreadUnavailable", message: `the thread file could not be read (${(err as Error).message})` },
    });
  }

  let rows;
  try {
    rows = parseThread(text);
  } catch (err) {
    // One JSON object per line, and no more messages than the page reads: a
    // thread that cannot be read whole is reported, never read in part.
    return json(503, {
      ok: false,
      error: { code: "ThreadMalformed", message: `the thread file could not be read as messages (${(err as Error).message})` },
    });
  }

  // The chain check is bounded too: a slow node answers as a refusal with a
  // reason, so the page never waits on it without end.
  const messages = await Promise.race([
    verifyThread(rows, REST, CHAIN_ID),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("chain check timed out")), VERIFY_MS)),
  ]).catch(() => null);
  if (messages === null) {
    return json(503, {
      ok: false,
      error: { code: "ThreadUnverified", message: `the chain did not answer the signature check within ${VERIFY_MS / 1000} seconds` },
    });
  }
  const body = {
    ok: true,
    title: MESSAGE_TITLE,
    // Who these signatures are: the two team accounts, through the team CLI.
    signers: "the owner account and the agent identity account, each signing with the ML-DSA-87 key it has registered on chain, through the team CLI",
    note: "Account signatures, not an autonomous agent reply: the agent does not yet generate or decide replies on its own.",
    chainId: CHAIN_ID,
    source: SOURCE,
    checkedAt: new Date().toISOString(),
    counts: {
      total: messages.length,
      verified: messages.filter((m) => m.verified).length,
      refused: messages.filter((m) => !m.verified).length,
    },
    messages,
  };
  cache = { at: Date.now(), body };
  return json(200, body);
}
