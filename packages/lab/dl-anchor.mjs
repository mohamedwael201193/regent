// One-off script, kept as the record of how the testnet evidence was made. Not part of the product.
// Reads REGENT_KEYSTORE and REGENT_PASS_FILE (and REGENT_LOG_FILE, DECISION_LOG, OTHER_TARGET for the anchor run) from the environment.
// Open the agent's EVM window scoped to DecisionLog only, anchor the live log on chain, then show a refusal outside the scope.
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, encodeFunctionData, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
const core = await import('@regent/core');
const sdk = await import('@qorechain/sdk');
const EVM='https://evm-testnet.qore.host', REST='https://api-testnet.qore.host', RPC='https://rpc-testnet.qore.host';
const DL=process.env.DECISION_LOG; const OTHER=process.env.OTHER_TARGET;
const f=JSON.parse(fs.readFileSync(process.env.REGENT_KEYSTORE,'utf8'));
const pass=fs.readFileSync(process.env.REGENT_PASS_FILE,'utf8').trim();
const acc=await sdk.deriveUnifiedAccount(core.openKeystoreMnemonic(f,pass),0);
const out=(o)=>console.log(JSON.stringify(o));
const gp=BigInt(await (await fetch(EVM,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_gasPrice',params:[]})})).json().then(r=>r.result));
const logs=fs.readFileSync(process.env.REGENT_LOG_FILE,'utf8').trim().split('\n').map(JSON.parse);
const BLOCKS=3000n, MAXTX=BigInt(process.env.MAX_TXS ?? logs.length+2), GAS=150000n;
const chainC=new core.Chain({ rest: REST, rpc: RPC });
const open=sdk.openEvmWindowMsg({sender:acc.cosmos,blocks:BLOCKS,maxTxs:MAXTX,maxValue:gp*GAS*MAXTX,allowedTargets:[DL]});
const r1=process.env.SKIP_OPEN?{code:0,hash:'(window already open)'}:await core.sendTx(chainC,acc,[open],{gas:800000n,memo:'regent1 target-scoped EVM window: DecisionLog only',mode:'hybrid'});
out({step:'open scoped window',tx:r1.hash,code:r1.code,log:String(r1.rawLog??r1.error??'').slice(0,200)});
if(r1.code!==0) process.exit(1);
const w=await sdk.fetchEvmWindow({rest:REST,address:acc.cosmos});
out({window:JSON.parse(JSON.stringify(w,(k,v)=>typeof v==='bigint'?v.toString():v))});
const chain=defineChain({id:9800,name:'d',nativeCurrency:{name:'QOR',symbol:'QOR',decimals:18},rpcUrls:{default:{http:[EVM]}}});
const wal=createWalletClient({account:privateKeyToAccount(acc.privateKey),chain,transport:http(EVM)});
const pub=createPublicClient({chain,transport:http(EVM)});
const abi=parseAbi(['function record(uint64 seq, bytes32 prev, bytes32 hash)','function countOf(address) view returns (uint64)']);
const start=Number(await pub.readContract({address:DL,abi,functionName:'countOf',args:[acc.evm]}));
const res=[];
for(const e of logs.slice(start)){
  const h=await wal.sendTransaction({to:DL,data:encodeFunctionData({abi,functionName:'record',args:[BigInt(e.seq),'0x'+e.prev,'0x'+e.hash]}),gas:GAS,gasPrice:gp});
  const rc=await pub.waitForTransactionReceipt({hash:h});
  res.push({seq:e.seq,tx:h,status:rc.status,block:String(rc.blockNumber)}); out(res.at(-1));
}
let refused;
try{ const h=await wal.sendTransaction({to:OTHER,value:parseEther('0.001'),gas:21000n,gasPrice:gp}); refused={unexpectedlyAccepted:h}; }
catch(e){ refused={refused:true,details:String(e.details??e.shortMessage??e).slice(0,400)}; }
out({step:'tx to a target outside the window',target:OTHER,...refused});
out({done:true,anchors:res,refused});
