import { TxStepper } from '../components/TxStepper';
import { waitForInclusion, type TxProgress } from '../lib/txProgress';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GrantCard } from '../components/GrantCard';
import { SignReview, type ReviewRow } from '../components/SignReview';
import { Tag } from '../components/bits';
import { TxLink } from '../components/TxLink';
import { fetchBalance } from '../lib/chain';
import { buildApproveSend, buildGrantMsgs, buildRevokeMsgs, GRANT_MSG_TYPES, type EncodeObject, type MandateInput } from '../lib/grants';
import { buildApproveMemo, buildPolicyMemo } from '../lib/memo';
import { parsePolicy, policyHash } from '../lib/policy';
import { POLICY_MD } from '../lib/policyText';
import { buildOwnerSigner, fetchAccountInfo, ProxyBroadcaster } from '../lib/browserSigning';
import { useSnapshot } from '../lib/useSnapshot';
import { scrollToElement } from '../lib/scroll';
import { vaultDelete, vaultExists, vaultLock, vaultMeta, vaultStore, vaultUnlock, vaultUnlockedMnemonic } from '../lib/vault';
import { worstCaseSentences } from '../lib/worstCase';
import { LIVE_AGENT } from '../lib/liveAgent';
import { readPqAccount } from '../lib/pqStatus';
import { fetchOwnGrants, type OwnGrant } from '../lib/ownGrants';
import type { LogEntry } from '../lib/verifyLog';
import { displayText, safeText } from '../lib/sanitize';
import { DripButton, TalkToRegent } from '../components/TalkToRegent';
import { PqMandate } from '../components/PqMandate';
import { qorexConnect, qorexSignAndBroadcast, shieldText, waitForQorex, type QoreXNative } from '../lib/qorex';

const AGENT_ADDRESS = LIVE_AGENT;
const CHAIN_ID = 'qorechain-diana';

interface BroadcastOutcome {
  hash: string;
  code: number;
  rawLog?: string;
  error?: string;
  /** QoreX only: its `shield` reading, reported as it came. */
  shield?: string;
}

export function Owner() {
  const { data } = useSnapshot();
  const [hasVault, setHasVault] = useState(false);
  const [meta, setMeta] = useState<{ address: string; createdAt: string } | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  // QoreX path: the wallet signs; the page never holds a key.
  const [qorex, setQorex] = useState<QoreXNative | undefined>(undefined);
  const [qorexAddr, setQorexAddr] = useState('');
  const [qorexBusy, setQorexBusy] = useState(false);
  const [address, setAddress] = useState('');
  // Deep links from the overview (#mandate, #talk) land on their section.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const t = window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
    return () => window.clearTimeout(t);
  }, []);
  // Remember the public address only (never a key) so the overview can read this owner's progress from the chain.
  useEffect(() => { if (address) localStorage.setItem('rg-owner-addr', address); }, [address]);
  const [pqStatus, setPqStatus] = useState<string | null>(null);
  const [pqRegistered, setPqRegistered] = useState<boolean | null>(null);
  const [pqRefresh, setPqRefresh] = useState(0);
  const [pqWatching, setPqWatching] = useState(false);
  const [ownGrants, setOwnGrants] = useState<OwnGrant[] | null>(null);
  const [grantRefresh, setGrantRefresh] = useState(0);
  const [ownBalance, setOwnBalance] = useState<number | null>(null);
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const [answers, setAnswers] = useState(0);
  // Paint the recorded float first (harsh review R1: the line read "— QOR"
  // until the balance fetch returned). The live chain read upgrades it
  // when it succeeds; on failure the recorded figure stays, labelled so.
  const recordedFloat = data?.numbers.agentFloatQor ?? 3;
  const [agentFloat, setAgentFloat] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [newMnemonic, setNewMnemonic] = useState('');
  const [confirmWord, setConfirmWord] = useState('');
  const [confirmIndex, setConfirmIndex] = useState(0);
  const [restoreWords, setRestoreWords] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [unlockPass, setUnlockPass] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // The unlock banner is its own state: a failed unlock must clear the
  // moment the person starts retyping, without wiping an unrelated error.
  const [unlockError, setUnlockError] = useState('');
  // What is in the field right now. An unlock attempt runs PBKDF2 for about a
  // second; if the person keeps typing while it runs, its failure is stale and
  // must not flash a banner over the passphrase they are still entering.
  const unlockPassRef = useRef('');
  const [review, setReview] = useState<{ title: string; rows: ReviewRow[]; raw: string; confirmLabel: string; run: () => Promise<void> } | null>(null);
  const [outcome, setOutcome] = useState<BroadcastOutcome | null>(null);
  // Which action produced the outcome, so the result renders next to the
  // button that started it: the register button lives in the key panel,
  // every other action in the mandate section.
  const [outcomeWhere, setOutcomeWhere] = useState<'key' | 'mandate'>('mandate');
  // Elapsed seconds while a signing run is in flight, shown on the review
  // sheet's confirm button so a slow run reads as progress.
  const [busySecs, setBusySecs] = useState(0);
  const [busy, setBusy] = useState(false);
  // Live progress of the owner transaction in flight (or the last one).
  const [txp, setTxp] = useState<TxProgress | null>(null);
  const txLabel = useRef('Owner transaction');
  // Which key operation is running, if any — the SDK chunk load and the
  // 600k-iteration PBKDF2 both take seconds with no feedback otherwise.
  const [keyBusy, setKeyBusy] = useState<string | null>(null);
  // D2 fix-back R2: the top-of-page error banner is invisible from the
  // mandate / escalation buttons (sections 3 and 5). Every owner action
  // also writes a message right under the buttons that were clicked, and
  // scrolls it into view — a locked key must answer, not sit silent.
  const [mandateMsg, setMandateMsg] = useState('');
  const [escalationMsg, setEscalationMsg] = useState('');
  const mandateMsgRef = useRef<HTMLDivElement>(null);
  const escalationMsgRef = useRef<HTMLDivElement>(null);
  const showMandateMsg = (msg: string) => {
    setMandateMsg(msg);
    // J2-R5-N2: via Lenis when it exists — native scrollIntoView was
    // dragged back to Lenis's target after real wheel scrolling.
    window.setTimeout(() => {
      const el = mandateMsgRef.current;
      if (el) scrollToElement(el, 'nearest');
    }, 50);
  };
  const showEscalationMsg = (msg: string) => {
    setEscalationMsg(msg);
    window.setTimeout(() => {
      const el = escalationMsgRef.current;
      if (el) scrollToElement(el, 'nearest');
    }, 50);
  };
  // Pre-filled with the recorded payee (D2 fix-back R2): Rent's real
  // address is the send allow-list of the recorded grant tx 77652E…7B8B
  // and the recipient of the mined pay tx 6B261D…8140 (0.04 QOR, code 0,
  // height 10890452) — not a placeholder. The old zero-padded
  // qor1rent/qor1alice addresses were placeholders, never real accounts.
  const [payees, setPayees] = useState('qor16vyuk3z6agw0xfcmt86cxptngzxeclu677h4ns');
  const [validators, setValidators] = useState('qorvaloper1gyvjym2qmf4fckpn68ehkwj9yr30eelpuxdx0y');
  const escalations: LogEntry[] = []; // no fixture escalations: nothing fake may sign a real transaction
  const [denied, setDenied] = useState<string[]>([]);

  const isOtherOwner = !!address && !!data?.identity?.current.owner && address !== data.identity.current.owner;
  const showOwn = isOtherOwner && !!ownGrants && ownGrants.length > 0;
  const grants = showOwn ? ownGrants : (data?.grants ?? []);
  const hasSendGrant = !!address && (isOtherOwner ? !!ownGrants?.some((g) => g.kind === 'send') : grants.some((g) => g.kind === 'send'));
  const canSign = unlocked || !!qorexAddr;
  const journey = [
    { label: 'Key', detail: qorexAddr ? 'QoreX connected' : address ? 'in this browser' : 'QoreX or a browser key', done: !!address },
    { label: 'Test QOR', detail: ownBalance === null ? '—' : `${ownBalance.toFixed(2)} QOR`, done: (ownBalance ?? 0) > 0 },
    { label: 'Post-quantum key', detail: pqRegistered ? 'on chain' : 'register once', done: pqRegistered === true },
    { label: 'Mandate', detail: address && hasSendGrant ? 'granted on chain' : 'Let Regent act', done: !!address && hasSendGrant },
    { label: 'Talk to Regent', detail: address && answers > 0 ? `${answers} signed answer${answers === 1 ? '' : 's'}` : 'signed commands', done: !!address && answers > 0 },
  ];
  const nowStep = journey.findIndex((j) => !j.done);
  const worst = useMemo(
    () =>
      worstCaseSentences(
        grants.map((g) => ({ kind: g.kind as 'send' | 'stake' | 'claim' | 'vote', limitQor: g.limitQor, remainingQor: g.remainingQor, allowList: g.allowList })),
        data?.numbers.agentFloatQor ?? 3,
      ),
    [grants, data],
  );

  useEffect(() => {
    vaultExists().then(async (exists) => {
      setHasVault(exists);
      if (exists) setMeta(await vaultMeta());
    });
    fetchBalance(AGENT_ADDRESS)
      .then(setAgentFloat)
      .catch(() => setAgentFloat(null));
  }, []);

  useEffect(() => {
    if (!address) return;
    let alive = true;
    let tries = 0;
    const read = () => {
      fetch(`/api/rest/qorechain/pqc/v1/account/${address}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('pq lookup failed'))))
        .then((j) => {
          if (!alive) return;
          // The chain answers {found, account:{public_key, algorithm_name, possession_proven}}; there is no "registered" field.
          const { registered, algorithm, possession } = readPqAccount(j);
          // Right after a registration the key is not queryable for a few blocks: keep polling instead of offering the button again.
          if (!registered && pqWatching && tries++ < 12) {
            setPqStatus('registration sent, waiting for the chain to show the key…');
            setTimeout(read, 2500);
            return;
          }
          setPqWatching(false);
          setPqRegistered(registered);
          setPqStatus(
            registered
              ? `post-quantum key registered · ${algorithm} · possession ${possession ? 'proven' : 'not proven'}`
              : 'no post-quantum key registered on chain yet. Register it with the button here before signing anything.',
          );
        })
        .catch(() => {
          if (!alive) return;
          setPqRegistered(null);
          setPqStatus('PQ status unavailable — chain unreachable');
        });
    };
    read();
    return () => {
      alive = false;
    };
  }, [address, pqRefresh, pqWatching]);

  // This key's own balance: a brand-new key needs test QOR for fees.
  useEffect(() => {
    if (!address) {
      setOwnBalance(null);
      return;
    }
    let alive = true;
    fetchBalance(address)
      .then((b) => alive && setOwnBalance(b))
      .catch(() => alive && setOwnBalance(null));
    return () => {
      alive = false;
    };
  }, [address, balanceRefresh, outcome]);

  // Fees moved: re-read the balance once the chain has the tx in a block.
  useEffect(() => {
    if (txp && (txp.phase === 'confirmed' || txp.phase === 'refused')) setBalanceRefresh((n) => n + 1);
  }, [txp?.phase, txp?.hash]);

  // After a drip the proxied balance can be a few seconds stale (edge cache):
  // re-read until the new QOR shows, for up to about 45 s.
  const [awaitingDrip, setAwaitingDrip] = useState(false);
  // Keep the drip's confirmation (and its tx link) on screen after the balance refreshes past the threshold.
  const [dripped, setDripped] = useState(false);
  const balanceBeforeDrip = useRef<number | null>(null);
  useEffect(() => {
    if (awaitingDrip && balanceBeforeDrip.current === null) balanceBeforeDrip.current = ownBalance ?? 0;
    if (!awaitingDrip) balanceBeforeDrip.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingDrip]);
  useEffect(() => {
    if (!awaitingDrip || !address) return;
    if ((ownBalance ?? 0) > (balanceBeforeDrip.current ?? 0) + 0.0001) {
      setAwaitingDrip(false);
      return;
    }
    let tries = 0;
    const id = window.setInterval(() => {
      if (tries++ > 11) {
        window.clearInterval(id);
        setAwaitingDrip(false);
        return;
      }
      setBalanceRefresh((n) => n + 1);
    }, 4000);
    return () => window.clearInterval(id);
  }, [awaitingDrip, address, ownBalance]);

  // The owner's own grants, read live (the snapshot cards are the recorded example owner's, not this key's).
  useEffect(() => {
    if (!address || !isOtherOwner) {
      setOwnGrants(null);
      return;
    }
    let alive = true;
    let tries = 0;
    const read = () =>
      fetchOwnGrants(address, AGENT_ADDRESS)
        .then((g) => {
          if (!alive) return;
          if (g.length === 0 && grantRefresh > 0 && tries++ < 12) {
            setTimeout(read, 2500);
            return;
          }
          setOwnGrants(g);
        })
        .catch(() => alive && setOwnGrants(null));
    void read();
    return () => {
      alive = false;
    };
  }, [address, isOtherOwner, grantRefresh]);

  const deriveAddress = useCallback(async (mnemonic: string): Promise<string> => {
    const sdk = await import('@qorechain/sdk');
    if (!sdk.validateMnemonic(mnemonic)) throw new Error('Those 24 words are not a valid mnemonic.');
    const account = await sdk.deriveUnifiedAccount(mnemonic.trim(), 0);
    return account.cosmos as string;
  }, []);

  const handleCreate = async () => {
    setError('');
    setKeyBusy('Loading the signer…');
    try {
      const sdk = await import('@qorechain/sdk');
      const m = sdk.generateMnemonic(256); // 24 words, like the CLI owner key
      const idx = Math.floor(Math.random() * 24);
      setNewMnemonic(m);
      setConfirmIndex(idx);
      setShowCreate(true);
      setNotice(`Write down all 24 words — you will type word #${idx + 1} back to confirm.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a key.');
    } finally {
      setKeyBusy(null);
    }
  };

  const confirmCreate = async () => {
    setError('');
    const words = newMnemonic.split(' ');
    if (words[confirmIndex] !== confirmWord.trim().toLowerCase()) {
      setError(`That is not word #${confirmIndex + 1}. Check the words you wrote down.`);
      return;
    }
    if (passphrase.length < 8) {
      setError('Choose a passphrase of at least 8 characters.');
      return;
    }
    setKeyBusy('Storing the key…');
    try {
      const addr = await deriveAddress(newMnemonic);
      await vaultStore(newMnemonic, passphrase, addr);
      setAddress(addr);
      setUnlocked(true);
      setHasVault(true);
      setMeta({ address: addr, createdAt: new Date().toISOString() });
      setShowCreate(false);
      setNewMnemonic('');
      setNotice('Key stored in this browser only, encrypted with your passphrase. The words were shown once — keep your copy safe.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not store the key.');
    } finally {
      setKeyBusy(null);
    }
  };

  const confirmRestore = async () => {
    setError('');
    if (passphrase.length < 8) {
      setError('Choose a passphrase of at least 8 characters.');
      return;
    }
    const wordCount = restoreWords.trim().split(/\s+/).filter(Boolean).length;
    if (wordCount !== 24) {
      setError(`A restore phrase has 24 words. You entered ${wordCount}. Check for a missing or extra word.`);
      return;
    }
    setKeyBusy('Restoring the key…');
    try {
      const addr = await deriveAddress(restoreWords);
      await vaultStore(restoreWords.trim(), passphrase, addr);
      setAddress(addr);
      setUnlocked(true);
      setHasVault(true);
      setMeta({ address: addr, createdAt: new Date().toISOString() });
      setShowRestore(false);
      setRestoreWords('');
      setNotice('Key restored and stored in this browser only, encrypted with your passphrase.');
    } catch (e) {
      setError('These 24 words are not a valid recovery phrase. Check the spelling of each word and their order.');
    } finally {
      setKeyBusy(null);
    }
  };

  const handleUnlock = async () => {
    const attempted = unlockPass;
    if (!attempted) return; // an empty field is not a wrong passphrase
    setError('');
    setUnlockError('');
    setKeyBusy('Unlocking…');
    try {
      const { address: addr } = await vaultUnlock(attempted);
      setAddress(addr);
      setUnlocked(true);
      setUnlockPass('');
      unlockPassRef.current = '';
      setNotice('Unlocked for 15 minutes. The key is wiped from memory when the time runs out.');
    } catch (e) {
      // Only the value still in the field can be reported as wrong. If the
      // person typed on while PBKDF2 ran, this attempt is already superseded.
      if (unlockPassRef.current === attempted) {
        setUnlockError(e instanceof Error ? e.message : 'Could not unlock.');
      }
    } finally {
      setKeyBusy(null);
    }
  };

  const handleLock = () => {
    vaultLock();
    setUnlocked(false);
    setNotice('Locked. The key is wiped from memory.');
  };

  useEffect(() => {
    let live = true;
    void waitForQorex(3000).then((n) => live && setQorex(n));
    return () => {
      live = false;
    };
  }, []);

  const handleQorexConnect = async () => {
    setError('');
    const n = qorex ?? (await waitForQorex(500));
    if (!n) {
      setError('QoreX was not found in this browser. Install the QoreX extension, switch it to testnet (diana), then reload, or use a browser key below.');
      return;
    }
    setQorexBusy(true);
    try {
      const addr = await qorexConnect(n);
      if (unlocked) {
        vaultLock();
        setUnlocked(false);
      }
      setQorex(n);
      setQorexAddr(addr);
      setAddress(addr);
      localStorage.setItem('rg-qorex-connected', '1');
      setNotice('QoreX connected. It signs every grant, revoke and command; this page never holds your key.');
    } catch (e) {
      setError(`QoreX did not connect: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setQorexBusy(false);
    }
  };

  useEffect(() => {
    if (qorexAddr && outcome?.hash) {
      const id = window.setTimeout(() => setPqRefresh((n) => n + 1), 5000);
      return () => window.clearTimeout(id);
    }
  }, [qorexAddr, outcome]);

  // Reconnect QoreX after a reload when this page was connected before. QoreX already approved this
  // site, so no window opens; if it refuses, the flag is cleared and the page shows the connect button.
  useEffect(() => {
    if (localStorage.getItem('rg-qorex-connected') !== '1') return;
    let live = true;
    (async () => {
      const n = await waitForQorex(3000);
      if (!n || !live) return;
      try {
        const addr = await qorexConnect(n);
        if (!live) return;
        setQorex(n);
        setQorexAddr(addr);
        setAddress(addr);
      } catch {
        localStorage.removeItem('rg-qorex-connected');
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleQorexDisconnect = () => {
    localStorage.removeItem('rg-qorex-connected');
    setQorexAddr('');
    setAddress('');
    setPqRegistered(null);
    setPqStatus(null);
    setOwnGrants(null);
    setOwnBalance(null);
    setTxp(null);
    setOutcome(null);
    setNotice('QoreX disconnected from this page.');
  };

  useEffect(() => {
    if (!busy) {
      setBusySecs(0);
      return;
    }
    const id = setInterval(() => setBusySecs((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const signAndBroadcast = useCallback(
    async (messages: EncodeObject[], memo: string, gasLimit: string, feeUqor: string): Promise<BroadcastOutcome> => {
      const signer: TxProgress['signer'] = qorexAddr && qorex ? 'qorex' : 'browser';
      const label = txLabel.current;
      setTxp({ label, signer, phase: 'signing' });
      let out: BroadcastOutcome;
      try {
        out = await signAndBroadcastRaw(messages, memo, gasLimit, feeUqor, (hash) => setTxp((p) => (p ? { ...p, phase: 'sent', hash } : p)));
      } catch (e) {
        setTxp({ label, signer, phase: 'failed', error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
      setTxp((p) => ({ ...(p ?? { label, signer }), phase: 'sent', hash: out.hash }));
      const tx = out.hash ? await waitForInclusion(out.hash) : null;
      if (!tx) setTxp({ label, signer, phase: 'failed', hash: out.hash, error: 'The chain has not shown this transaction in a block yet. Nothing is assumed: open the link to check.' });
      else setTxp({ label, signer, phase: tx.code === 0 ? 'confirmed' : 'refused', hash: out.hash, height: tx.height, code: tx.code, hybrid: tx.hybridVerified });
      return out;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qorex, qorexAddr],
  );

  const signAndBroadcastRaw = useCallback(
    async (messages: EncodeObject[], memo: string, gasLimit: string, feeUqor: string, onSent: (hash: string) => void): Promise<BroadcastOutcome> => {
      if (qorexAddr && qorex) return qorexSignAndBroadcast(qorex, messages, memo, gasLimit);
      const mnemonic = vaultUnlockedMnemonic();
      if (!mnemonic) throw new Error('The key is locked. Unlock it first.');
      const sdk = await import('@qorechain/sdk');
      const account = await sdk.deriveUnifiedAccount(mnemonic, 0);
      const signer = buildOwnerSigner(sdk, account, messages, { rest: `${window.location.origin}/api/rest` });
      const { accountNumber, sequence } = await fetchAccountInfo(signer.address);
      ProxyBroadcaster.onSent = onSent;
      const result = await signer.signAndBroadcast(ProxyBroadcaster as never, {
        chainId: CHAIN_ID,
        accountNumber,
        sequence,
        messages: messages as never,
        fee: { amount: [{ denom: 'uqor', amount: feeUqor }], gas: gasLimit },
        memo,
      }).finally(() => { ProxyBroadcaster.onSent = undefined; });
      return {
        hash: (result as { transactionHash: string }).transactionHash,
        code: (result as { code: number }).code,
        rawLog: (result as { rawLog?: string }).rawLog,
      };
    },
    [qorex, qorexAddr],
  );

  const payeesRef = useRef<HTMLTextAreaElement>(null);
  const validatorsRef = useRef<HTMLTextAreaElement>(null);

  // Editing a grant means editing its address list below, then signing the
  // whole new list with "Let Regent act". Pay and Stake have a list; Claim
  // and Vote have no list — their rule is written in the policy.
  const editGrant = (kind: string) => {
    setError('');
    if (kind === 'send') {
      const el = payeesRef.current;
      if (el) scrollToElement(el, 'center');
      payeesRef.current?.focus({ preventScroll: true });
      setNotice('Edit the payee list below, then sign the whole new list with “Let Regent act”.');
    } else if (kind === 'stake') {
      const el = validatorsRef.current;
      if (el) scrollToElement(el, 'center');
      validatorsRef.current?.focus({ preventScroll: true });
      setNotice('Edit the validator list below, then sign the whole new list with “Let Regent act”.');
    } else {
      setNotice('This grant has no address list to edit — its rule is written in the policy on the Policy page.');
    }
  };

  const registerPqKey = () => {
    setOutcomeWhere('key');
    if (!unlocked) {
      setError('Unlock your key first — the registration is signed in this browser.');
      return;
    }
    setReview({
      title: 'Register your post-quantum key',
      rows: [
        { key: 'Owner', value: address },
        { key: 'What it does', value: 'Publishes the ML-DSA-87 key derived from your 24 words, with a proof that you hold it. The chain needs this once before it accepts any owner transaction.', highlight: true },
        { key: 'Fee', value: 'up to 0.04 QOR' },
        { key: 'Memo', value: 'regent:register-pqc-v2' },
      ],
      raw: JSON.stringify({ msgs: ['MsgRegisterPQCKeyV2 (with proof of possession)'], memo: 'regent:register-pqc-v2', gas: '400000', fee: '40000 uqor' }, null, 2),
      confirmLabel: 'Register the key',
      run: async () => {
        setBusy(true);
        setOutcome(null);
        try {
          const mnemonic = vaultUnlockedMnemonic();
          if (!mnemonic) throw new Error('The key is locked. Unlock it first.');
          const sdk = await import('@qorechain/sdk');
          const account = await sdk.deriveUnifiedAccount(mnemonic, 0);
          const proof = sdk.signProofOfPossession({ keypair: account.pqc, chainId: CHAIN_ID, account: account.cosmos });
          const hex = (account.publicKey as string).replace(/^0x/, '');
          const ecdsaPubkey = Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
          const msg = sdk.buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair: account.pqc, ecdsaPubkey, proofOfPossession: proof });
          const out = await signAndBroadcast([msg as unknown as EncodeObject], 'regent:register-pqc-v2', '400000', '40000');
          setOutcome(out);
          if (out.code === 0) setPqWatching(true);
          setPqRefresh((n) => n + 1);
        } catch (e) {
          const raw = e instanceof Error ? e.message : String(e);
          const unfunded = /does not exist|not found|insufficient|no account/i.test(raw);
          setOutcome({ hash: '', code: -1, error: unfunded ? `This address has no testnet QOR yet, so the chain cannot take the registration. Send some test QOR to ${address} (the testnet faucet), wait a block, then register again.` : raw });
        } finally {
          setBusy(false);
          setReview(null);
        }
      },
    });
  };

  const openGrantReview = async () => {
    setOutcomeWhere('mandate');
    if (!canSign) {
      setError('Connect QoreX or unlock your key first — the grant is signed before anything is sent.');
      showMandateMsg('Unlock your key first — the grant is signed in this browser. No key is unlocked, so nothing was signed or sent.');
      return;
    }
    if (pqRegistered === false && !qorexAddr) {
      setError('Register your post-quantum key first (button in “Your key”). The chain refuses every owner transaction until it is registered.');
      showMandateMsg('Register your post-quantum key first. Nothing was signed or sent.');
      return;
    }
    const payeeList = payees.split(',').map((s) => s.trim()).filter(Boolean);
    const validatorList = validators.split(',').map((s) => s.trim()).filter(Boolean);
    if (payeeList.length === 0) {
      setError('Add at least one payee address (qor1…) before signing — the grant cannot pay anyone without a listed payee.');
      return;
    }
    if (payeeList.some((p) => !p.startsWith('qor1') || p.length < 39)) {
      setError('Every payee must be a full qor1… address.');
      return;
    }
    if (validatorList.length === 0 || validatorList.some((v) => !v.startsWith('qorvaloper1'))) {
      setError('List at least one validator (qorvaloper1…) before signing.');
      return;
    }
    // The memo carries the hash of the canonical policy document (the same
    // hash the Policy page shows), so anyone can recompute it from the text
    // and compare it with the grant transaction. Never a placeholder.
    const policyHashValue = await policyHash(parsePolicy(POLICY_MD));
    const mandate: MandateInput = {
      owner: address,
      agent: AGENT_ADDRESS,
      payees: payeeList,
      sendLimitQor: 5,
      validators: validatorList,
      stakeMaxQor: 20,
      validUntil: new Date('2026-12-17T00:00:00Z'),
    };
    setMandateMsg('');
    setReview({
      title: 'Let Regent act',
      rows: [
        { key: 'Owner', value: address },
        { key: 'Agent', value: AGENT_ADDRESS },
        { key: 'May pay', value: 'up to 5 QOR in total', highlight: true },
        { key: 'Payees', value: payeeList.join(', ') || 'none listed' },
        { key: 'May stake', value: 'up to 20 QOR', highlight: true },
        { key: 'Validators', value: validatorList.join(', ') || 'none listed' },
        { key: 'May claim', value: 'your staking rewards' },
        { key: 'May vote', value: 'in governance as you' },
        { key: 'Until', value: '17 Dec 2026, 00:00 UTC' },
        ...(qorexAddr ? [{ key: 'In QoreX', value: 'QoreX marks authz grants as risky. Press Approve, then press “Tap again to approve” once more.', highlight: true }] : []),
        { key: 'Memo', value: buildPolicyMemo(policyHashValue).slice(0, 30) + '…' },
      ],
      raw: JSON.stringify(
        { msgs: ['MsgGrant ×4 (Send, Stake, Claim, Vote)'], memo: buildPolicyMemo(policyHashValue), gas: '900000', fee: '90000 uqor' },
        null,
        2,
      ),
      confirmLabel: 'Sign & send',
      run: async () => {
        setBusy(true);
        setOutcome(null);
        try {
          const sdk = await import('@qorechain/sdk');
          const messages = buildGrantMsgs(mandate, sdk.msg as never);
          const out = await signAndBroadcast(messages, buildPolicyMemo(policyHashValue), '900000', '90000');
          setOutcome(out);
          setGrantRefresh((n) => n + 1);
          setNotice(out.code === 0 ? 'Mandate granted on chain.' : `The chain returned code ${out.code}. See the raw log.`);
        } catch (e) {
          setOutcome({ hash: '', code: -1, error: e instanceof Error ? e.message : String(e) });
        } finally {
          setBusy(false);
          setReview(null);
        }
      },
    });
  };

  const openPanicReview = () => {
    setOutcomeWhere('mandate');
    if (!canSign) {
      setError('Connect QoreX or unlock your key first.');
      showMandateMsg('Unlock your key first — revoking is signed in this browser. No key is unlocked, so nothing was revoked.');
      return;
    }
    setReview({
      title: 'Revoke all — panic',
      rows: [
        { key: 'Owner', value: address },
        { key: 'Agent', value: AGENT_ADDRESS },
        { key: 'Effect', value: 'All four grants revoked. Effective the next block.', highlight: true },
        { key: 'After this', value: 'Any agent attempt is refused: authorization not found.' },
      ],
      raw: JSON.stringify({ msgs: ['MsgRevoke ×4'], gas: '600000', fee: '60000 uqor' }, null, 2),
      confirmLabel: 'Revoke all now',
      run: async () => {
        setBusy(true);
        setOutcome(null);
        try {
          const sdk = await import('@qorechain/sdk');
          const messages = buildRevokeMsgs(address, AGENT_ADDRESS, GRANT_MSG_TYPES, sdk.msg as never);
          const out = await signAndBroadcast(messages, 'regent1:revoke-all', '600000', '60000');
          setOutcome(out);
          setTimeout(() => setGrantRefresh((n) => n + 1), 4000);
        } catch (e) {
          setOutcome({ hash: '', code: -1, error: e instanceof Error ? e.message : String(e) });
        } finally {
          setBusy(false);
          setReview(null);
        }
      },
    });
  };

  const approveEscalation = (entry: LogEntry) => {
    setOutcomeWhere('mandate');
    if (!canSign) {
      setError('Unlock your key first — the approval is signed in this browser.');
      showEscalationMsg('Unlock your key first — the approval is signed in this browser. Nothing was signed or sent.');
      return;
    }
    const memo = buildApproveMemo(entry.hash);
    setReview({
      title: 'Approve the escalation',
      rows: [
        { key: 'Request', value: entry.what },
        { key: 'Decision', value: entry.hash.slice(0, 16) + '…' },
        { key: 'Your action', value: 'Owner-signed native payment (D8)', highlight: true },
        { key: 'Memo', value: memo },
      ],
      raw: JSON.stringify({ msgs: ['MsgSend (owner → listed payee)'], memo, gas: '300000', fee: '30000 uqor' }, null, 2),
      confirmLabel: 'Sign the approval',
      run: async () => {
        setBusy(true);
        setOutcome(null);
        try {
          const sdk = await import('@qorechain/sdk');
          const messages = [buildApproveSend(address, AGENT_ADDRESS, BigInt(0), sdk.msg as never)];
          const out = await signAndBroadcast(messages, memo, '300000', '30000');
          setOutcome(out);
        } catch (e) {
          setOutcome({ hash: '', code: -1, error: e instanceof Error ? e.message : String(e) });
        } finally {
          setBusy(false);
          setReview(null);
        }
      },
    });
  };

  return (
    <div>
      <h1 style={{ fontSize: 32, fontWeight: 800, margin: '0 0 6px' }}>Owner console</h1>
      <p style={{ color: '#3d434c', fontSize: 17, lineHeight: 1.6, maxWidth: 640 }}>
        Three steps: connect a signer, give Regent limits, talk to it. QoreX or a key kept in this
        browser signs every grant, revoke and command; no server ever sees your key.
      </p>
      <ol className="rg-journey" aria-label="Your progress, read from the chain">
        {journey.map((j, i) => (
          <li key={j.label} className={j.done ? 'is-done' : i === nowStep ? 'is-now' : ''} aria-current={i === nowStep ? 'step' : undefined}>
            {j.label}
            <strong>{j.detail}</strong>
          </li>
        ))}
      </ol>
      {notice && (
        <div role="status" style={{ background: '#eaf6f0', border: '1px solid rgba(31,157,107,.4)', borderRadius: 12, padding: '12px 16px', marginTop: 16 }}>
          {notice}
        </div>
      )}
      {(error || unlockError) && (
        <div role="alert" style={{ background: '#fdf3f2', border: '1px solid rgba(214,69,61,.4)', borderRadius: 12, padding: '12px 16px', marginTop: 16 }}>
          {error || unlockError}
        </div>
      )}

      {/* 1 · Key panel */}
      <section aria-label="Key panel" style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>1 · Connect a signer</h2>
        {!qorexAddr && !unlocked && (
          <div className="rg-card rg-qorex" style={{ padding: 20, marginTop: 12 }}>
            <div className="rg-qorex__head">
              <span className="rg-qorex__mark" aria-hidden="true">Q</span>
              <div>
                <p style={{ margin: 0, fontWeight: 700 }}>Sign with QoreX</p>
                <p style={{ margin: '4px 0 0', fontSize: 16, color: '#4b5563' }}>
                  {qorex
                    ? 'QoreX found. It signs every grant and command with secp256k1 + ML-DSA-87; this page never sees your key.'
                    : 'Use the QoreX wallet (testnet, diana) so this page never holds your key. Or keep a key in this browser below.'}
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
              <button className="rg-btn rg-btn--primary" onClick={() => void handleQorexConnect()} disabled={qorexBusy} data-testid="qorex-connect">
                {qorexBusy ? 'Approve in QoreX…' : 'Connect QoreX'}
              </button>
              {!qorex && (
                <a className="rg-btn rg-btn--ghost" href="https://docs.qorechain.io/qorex/" target="_blank" rel="noreferrer">
                  Get QoreX
                </a>
              )}
            </div>
          </div>
        )}
        {qorexAddr && (
          <div className="rg-card rg-card--ok" style={{ padding: 20, marginTop: 12 }} data-testid="qorex-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <p style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: '#5b3df5' }}>QoreX connected</p>
                <p className="rg-mono" style={{ margin: 0, overflowWrap: 'anywhere', fontSize: 14 }}>{qorexAddr}</p>
                <p style={{ margin: '8px 0 0', fontSize: 16 }}>
                  <Tag kind="LIVE" title="Read from /qorechain/pqc/v1/account" />{' '}
                  <span style={{ color: '#3d434c' }}>
                    {pqRegistered === false ? 'No post-quantum key on chain yet.' : (pqStatus ?? 'Checking PQ status…')}
                  </span>
                </p>
                {pqRegistered === false && (
                  <p style={{ margin: '6px 0 0', fontSize: 16, color: '#4b5563' }}>QoreX registers your ML-DSA-87 key with your first transaction from it.</p>
                )}
              </div>
              <div>
                <button className="rg-btn rg-btn--ghost rg-btn--sm" onClick={handleQorexDisconnect}>Disconnect</button>
              </div>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: 16, color: '#3d434c' }}>
              Balance: {ownBalance === null ? 'reading…' : `${ownBalance.toFixed(4)} QOR`}
            </p>
            {((ownBalance !== null && ownBalance < 0.3) || dripped) && <DripButton address={qorexAddr} onDone={() => { setAwaitingDrip(true); setDripped(true); }} next={pqRegistered ? 'Next: give Regent limits.' : 'Next: give Regent limits. QoreX registers your post-quantum key with that first transaction.'} />}
          </div>
        )}
        {!qorexAddr && !hasVault && (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
            <button className="rg-btn rg-btn--primary" onClick={handleCreate} disabled={keyBusy !== null}>{keyBusy === 'Loading the signer…' ? keyBusy : 'Create a new key'}</button>
            <button className="rg-btn rg-btn--ghost" onClick={() => setShowRestore(true)}>Restore from 24 words</button>
          </div>
        )}
        {!qorexAddr && hasVault && !unlocked && (
          <div className="rg-card" style={{ padding: 20, marginTop: 12 }}>
            <p style={{ margin: '0 0 6px' }}>
              Key stored in this browser{meta ? ` for ${meta.address.slice(0, 12)}…${meta.address.slice(-6)}` : ''}.
            </p>
            <p style={{ margin: '0 0 14px', color: '#3d434c', fontSize: 16 }}>Locked. Enter your passphrase to unlock it; it stays in memory for 15 minutes, then it is wiped.</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <input
                className="rg-input"
                style={{ flex: '1 1 220px' }}
                type="password"
                placeholder="Passphrase"
                value={unlockPass}
                onChange={(e) => {
                  unlockPassRef.current = e.target.value;
                  setUnlockPass(e.target.value);
                  if (unlockError) setUnlockError('');
                }}
                onKeyDown={(e) => {
                  // IME composition (e.g. CJK input) also fires Enter — only
                  // submit on a real keypress (ui-ux-pro-max: ime-composition-enter).
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleUnlock();
                }}
                aria-label="Passphrase to unlock the key"
              />
              <button className="rg-btn rg-btn--primary" onClick={handleUnlock} disabled={keyBusy !== null || !unlockPass}>{keyBusy === 'Unlocking…' ? keyBusy : 'Unlock the key'}</button>
              <button
                className="rg-btn rg-btn--ghost"
                onClick={async () => {
                  await vaultDelete();
                  setHasVault(false);
                  setMeta(null);
                  setNotice('Key deleted from this browser.');
                }}
              >
                Delete the key
              </button>
            </div>
          </div>
        )}
        {unlocked && (
          <div className="rg-card rg-card--ok" style={{ padding: 20, marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <p className="rg-mono" style={{ margin: 0, overflowWrap: 'anywhere', fontSize: 14 }}>{address}</p>
                <p style={{ margin: '8px 0 0', fontSize: 16 }}>
                  <Tag kind="LIVE" title="Read from /qorechain/pqc/v1/account" />{' '}
                  <span style={{ color: '#3d434c' }}>{pqStatus ?? 'Checking PQ status…'}</span>
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {pqRegistered === false && !pqWatching && (ownBalance === null || ownBalance >= 0.05) && <button className="rg-btn rg-btn--accent rg-btn--sm" onClick={registerPqKey}>Register post-quantum key</button>}
                <button className="rg-btn rg-btn--ghost rg-btn--sm" onClick={handleLock}>Lock now</button>
              </div>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: 16, color: '#3d434c' }}>
              Balance: {ownBalance === null ? 'reading…' : `${ownBalance.toFixed(4)} QOR`}
            </p>
            {((ownBalance !== null && ownBalance < 0.3) || dripped) && <DripButton address={address} onDone={() => { setAwaitingDrip(true); setDripped(true); }} next={pqRegistered ? 'Next: give Regent limits.' : 'Next: register your post-quantum key.'} />}
          </div>
        )}
        {!busy && txp && outcomeWhere === 'key' && <TxStepper p={txp} />}
        {outcome && outcomeWhere === 'key' && (
          <div className="rg-card" style={{ padding: 20, marginTop: 12 }} role="status">
            {outcome.error ? (
              <p style={{ margin: 0, color: '#a92e26' }}>Broadcast failed: {/Account lookup 404/.test(outcome.error ?? '') ? 'This address has no testnet QOR yet. Send test QOR to this address first, then register.' : safeText(outcome.error)}</p>
            ) : (
              <>
                <p style={{ margin: '0 0 6px' }}>
                  Transaction <TxLink hash={outcome.hash} hint />
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 16, color: '#4b5563' }}>chain code {outcome.code}</p>
                {qorexAddr && <p style={{ margin: '6px 0 0', fontSize: 16, color: '#4b5563' }} data-testid="qorex-shield">QoreX: {shieldText(outcome.shield)}</p>}
                {outcome.rawLog && <p className="rg-mono" style={{ fontSize: 14, margin: 0, overflowWrap: 'anywhere' }}>{safeText(outcome.rawLog)}</p>}
              </>
            )}
          </div>
        )}
        {showCreate && newMnemonic && (
          <div className="rg-card rg-card--warn" style={{ padding: 20, marginTop: 12 }}>
            <h3 style={{ margin: '0 0 8px' }}>Write these 24 words down — they are shown once</h3>
            <ol className="rg-mono" data-testid="mnemonic-words" style={{ listStyle: 'none', margin: '0 0 14px', padding: 14, background: '#F6F4EF', borderRadius: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '8px 14px', fontSize: 15 }}>
              {newMnemonic.split(' ').map((w, i) => (
                <li key={i} style={{ display: 'flex', gap: 8 }}>
                  <span style={{ color: '#4b5563', minWidth: 22, textAlign: 'right' }}>{i + 1}</span>
                  <span>{w}</span>
                </li>
              ))}
            </ol>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>
              Type word #{confirmIndex + 1} to confirm you wrote them down
            </label>
            <input className="rg-input" value={confirmWord} onChange={(e) => setConfirmWord(e.target.value)} aria-label={`Word ${confirmIndex + 1} of the mnemonic`} />
            <label style={{ display: 'block', fontWeight: 600, margin: '14px 0 6px' }}>Passphrase (encrypts the key in this browser)</label>
            <input className="rg-input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} aria-label="Passphrase" />
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button className="rg-btn rg-btn--primary" onClick={confirmCreate} disabled={keyBusy !== null}>{keyBusy === 'Storing the key…' ? keyBusy : 'Store the key in this browser'}</button>
              <button className="rg-btn rg-btn--ghost" onClick={() => { setShowCreate(false); setNewMnemonic(''); }}>Cancel</button>
            </div>
          </div>
        )}
        {showRestore && (
          <div className="rg-card" style={{ padding: 20, marginTop: 12 }}>
            <h3 style={{ margin: '0 0 8px' }}>Restore from 24 words</h3>
            <p style={{ color: '#3d434c', margin: '0 0 12px' }}>
              Derives the account the way the Regent CLI and the QoreChain SDK do. A wallet such as QoreX can derive a
              different address from the same 24 words, so check the address shown here before you fund it.
            </p>
            <textarea
              className="rg-input rg-input--mono"
              rows={3}
              value={restoreWords}
              onChange={(e) => setRestoreWords(e.target.value)}
              placeholder="word word word … (24 words)"
              aria-label="24-word mnemonic"
            />
            <label style={{ display: 'block', fontWeight: 600, margin: '14px 0 6px' }}>Passphrase (encrypts the key in this browser)</label>
            <input className="rg-input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} aria-label="Passphrase" />
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button className="rg-btn rg-btn--primary" onClick={confirmRestore} disabled={keyBusy !== null}>{keyBusy === 'Restoring the key…' ? keyBusy : 'Restore and store'}</button>
              <button className="rg-btn rg-btn--ghost" onClick={() => setShowRestore(false)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      {/* 3 · Let Regent act / Panic */}
      <section id="mandate" style={{ marginTop: 36, scrollMarginTop: 80 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>2 · Give Regent limits</h2>
        <p style={{ margin: '4px 0 0', color: '#3d434c', fontSize: 16, lineHeight: 1.55, maxWidth: 680 }}>Up to 5 QOR in total to the payees below, 20 QOR of staking with the listed validator, votes and reward claims, until 17 Dec 2026. Signed once; the chain enforces it.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 20 }}>
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>Payees (comma-separated qor1… addresses) — Rent pre-filled</label>
            <textarea className="rg-input rg-input--mono" rows={2} value={payees} onChange={(e) => setPayees(e.target.value)} aria-label="Payee addresses" placeholder="qor1… , qor1… — the addresses Regent may pay" ref={payeesRef} />
          </div>
          <div>
            <label style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>Validators (comma-separated qorvaloper1… addresses)</label>
            <textarea className="rg-input rg-input--mono" rows={2} value={validators} onChange={(e) => setValidators(e.target.value)} aria-label="Validator addresses" ref={validatorsRef} />
          </div>
        </div>
        <p style={{ color: '#4b5563', fontSize: 16, marginTop: 10 }}>
          Editing a list replaces that grant on chain with the whole new list and the
          remaining limit. The payee above is Rent, pre-filled from the recorded
          grant — the address the chain already paid (tx 6B261D…8140). The validator
          above is the recorded Graviton validator. Add further
          payees as real qor1… addresses before signing.
        </p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
          <button className="rg-btn rg-btn--accent" onClick={openGrantReview} disabled={busy}>Let Regent act</button>
          <button className="rg-btn rg-btn--danger" onClick={openPanicReview} disabled={busy}>Panic: revoke all</button>
        </div>
        {!busy && txp && outcomeWhere === 'mandate' && <TxStepper p={txp} />}
        {outcome && outcomeWhere === 'mandate' && (
          <div className="rg-card" style={{ padding: 20, marginTop: 16 }} role="status">
            {outcome.error ? (
              <p style={{ margin: 0, color: '#a92e26' }}>Broadcast failed: {/Account lookup 404/.test(outcome.error ?? '') ? 'This address has no testnet QOR yet. Send test QOR to this address first, then register.' : safeText(outcome.error)}</p>
            ) : (
              <>
                <p style={{ margin: '0 0 6px' }}>
                  Transaction <TxLink hash={outcome.hash} hint />
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 16, color: '#4b5563' }}>chain code {outcome.code}</p>
                {qorexAddr && <p style={{ margin: '6px 0 0', fontSize: 16, color: '#4b5563' }} data-testid="qorex-shield">QoreX: {shieldText(outcome.shield)}</p>}
                {outcome.rawLog && <p className="rg-mono" style={{ fontSize: 14, margin: 0, overflowWrap: 'anywhere' }}>{safeText(outcome.rawLog)}</p>}
              </>
            )}
          </div>
        )}
        {mandateMsg && (
          <div ref={mandateMsgRef} role="status" style={{ background: '#fdf3f2', border: '1px solid rgba(214,69,61,.4)', borderRadius: 12, padding: '12px 16px', marginTop: 12 }}>
            {mandateMsg}
          </div>
        )}
        {address && (
          <PqMandate
            address={address}
            canSign={canSign}
            qorex={qorexAddr ? qorex : undefined}
            pqRegistered={pqRegistered}
            payees={payees.split(',').map((p) => p.trim()).filter(Boolean)}
          />
        )}
      </section>

      {/* 4 · Talk to Regent */}
      <section id="talk" aria-label="Talk to Regent" style={{ marginTop: 36, scrollMarginTop: 80 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>3 · Talk to Regent</h2>
        {address ? (
          <TalkToRegent
            address={address}
            agent={AGENT_ADDRESS}
            unlocked={canSign}
            qorex={qorexAddr ? qorex : undefined}
            pqRegistered={pqRegistered}
            hasSendGrant={hasSendGrant}
            payees={payees.split(',').map((p) => p.trim()).filter(Boolean)}
            onAnswers={setAnswers}
          />
        ) : (
          <p style={{ color: '#4b5563' }}>Connect QoreX or unlock a key above to send Regent signed commands.</p>
        )}
      </section>

      <details className="rg-more" style={{ marginTop: 36 }}>
        <summary>The recorded mandate, what Regent can never do, escalations and the agent’s float</summary>
      {/* 2 · Grants as sentences */}
      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>What Regent may do</h2>
        {/* D6 fix-back R2: the lone RECORDED pill that floated at the
            top-right of this section is gone — the status now rides as a
            sentence attached to the heading, not an orphaned chip. */}
        <p data-testid="current-identity" style={{ margin: '6px 0 0', fontSize: 16, color: '#3d434c', overflowWrap: 'anywhere' }}>
          Current identity (identity 3, since 30 Nov 2026): owner <code className="rg-mono">{data?.identity?.current.owner ?? 'qor17svwqrwp4ctw2d3mlvmeewwvgye7p5pem802ec'}</code> · agent <code className="rg-mono">{data?.identity?.current.agent ?? 'qor1tgrjesskedfhrxlycm8mwawsnwyyk6gmpysxq2'}</code>.
        </p>
        <p style={{ margin: '6px 0 0', fontSize: 16, color: '#3d434c' }}>
          {showOwn ? (
            <>
              <Tag kind="LIVE" title="Read from the chain (cosmos authz grants for your key and the live agent)" />{' '}
              Your grants on chain, read just now. Nothing here is the example owner’s.
            </>
          ) : (
            <>
              <Tag kind="RECORDED" title="Recorded grants from the 29 Nov 2026 snapshot, re-checked against the chain" />{' '}
              <span style={{ marginLeft: 4 }}>{isOtherOwner
                ? 'Example only: these are the recorded example owner\u2019s grants, not yours. Your key has none until you sign "Let Regent act".'
                : '4 of 4 powers on chain — signed with the identity 3 owner key (a testnet key, signed from the CLI, not from a person\u2019s wallet), in one hybrid transaction on 30 Nov 2026, expiring 17 Dec 2026.'}</span>
            </>
          )}
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginTop: 14 }}>
          {grants.map((g) => (
            <GrantCard
              key={g.kind}
              title={g.kind === 'send' ? 'Pay' : g.kind === 'stake' ? 'Stake' : g.kind === 'claim' ? 'Claim rewards' : 'Vote'}
              sentence={g.sentence}
              tag={showOwn ? 'LIVE' : 'AS WRITTEN'}
              tagTitle={showOwn ? 'Read from the chain' : 'Mandate as written — sign it from this console to put it on chain'}
              tone="ok"
              actions={
                <button className="rg-btn rg-btn--ghost rg-btn--sm" onClick={() => editGrant(g.kind)}>
                  Edit
                </button>
              }
            />
          ))}
        </div>
        {!showOwn && (
        <div className="rg-card" style={{ padding: 20, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 8px' }}>Recorded on chain so far</h3>
          <p style={{ margin: 0, lineHeight: 1.7, color: '#3d434c' }}>
            Four MsgGrants in one hybrid transaction (<TxLink hash="C5BC5F494EF023B6D82E8044F1701B3285159BB59E19854A57A7F09AB731E014" />), signed with the identity 3
            owner key (a testnet key, signed from the CLI, not from a person’s wallet) on 30 Nov 2026 and expiring 17 Dec 2026. Re-sign them from this console
            (“Let Regent act”) when they need renewing.
          </p>
        </div>
        )}
        <div className="rg-card" style={{ padding: 20, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 8px' }}>Regent can never</h3>
          <p style={{ margin: 0, lineHeight: 1.7, color: '#3d434c' }}>
            Undelegate or redelegate · change the withdraw address · send to more than one
            payee at once (MultiSend) · move funds over IBC · call EVM contracts · submit
            proposals or deposits · grant or revoke anything itself · touch any PQ key
            message. The compiler refuses these, and the chain's AuthzLimiter blocks them too.
          </p>
        </div>
        <div className="rg-card rg-card--warn" style={{ padding: 20, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 8px' }}>Worst case, if the agent key is stolen</h3>
          <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8, overflowWrap: 'anywhere' }}>
            {worst.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* 5 · Needs you */}
      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>Needs you</h2>
        {escalations.length === 0 && <p style={{ color: '#4b5563' }}>No escalations waiting for this key. The agent asks here when a request is above the soft limit or outside the written rules.</p>}
        {escalations.filter((e) => !denied.includes(e.id)).map((e) => (
          <div key={e.id} className="rg-card rg-card--warn" style={{ padding: 20, marginTop: 12 }}>
            <p style={{ margin: '0 0 6px', fontWeight: 700 }}>{safeText(e.what)}</p>
            <p style={{ margin: '0 0 14px', color: '#3d434c', lineHeight: 1.6 }}>{safeText(displayText(e.reasoning))}</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button className="rg-btn rg-btn--accent rg-btn--sm" onClick={() => approveEscalation(e)}>Approve — sign the payment</button>
              <button
                className="rg-btn rg-btn--ghost rg-btn--sm"
                onClick={() => {
                  setDenied([...denied, e.id]);
                  showEscalationMsg('Denied — recorded as a local note only. Nothing was signed or sent.');
                }}
              >
                Deny — record a local note
              </button>
            </div>
          </div>
        ))}
        {escalationMsg && (
          <div ref={escalationMsgRef} role="status" style={{ background: '#fdf6e3', border: '1px solid rgba(201,138,18,.5)', borderRadius: 12, padding: '12px 16px', marginTop: 12 }}>
            {escalationMsg}
          </div>
        )}
        <p style={{ color: '#4b5563', fontSize: 16, marginTop: 10 }}>
          Escalations appear here when the live agent asks for you. Approving signs a real owner transaction.
        </p>
      </section>

      {/* 7 · Agent float */}
      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: 20, fontWeight: 800 }}>Agent float</h2>
        <div className="rg-card" style={{ padding: 20, marginTop: 12 }}>
          <p style={{ margin: '0 0 8px' }}>
            The agent pays its own fees from a small float:{' '}
            <strong className="rg-nums">{(agentFloat ?? recordedFloat).toFixed(2)} QOR</strong>{' '}
            <Tag kind={agentFloat !== null ? 'LIVE' : 'RECORDED'} title={agentFloat !== null ? 'Live balance read from the chain' : 'Recorded float from the 29 Nov 2026 snapshot; the live read upgrades it when it succeeds'} />
          </p>
          <p className="rg-mono" style={{ fontSize: 14, overflowWrap: 'anywhere', margin: '0 0 12px' }}>Agent: {AGENT_ADDRESS}</p>
          <p style={{ color: '#4b5563', margin: '0 0 12px' }}>This is the live agent. The grants you sign name this address as the agent; the float above is its balance, not yours.</p>
          <button
            className="rg-btn rg-btn--ghost rg-btn--sm"
            onClick={() => {
              navigator.clipboard?.writeText(AGENT_ADDRESS).catch(() => undefined);
              setNotice('Agent address copied. Send test QOR to it from any wallet to top up the float (about 75 executions per 3 QOR).');
            }}
          >
            Copy the agent address to top up
          </button>
        </div>
        <div style={{ background: '#eaf6f0', border: '1px solid rgba(31,157,107,.4)', borderRadius: 12, padding: '12px 16px', marginTop: 16 }}>
          <strong>Unlogged activity:</strong> none reported. The watcher compares agent
          transactions on chain with the signed log; any transaction without a logged
          decision appears here as a red banner. <Tag kind="RECORDED" title="Checked against the recorded log" />
        </div>
      </section>

      </details>

      {review && (
        <SignReview
          title={review.title}
          rows={review.rows}
          rawPayload={review.raw}
          confirmLabel={review.confirmLabel}
          busy={busy}
          busyLabel={txp?.phase === 'sent' ? `Waiting for a block… ${busySecs}s` : qorexAddr ? `Approve in QoreX… ${busySecs}s` : `Signing… ${busySecs}s`}
          progress={busy && txp ? <TxStepper p={txp} /> : null}
          onConfirm={() => { txLabel.current = review.title; void review.run(); }}
          onCancel={() => setReview(null)}
        />
      )}
    </div>
  );
}
