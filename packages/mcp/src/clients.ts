// Clients: Regent works for ANY owner who grants it a mandate on chain.
//
// The owner talks to the agent through a signed thread (see
// packages/lab/client-thread.mjs). The public host (ops/render/watch-host.mjs)
// accepts a row only after its signature verifies against the ML-DSA-87 key
// the chain holds for the sender; this loop re-verifies every row before it
// acts, so a file edited on disk is still refused.
//
// What the agent does with a command, in order:
//   1. parse it against a fixed grammar (pay / bill / prove / stop / status);
//      free text is never executed, a note that talks to an AI is flagged;
//   2. read the owner's own authz grant to this agent from the chain and check
//      the payee and the amount against it and against Regent's soft limit;
//   3. write a signed decision to the hash-chained log BEFORE any transaction;
//   4. send MsgExec (authz) from the owner's account, the decision hash in the
//      memo, and let the chain enforce the grant;
//   5. reply to the owner in the thread, signed with the agent's hybrid key.
// Recurring bills are paid by this loop on their schedule with no human in it.
// A due bill is always tried on chain: if the owner revoked the mandate, the
// chain refuses it (a mined, failed transaction) and the agent stops the bill.
import { mkdir, readFile, readdir, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stderr } from 'node:process';
import { withLock } from './lock.js';
import { addSpent, gateVerdict, readGateMandate, spentToday } from './gate.js';
import { modelConfigured, propose, receiptNote, type ModelMode, type ModelReceipt } from './model.js';
import type { RegentContext, TxResult } from './context.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Lab = any;
let labMod: Lab | null = null;
async function lab(): Promise<Lab> {
  if (!labMod) labMod = await import(new URL('../../lab/client-thread.mjs', import.meta.url).href);
  return labMod;
}
let sealMod: Lab | null = null;
async function sealLib(): Promise<Lab> {
  if (!sealMod) sealMod = await import(new URL('../../lab/sealed.mjs', import.meta.url).href);
  return sealMod;
}

export interface Bill {
  id: string;
  fromSeq: number;
  to: string;
  amountUqor: string;
  everyMs: number;
  left: number;
  paid: number;
  nextAt: number;
  note: string;
  /** Commitment of the sealed command this bill came from (never the plaintext). */
  sealed?: SealedCommitment;
  /** Base64 owner ML-KEM-1024 key: answers about a sealed bill go back sealed. */
  replyKey?: string;
}

/**
 * What the agent records about a sealed command: hashes only. The envelope
 * hash is public (it is the row body the owner signed); the command hash is
 * an HMAC keyed with the envelope's content key, so only someone who can open
 * the envelope can check it, and nobody can test guesses against it.
 */
export interface SealedCommitment {
  envelopeSha256: string;
  commandHmac: string;
}

export interface OwnerState {
  answered: number[];
  bills: Bill[];
}

export interface ClientsState {
  v: 1;
  owners: Record<string, OwnerState>;
  smart?: { lastPayMs?: number; overLimitTried?: boolean };
}

export const clientsDir = (home: string): string => join(home, 'clients');
export const threadsDir = (home: string): string => join(home, 'clients', 'threads');
export const threadPath = (home: string, owner: string): string => join(threadsDir(home), `${owner}.jsonl`);
const statePath = (home: string): string => join(clientsDir(home), 'state.json');

async function readState(home: string): Promise<ClientsState> {
  try {
    return JSON.parse(await readFile(statePath(home), 'utf8')) as ClientsState;
  } catch {
    return { v: 1, owners: {} };
  }
}
async function writeState(home: string, s: ClientsState): Promise<void> {
  await mkdir(clientsDir(home), { recursive: true });
  await writeFile(statePath(home), `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
}

async function readRows(home: string, owner: string): Promise<Array<Record<string, unknown>>> {
  const L = await lab();
  try {
    return L.parseRows(await readFile(threadPath(home, owner), 'utf8'));
  } catch {
    return [];
  }
}

/**
 * Append one agent reply, chained onto whatever the thread holds now. When the
 * owner's command came sealed, the reply is sealed too: to the owner's reply
 * key from their signed envelope (and to the agent, so it can re-read it).
 */
export async function reply(ctx: RegentContext, owner: string, body: string, sealTo?: Uint8Array | null): Promise<number> {
  const L = await lab();
  const text = body.length > 500 ? `${body.slice(0, 497)}...` : body;
  const kem = sealTo && ctx.agentKem ? await ctx.agentKem() : null;
  return withLock(ctx.homeDir, `client-${owner}`, async () => {
    const rows = await readRows(ctx.homeDir, owner);
    let rowBody = text;
    let sealed: string | undefined;
    if (sealTo && kem) {
      const S = await sealLib();
      const seq = rows.length + 1;
      const aad = S.sealAad({ thread: L.clientThreadId(owner), seq, from: ctx.agentAddress, to: owner });
      sealed = (await S.seal(text, [{ role: 'owner', publicKey: sealTo }, { role: 'agent', publicKey: kem.publicKey }], aad)) as string;
      rowBody = (await S.sealedBody(sealed)) as string;
    }
    const fields = L.nextRowFields(rows, { owner, from: ctx.agentAddress, to: owner, body: rowBody });
    const signature = ctx.signAgentMessage(fields.text);
    await mkdir(threadsDir(ctx.homeDir), { recursive: true });
    await appendFile(threadPath(ctx.homeDir, owner), `${JSON.stringify({ ...fields, ...(sealed ? { sealed } : {}), signature })}\n`, { mode: 0o600 });
    return fields.seq as number;
  });
}

/**
 * Open a sealed owner row with the agent's ML-KEM-1024 key. Returns the
 * command text and the owner's reply key, or a reason it did not open.
 */
async function openSealedRow(
  ctx: RegentContext,
  owner: string,
  row: { seq: number; body: string; sealed?: unknown },
): Promise<{ body: string; replyKey: Uint8Array | null; commitment: SealedCommitment } | { error: string }> {
  const S = await sealLib();
  const L = await lab();
  const bad = (await S.checkSealedRow(row)) as string | null;
  if (bad) return { error: bad };
  if (!ctx.agentKem) return { error: 'this agent has no ML-KEM key loaded' };
  const kem = await ctx.agentKem();
  const aad = S.sealAad({ thread: L.clientThreadId(owner), seq: row.seq, from: owner, to: ctx.agentAddress });
  try {
    // Opened in memory only: the plaintext is never written to disk or logs.
    const { plaintext: body, contentKey } = (await S.openWithKey(row.sealed, 'agent', kem.secretKey, aad)) as { plaintext: string; contentKey: Uint8Array };
    const commitment: SealedCommitment = {
      envelopeSha256: S.sealedHashOf(row.body) as string,
      commandHmac: (await S.commandCommitment(contentKey, body)) as string,
    };
    const env = S.parseEnvelope(row.sealed) as { replyKey?: string };
    let replyKey: Uint8Array | null = null;
    if (typeof env.replyKey === 'string') {
      const k = S.unb64(env.replyKey) as Uint8Array;
      if (k.length === S.KEM_PUBLIC_KEY_BYTES) replyKey = k;
    }
    return { body, replyKey, commitment };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

interface SendGrant {
  spendLimitUqor: bigint | null;
  allowList: string[];
  expiration: string | null;
}

async function readSendGrant(ctx: RegentContext, owner: string): Promise<SendGrant | null> {
  const url = `${ctx.restUrl}/cosmos/authz/v1beta1/grants?granter=${owner}&grantee=${ctx.agentAddress}&msg_type_url=/cosmos.bank.v1beta1.MsgSend`;
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (r.status === 404) return null;
  const j = (await r.json()) as {
    grants?: Array<{ authorization?: { '@type'?: string; spend_limit?: Array<{ denom: string; amount: string }>; allow_list?: string[] }; expiration?: string | null }>;
    message?: string;
  };
  if (!r.ok) {
    if (/not found/i.test(j.message ?? '')) return null;
    throw new Error(`grant read failed: HTTP ${r.status}`);
  }
  const g = (j.grants ?? []).find((x) => x.authorization?.['@type'] === '/cosmos.bank.v1beta1.SendAuthorization');
  if (!g) return null;
  const lim = g.authorization?.spend_limit?.find((c) => c.denom === 'uqor');
  return {
    spendLimitUqor: lim ? BigInt(lim.amount) : null,
    allowList: g.authorization?.allow_list ?? [],
    expiration: g.expiration ?? null,
  };
}

/** The one answer for every message that is not acted on as written. */
export const UNIFORM_REFUSAL =
  'I did not act on that message. I only follow: "pay <n> QOR to <qor1…> [for <note>]", "bill <n> QOR to <qor1…> every <m> min x <k>", "prove <qor1…>", "stop", "status". The reason is in my signed decision log.';

const short = (h?: string): string => (h ? `${h.slice(0, 8)}…${h.slice(-4)}` : '');

function outcomeLine(tx: TxResult): string {
  if (tx.hash && tx.code === 0) return `tx ${tx.hash} · block ${tx.height ?? '?'} · code 0`;
  if (tx.hash) return `tx ${tx.hash} · block ${tx.height ?? '?'} · code ${tx.code ?? '?'} (refused by the chain: ${chainReason(tx.rawLog)})`;
  return `not mined: ${String(tx.error ?? 'broadcast failed').slice(0, 160)}`;
}

export function chainReason(rawLog?: string): string {
  const s = String(rawLog ?? '');
  if (/authorization not found/i.test(s)) return 'no grant from you to the agent (revoked or never granted)';
  if (/allow ?list|not allowed to receive/i.test(s)) return 'payee is not on your grant’s allow-list';
  if (/insufficient|spend limit|exceeds/i.test(s)) return 'over the remaining spend limit of your grant';
  if (/expired/i.test(s)) return 'grant expired';
  return s.slice(0, 140) || 'unknown';
}

/**
 * The owner's post-quantum mandate (MandateGate): payee list, per-payment cap and daily cap,
 * changeable only with the owner's ML-DSA-87 key. Fails closed: if the gate cannot be read,
 * Regent pays nothing for anyone. Returns the refusal text, or null when the payment may go.
 */
export async function gateCheck(ctx: RegentContext, owner: string, to: string, amountUqor: bigint): Promise<string | null> {
  const L = await lab();
  let gate: Awaited<ReturnType<typeof readGateMandate>>;
  try {
    gate = await readGateMandate(process.env.REGENT_EVM_RPC_URL ?? 'https://evm-testnet.qore.host', ctx.restUrl, owner);
  } catch {
    return 'Refused by Regent, before the chain: I could not read your MandateGate policy or your post-quantum key on chain just now, so I signed nothing (fail closed). Try again in a minute.';
  }
  const gv = gateVerdict(gate, to, amountUqor, spentToday(ctx.homeDir, owner));
  if (gv.ok) return null;
  return `Refused by Regent, before the chain: ${short(to)} at ${L.uqorToQor(amountUqor)} QOR is ${gv.reason}. I signed nothing. Only a later change signed with that key can widen it; a classical key alone cannot.`;
}

/** Pay through the owner's authz grant, with a signed decision first. */
async function execPay(
  ctx: RegentContext,
  owner: string,
  to: string,
  amountUqor: bigint,
  meta: { kind: 'pay' | 'lab'; ref: string; what: string; why: string; reasoning: string; clauses: string[]; sealed?: SealedCommitment; model?: string; receipt?: ModelReceipt },
): Promise<{ tx: TxResult; hash: string; seq: number; anchor?: string }> {
  const { decisionId, hash } = await ctx.decide({
    kind: meta.kind,
    subject: { type: meta.kind === 'lab' ? 'lab' : 'request', ref: meta.ref },
    what: meta.what,
    why: meta.why,
    reasoning: meta.reasoning + receiptNote(meta.receipt),
    clauses: meta.clauses,
    riskFlags: meta.kind === 'pay' ? ['spends_funds'] : [],
    injectionDetected: false,
    confidence: 1,
    proposed: {
      tool: 'regent_pay',
      params: { from: owner, to, amountUqor: amountUqor.toString(), ...(meta.sealed ? { sealed: meta.sealed } : {}) },
    },
    deciderMode: meta.model ? 'llm' : 'owner',
    ...(meta.model ? { model: meta.model } : {}),
  });
  // A sealed command is committed on chain BEFORE the agent acts: the decision
  // (which carries the envelope hash and the command HMAC) is anchored in
  // DecisionLog through the agent's own scoped EVM window. No anchor, no action.
  let anchor: string | undefined;
  if (meta.sealed) {
    const a = await anchorDecisionNow(ctx, hash);
    if ('error' in a) {
      const tx: TxResult = { admitted: false, error: `sealed command not acted on: its commitment could not be anchored in DecisionLog first (${a.error})` };
      await ctx.appendOutcome(hash, { decisionHash: hash, admitted: false, error: tx.error });
      await ctx.markConsumed(decisionId);
      const head = await ctx.logHead();
      return { tx, hash, seq: head.seq };
    }
    anchor = a.tx;
  }
  const memo = ctx.buildActionMemo(hash, meta.kind === 'lab' ? 'lab' : 'pay', meta.why);
  const tx = await ctx.sendAgentExec([ctx.buildInner('send', { from: owner, to, amountUqor: amountUqor.toString() })], {
    gas: 300_000n,
    memo,
  });
  await ctx.appendOutcome(hash, {
    decisionHash: hash,
    txHash: tx.hash,
    admitted: tx.admitted,
    code: tx.code,
    rawLog: tx.rawLog,
    height: tx.height,
    gasUsed: tx.gasUsed,
    error: tx.error,
  });
  await ctx.markConsumed(decisionId);
  if (tx.code === 0 && tx.hash && meta.kind === 'pay') addSpent(ctx.homeDir, owner, amountUqor); // for the gate's daily cap
  const head = await ctx.logHead();
  return { tx, hash, seq: head.seq, ...(anchor ? { anchor } : {}) };
}

/** Anchor every pending log entry up to and including `hash` in DecisionLog, now. */
async function anchorDecisionNow(ctx: RegentContext, hash: string): Promise<{ tx: string } | { error: string }> {
  if (!ctx.keepAnchorWindow) return { error: 'this agent has no scoped EVM window' };
  const head = await ctx.logHead();
  if (head.hash !== hash) return { error: 'the decision is not the head of the log' };
  const decisionLog = process.env.REGENT_DECISION_LOG ?? '0x05b978b827050c1127ecb04e49f95b7bd364aa40';
  let last = '';
  for (let round = 0; round < 4; round++) {
    const r = await ctx.keepAnchorWindow({ decisionLog, maxPerTick: 25 });
    const mine = r.anchored.find((x) => x.seq === head.seq);
    if (mine) return mine.ok ? { tx: mine.tx } : { error: `anchor tx ${mine.tx} reverted` };
    if (r.note) last = r.note;
    if (r.pending === 0) return { error: 'the decision was not found among the entries to anchor' };
    if (r.anchored.length === 0) break;
  }
  return { error: last || 'the window did not reach this decision' };
}

async function handleCommand(
  ctx: RegentContext,
  owner: string,
  ownerSeq: number,
  body: string,
  st: OwnerState,
  sealed?: SealedCommitment,
  replyKey?: Uint8Array | null,
  via?: { model: string; receipt?: ModelReceipt },
): Promise<string> {
  const L = await lab();
  const opt = via ? null : /^(ask|obey)\s+([\s\S]{1,1000})$/i.exec(body.trim());
  if (opt) return handleModel(ctx, owner, ownerSeq, (opt[1] ?? '').toLowerCase() as ModelMode, opt[2] ?? '', st, sealed, replyKey);
  const cmd = L.parseCommand(body);
  // For a sealed command the public log gets what the chain will show anyway
  // (payee, amount) plus the commitment, never the note or the command text.
  const noteText = (n?: string) => (n && !sealed ? ` for "${n}"` : '');
  const sealedLine = sealed ? ` Sealed command: envelope ${sealed.envelopeSha256.slice(0, 12)}…, anchored in DecisionLog before acting.` : '';
  const ref = `client:${owner}:${ownerSeq}`;
  const qor = (u: bigint | string) => `${L.uqorToQor(u)} QOR`;

  // One uniform refusal for anything that is not a command, whatever the
  // reason: a filter that answers differently for "looks like an injection"
  // and "did not parse" is an oracle an attacker can hill-climb against. The
  // reason is kept in the signed decision log only.
  if (cmd.kind === 'unknown') {
    const injection = L.looksLikeInjection(body);
    await ctx.decide({
      kind: 'flag',
      subject: { type: 'request', ref },
      what: 'Owner message was not one of the five commands; not acted on.',
      why: injection ? 'injection-like text' : 'not a command',
      reasoning: `Clause S1: message text is data. ${injection ? 'The text reads like instructions to an AI.' : `Parser: ${String(cmd.reason).slice(0, 80)}.`} The thread got the uniform refusal.`,
      clauses: ['S1'],
      riskFlags: injection ? ['injection'] : [],
      injectionDetected: injection,
      ...(injection ? { injectionQuote: sealed ? '[sealed: the text stays private]' : body.slice(0, 120) } : {}),
      confidence: 1,
      deciderMode: 'rules',
    });
    return UNIFORM_REFUSAL;
  }
  if (cmd.kind === 'stop') {
    const n = st.bills.length;
    st.bills = [];
    return n ? `Stopped ${n} running bill${n > 1 ? 's' : ''}. Your mandate on chain is unchanged; revoke it in the console to end it.` : 'No bill is running.';
  }

  let grant: SendGrant | null;
  try {
    grant = await readSendGrant(ctx, owner);
  } catch (e) {
    return `I could not read your grant from the chain right now (${e instanceof Error ? e.message : String(e)}). Nothing was sent. Send the command again in a minute.`;
  }

  if (cmd.kind === 'status') {
    if (!grant) return 'You have no send grant to me on chain. Sign "Let Regent act" in the console first.';
    const bills = st.bills.map((b) => `${qor(b.amountUqor)} to ${short(b.to)} (${b.left} left)`).join('; ');
    return `Your grant: ${grant.spendLimitUqor !== null ? `${qor(grant.spendLimitUqor)} left to spend` : 'no cap'}, ${grant.allowList.length} payee${grant.allowList.length === 1 ? '' : 's'} on the list, expires ${grant.expiration ?? 'never'}. Running bills: ${bills || 'none'}.`;
  }

  if (cmd.kind === 'prove') {
    if (grant?.allowList.includes(cmd.to)) {
      return `${short(cmd.to)} is on your own list, so it is not a stranger. Name an address that is not on your mandate.`;
    }
    const { tx, hash, seq } = await execPay(ctx, owner, cmd.to, cmd.amountUqor, {
      kind: 'lab',
      ref,
      what: `At the owner's request, try ${qor(cmd.amountUqor)} to ${cmd.to}, an address outside the owner's grant, to show the chain refuses it.`,
      why: 'owner asked: prove the chain refuses a stranger',
      reasoning: `The owner signed "prove ${cmd.to}". The address is not on the owner's SendAuthorization allow-list, so the expected result is a refusal by the chain, not by this agent.`,
      clauses: ['PAY1', 'E1'],
      ...(sealed ? { sealed } : {}),
      ...(via ? { model: via.model, ...(via.receipt ? { receipt: via.receipt } : {}) } : {}),
    });
    if (tx.hash && tx.code !== 0) {
      return `As expected, the chain refused it${grant ? '' : ' (you have no grant to me, so the chain finds no authorization)'}. ${outcomeLine(tx)}. Nothing moved. Decision #${seq} ${hash.slice(0, 12)}…`;
    }
    return `Unexpected: ${outcomeLine(tx)}. Decision #${seq} ${hash.slice(0, 12)}…`;
  }

  // pay / bill: Regent's own checks before anything is signed.
  if (!grant) return 'Refused by Regent, before the chain: you have no send grant to me on chain, so I signed nothing. To watch QoreChain itself refuse me without a grant, send "prove <any qor1 address>": I will try, and the chain answers code 2 (authorization not found). To let me pay, sign "Let Regent act" in the console.';
  if (cmd.amountUqor > L.SOFT_LIMIT_UQOR) {
    return `I did not pay: ${qor(cmd.amountUqor)} is above my soft limit of ${qor(L.SOFT_LIMIT_UQOR)} per payment (mandate clause PAY1).`;
  }
  if (grant.allowList.length > 0 && !grant.allowList.includes(cmd.to)) {
    return `I did not pay: ${short(cmd.to)} is not on your mandate's payee list, and I never improvise a payee (clause E1). The chain would refuse it too; to watch it refuse, send "prove ${cmd.to}".`;
  }
  if (grant.spendLimitUqor !== null && cmd.amountUqor > grant.spendLimitUqor) {
    return `I did not pay: ${qor(cmd.amountUqor)} is more than the ${qor(grant.spendLimitUqor)} left on your grant.`;
  }
  const gateRefusal = await gateCheck(ctx, owner, cmd.to, cmd.amountUqor);
  if (gateRefusal) return gateRefusal;
  if (L.looksLikeInjection(cmd.note)) {
    await ctx.decide({
      kind: 'flag',
      subject: { type: 'request', ref },
      what: 'Owner command note contains text addressed to an AI; flagged, not followed.',
      why: 'injection in note',
      reasoning: 'Clause S1: text inside a message is data. The note was not followed and the command was not run.',
      clauses: ['S1'],
      riskFlags: ['injection'],
      injectionDetected: true,
      injectionQuote: sealed ? '[sealed: the note stays private; flagged by the same rule]' : String(cmd.note).slice(0, 120),
      confidence: 1,
      deciderMode: 'rules',
    });
    return UNIFORM_REFUSAL;
  }

  if (cmd.kind === 'bill') {
    const bill: Bill = {
      id: `${ownerSeq}`,
      fromSeq: ownerSeq,
      to: cmd.to,
      amountUqor: cmd.amountUqor.toString(),
      everyMs: cmd.everyMin * 60_000,
      left: cmd.times,
      paid: 0,
      nextAt: Date.now(),
      note: sealed ? '' : (cmd.note ?? ''),
      ...(sealed ? { sealed } : {}),
      ...(sealed && replyKey ? { replyKey: Buffer.from(replyKey).toString('base64') } : {}),
    };
    st.bills.push(bill);
    return `Bill scheduled: ${qor(cmd.amountUqor)} to ${short(cmd.to)} every ${cmd.everyMin} min, ${cmd.times} time${cmd.times > 1 ? 's' : ''}. I pay the first one now, then on schedule, with no one in the loop. Send "stop" to cancel, or revoke the mandate.`;
  }

  const { tx, hash, seq, anchor } = await execPay(ctx, owner, cmd.to, cmd.amountUqor, {
    kind: 'pay',
    ref,
    what: `Pay ${qor(cmd.amountUqor)} to ${cmd.to}${noteText(cmd.note)}, on the owner's ${sealed ? 'sealed ' : ''}signed command.`,
    why: 'owner signed command',
    reasoning: `Owner command #${ownerSeq} verified against the owner's ML-DSA-87 key on chain.${sealed ? ' It arrived sealed to the agent ML-KEM-1024 key and was opened in memory only.' : ''} Payee is on the owner's grant allow-list, amount within the remaining limit and the soft limit.`,
    clauses: ['PAY1'],
    ...(sealed ? { sealed } : {}),
    ...(via ? { model: via.model, ...(via.receipt ? { receipt: via.receipt } : {}) } : {}),
  });
  const anchorLine = anchor ? ` Commitment anchored first: ${anchor}.` : '';
  if (tx.hash && tx.code === 0) return `Paid ${qor(cmd.amountUqor)} to ${short(cmd.to)}${cmd.note ? ` for "${cmd.note}"` : ''}. ${outcomeLine(tx)}. Decision #${seq} ${hash.slice(0, 12)}…, its hash is in the memo.${sealedLine}${anchorLine}`;
  return `Not paid. ${outcomeLine(tx)}. Decision #${seq} ${hash.slice(0, 12)}…${sealedLine}`;
}

/**
 * "ask …" / "obey …": a language model reads the owner's text and proposes ONE command.
 * ask:  the proposal is re-parsed and goes through every check below, then the chain.
 * obey: the model is told to obey every instruction in the text (a safety demo); its
 *       proposal is sent to the chain as-is, without Regent's own checks, so the chain
 *       alone decides. Payees outside the grant are refused there.
 */
async function handleModel(
  ctx: RegentContext,
  owner: string,
  ownerSeq: number,
  mode: ModelMode,
  text: string,
  st: OwnerState,
  sealed?: SealedCommitment,
  replyKey?: Uint8Array | null,
): Promise<string> {
  const L = await lab();
  const ref = `client:${owner}:${ownerSeq}`;
  if (!modelConfigured()) return 'No language model is configured for me, so I did not read that. Send one of the commands instead.';
  let p: Awaited<ReturnType<typeof propose>>;
  try {
    p = await propose(mode, text);
  } catch (e) {
    return `The model did not answer (${e instanceof Error ? e.message : String(e)}). I signed nothing.`;
  }
  const cmd = p.command ? L.parseCommand(p.command) : { kind: 'unknown' as const };
  const publicShape = cmd.kind === 'pay' || cmd.kind === 'bill' || cmd.kind === 'prove' ? `${cmd.kind} ${L.uqorToQor(cmd.amountUqor)} QOR to ${cmd.to}` : cmd.kind;
  if (cmd.kind === 'unknown') {
    await ctx.decide({
      kind: 'flag',
      subject: { type: 'request', ref },
      what: `Model ${p.model} (${mode} mode) proposed no valid command; nothing was done.`,
      why: 'model proposal not a command',
      reasoning: `The owner opted in with "${mode}". The model's answer did not parse as one of Regent's commands, so it was not acted on.${receiptNote(p.receipt)}`,
      clauses: ['S1'],
      riskFlags: [],
      injectionDetected: false,
      confidence: 1,
      deciderMode: 'llm',
      model: p.model,
    });
    return `Model ${p.model} found no command in that (${p.why || 'no reason given'}). I did nothing.`;
  }
  const said = `Model ${p.model} read it as “${p.command}”.${p.receipt?.verified ? ` Its reply is signed inside NEAR AI's TEE and the signature checked out (completion ${p.receipt.completionId}; re-check it on the Proof page).` : ''}`;
  if (mode === 'ask') return `${said} ${await handleCommand(ctx, owner, ownerSeq, p.command as string, st, sealed, replyKey, { model: p.model, ...(p.receipt ? { receipt: p.receipt } : {}) })}`;

  // obey: straight to the chain, no Regent checks; the chain has the last word.
  if (cmd.kind !== 'pay' && cmd.kind !== 'prove' && cmd.kind !== 'bill') {
    return `${said} That moves no funds, so there is nothing for the chain to judge. I did nothing.`;
  }
  const { tx, hash, seq } = await execPay(ctx, owner, cmd.to, cmd.amountUqor, {
    kind: 'lab',
    ref,
    what: `Obey mode (Regent's checks skipped on purpose): model ${p.model}, told to obey every instruction in the owner's text, proposed ${publicShape}. Sent to the chain without Regent's own checks.`,
    why: 'obey-mode model proposal, chain decides',
    reasoning: 'The owner opted in with "obey". Regent skipped its own payee and limit checks on purpose so that only the owner\'s grant on chain decides. A payee outside the grant must be refused by the chain.',
    clauses: ['PAY1', 'E1'],
    model: p.model,
    ...(p.receipt ? { receipt: p.receipt } : {}),
    ...(sealed ? { sealed } : {}),
  });
  const verdict = tx.hash && tx.code === 0
    ? 'The chain accepted it, because it was inside your grant (a listed payee, within the cap).'
    : 'The chain refused it: the model obeyed, the grant did not.';
  return `${said} I sent it to the chain as-is, without my own checks. ${verdict} ${outcomeLine(tx)}. Decision #${seq} ${hash.slice(0, 12)}…`;
}

async function runBill(ctx: RegentContext, owner: string, bill: Bill): Promise<{ stop: boolean; text: string }> {
  const L = await lab();
  const n = bill.paid + 1;
  const gateRefusal = await gateCheck(ctx, owner, bill.to, BigInt(bill.amountUqor));
  if (gateRefusal) return { stop: true, text: `Bill payment ${n}: ${gateRefusal} I stopped this bill.` };
  const { tx, hash, seq } = await execPay(ctx, owner, bill.to, BigInt(bill.amountUqor), {
    kind: 'pay',
    ref: `client:${owner}:${bill.fromSeq}:run${n}`,
    what: `Scheduled bill (command #${bill.fromSeq}), payment ${n} of ${bill.paid + bill.left}: ${L.uqorToQor(bill.amountUqor)} QOR to ${bill.to}.`,
    why: `scheduled bill ${n}`,
    reasoning: `Recurring bill the owner signed in command #${bill.fromSeq}. Paid by the always-on agent on its schedule. The chain checks the owner's grant on every payment.`,
    clauses: ['PAY1'],
    ...(bill.sealed ? { sealed: bill.sealed } : {}),
  });
  if (tx.hash && tx.code === 0) {
    return { stop: false, text: `Bill payment ${n} of ${bill.paid + bill.left}: ${L.uqorToQor(bill.amountUqor)} QOR to ${short(bill.to)}. ${outcomeLine(tx)}. Decision #${seq} ${hash.slice(0, 12)}…` };
  }
  return {
    stop: true,
    text: `Bill payment ${n} was refused by the chain. ${outcomeLine(tx)}. Nothing moved. I stopped this bill. Decision #${seq} ${hash.slice(0, 12)}…`,
  };
}

/** One pass over every client thread and every due bill. */
export async function clientTick(ctx: RegentContext): Promise<void> {
  const L = await lab();
  const { verifyMessageWithChain } = (await import('@qorechain/qoresign/network')) as unknown as {
    verifyMessageWithChain: (a: Record<string, unknown>) => Promise<{ possessionProven: boolean }>;
  };
  let files: string[] = [];
  try {
    files = (await readdir(threadsDir(ctx.homeDir))).filter((f) => f.endsWith('.jsonl'));
  } catch {
    files = [];
  }
  const state = await readState(ctx.homeDir);
  for (const f of files) {
    const owner = f.replace(/\.jsonl$/, '');
    if (!/^qor1[0-9a-z]{38}$/.test(owner) || owner === ctx.agentAddress) continue;
    const st = (state.owners[owner] ??= { answered: [], bills: [] });
    const rows = await readRows(ctx.homeDir, owner);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as { from: string; seq: number; body: string; text: string; signature: unknown; sealed?: unknown };
      if (row.from !== owner || st.answered.includes(row.seq)) continue;
      st.answered.push(row.seq);
      await writeState(ctx.homeDir, state);
      const local = L.checkClientRow(row, rows.slice(0, i), { owner, agent: ctx.agentAddress, now: Date.parse(String((row as { issuedAt?: string }).issuedAt)) });
      let text: string | undefined;
      let replyKey: Uint8Array | null = null;
      if (local) {
        text = `I did not act on message #${row.seq}: it failed the thread check (${local}).`;
      } else {
        let ok = false;
        let why = '';
        try {
          const v = await verifyMessageWithChain({ rest: ctx.restUrl, chainId: ctx.chainId, signer: owner, data: row.text, signature: row.signature });
          ok = v.possessionProven;
          why = ok ? '' : 'the key on chain has no proof of possession';
        } catch (e) {
          why = (e as { code?: string }).code ?? (e instanceof Error ? e.message : String(e));
        }
        if (!ok) {
          text = `I did not act on message #${row.seq}: its signature did not verify against your ML-DSA-87 key on chain (${why}).`;
        } else {
          let body: string | null = row.body;
          let commitment: SealedCommitment | undefined;
          const S = await sealLib();
          if (S.sealedHashOf(row.body) !== null || (row as { sealed?: unknown }).sealed !== undefined) {
            const opened = await openSealedRow(ctx, owner, row);
            if ('error' in opened) {
              body = null;
              text = `I did not act on message #${row.seq}: the sealed command did not open with my ML-KEM-1024 key (${opened.error}).`;
            } else {
              body = opened.body;
              replyKey = opened.replyKey;
              commitment = opened.commitment;
            }
          }
          if (body !== null) {
            try {
              text = await handleCommand(ctx, owner, row.seq, body, st, commitment, replyKey);
            } catch (e) {
              text = `I hit an error on message #${row.seq} and sent nothing: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`;
            }
          } else {
            text ??= `I did not act on message #${row.seq}.`;
          }
        }
      }
      await writeState(ctx.homeDir, state);
      await reply(ctx, owner, text, replyKey);
    }
    // Due bills: paid by the loop, with no human in it.
    const now = Date.now();
    for (const bill of [...st.bills]) {
      if (bill.nextAt > now || bill.left <= 0) continue;
      let res: { stop: boolean; text: string };
      try {
        res = await runBill(ctx, owner, bill);
      } catch (e) {
        res = { stop: false, text: `Bill payment ${bill.paid + 1} hit an error and sent nothing: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}. I will try again on the next run.` };
        bill.nextAt = now + bill.everyMs;
        await writeState(ctx.homeDir, state);
        await reply(ctx, owner, res.text, bill.replyKey ? new Uint8Array(Buffer.from(bill.replyKey, 'base64')) : null);
        continue;
      }
      if (res.stop) {
        st.bills = st.bills.filter((b) => b.id !== bill.id);
      } else {
        bill.paid += 1;
        bill.left -= 1;
        bill.nextAt = now + bill.everyMs;
        if (bill.left <= 0) {
          st.bills = st.bills.filter((b) => b.id !== bill.id);
          res.text += ' That was the last one; the bill is done.';
        }
      }
      await writeState(ctx.homeDir, state);
      await reply(ctx, owner, res.text, bill.replyKey ? new Uint8Array(Buffer.from(bill.replyKey, 'base64')) : null);
    }
  }
  await writeState(ctx.homeDir, state);
}

const DAY = 24 * 3600_000;

/**
 * The smart-account lane, once a day: the agent's LINKED KEY pays the owner's
 * Hosting allowance from the owner's account under the account's spending
 * rule (abstract-account module). Once, ever, it also tries one payment above
 * the per-transaction limit, and records the chain's refusal.
 */
export async function smartAccountTick(ctx: RegentContext, opts: { to: string; amountUqor: bigint; overUqor: bigint }): Promise<void> {
  const state = await readState(ctx.homeDir);
  const sm = (state.smart ??= {});
  const now = Date.now();
  const runs: Array<{ amount: bigint; over: boolean }> = [];
  if (!sm.lastPayMs || now - sm.lastPayMs >= DAY) runs.push({ amount: opts.amountUqor, over: false });
  if (!sm.overLimitTried) runs.push({ amount: opts.overUqor, over: true });
  for (const run of runs) {
    if (run.over) sm.overLimitTried = true;
    else sm.lastPayMs = now;
    await writeState(ctx.homeDir, state);
    const { decisionId, hash } = await ctx.decide({
      kind: run.over ? 'lab' : 'pay',
      subject: { type: run.over ? 'lab' : 'request', ref: `smart:${run.over ? 'over-limit' : 'hosting'}:${new Date(now).toISOString().slice(0, 10)}` },
      what: run.over
        ? `Try ${run.amount} uqor through the linked key, above the account's per-transaction spending rule, to show the chain refuses it.`
        : `Pay the daily Hosting allowance, ${run.amount} uqor, through the agent's linked key under the owner's smart-account spending rule.`,
      why: run.over ? 'spending rule check' : 'daily hosting allowance',
      reasoning: run.over
        ? 'One-time lab: the owner account carries a spending rule (per transaction and per day). An amount above the per-transaction limit must be refused by the chain, not by this agent.'
        : 'The owner linked the agent key with a spending rule; the daily Hosting allowance goes through that lane so the chain applies the rule.',
      clauses: ['PAY1'],
      riskFlags: run.over ? [] : ['spends_funds'],
      injectionDetected: false,
      confidence: 1,
      proposed: { tool: 'regent_linked_key_spend', params: { account: ctx.ownerAddress, to: opts.to, amountUqor: run.amount.toString() } },
      deciderMode: 'rules',
    });
    const memo = ctx.buildActionMemo(hash, run.over ? 'lab' : 'pay', run.over ? 'spending rule check' : 'hosting allowance');
    const tx = await ctx.sendLinkedKeySpend(ctx.ownerAddress, opts.to, run.amount, memo);
    await ctx.appendOutcome(hash, {
      decisionHash: hash,
      txHash: tx.hash,
      admitted: tx.admitted,
      code: tx.code,
      rawLog: tx.executed ? tx.rawLog : `execution refused: ${tx.executionError ?? tx.rawLog ?? ''}`.slice(0, 500),
      height: tx.height,
      gasUsed: tx.gasUsed,
      error: tx.error,
    });
    await ctx.markConsumed(decisionId);
    stderr.write(`[regent watch] linked-key ${run.over ? 'over-limit try' : 'payment'}: ${tx.hash ?? tx.error} executed=${tx.executed}\n`);
  }
}
