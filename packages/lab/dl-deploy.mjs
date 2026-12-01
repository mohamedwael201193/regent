// One-off script, kept as the record of how the testnet evidence was made. Not part of the product.
// Reads REGENT_KEYSTORE and REGENT_PASS_FILE (and REGENT_LOG_FILE, DECISION_LOG, OTHER_TARGET for the anchor run) from the environment.
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
const core = await import('@regent/core');
const sdk = await import('@qorechain/sdk');
const EVM='https://evm-testnet.qore.host', REST='https://api-testnet.qore.host';
const f=JSON.parse(fs.readFileSync(process.env.REGENT_KEYSTORE,'utf8'));
const pass=fs.readFileSync(process.env.REGENT_PASS_FILE,'utf8').trim();
const acc=await sdk.deriveUnifiedAccount(core.openKeystoreMnemonic(f,pass),0);
const bal=await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${acc.cosmos}`)).json();
console.log(JSON.stringify({owner:acc.cosmos,evm:acc.evm,bal:bal.balances}));
if(process.argv[2]!=='go') process.exit(0);
const chainC=new core.Chain({ rest: REST, rpc: 'https://rpc-testnet.qore.host' });
const gp=BigInt(await (await fetch(EVM,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_gasPrice',params:[]})})).json().then(r=>r.result));
const open=sdk.openEvmWindowMsg({sender:acc.cosmos,blocks:200n,maxTxs:2n,maxValue:gp*1500000n*2n});
const r1=await core.sendTx(chainC,acc,[open],{gas:800000n,memo:'regent1 DecisionLog deploy: owner window 2 txs / 200 blocks',mode:'hybrid'});
console.log(JSON.stringify({openWindowTx:r1.hash,code:r1.code,log:String(r1.rawLog??r1.error??'').slice(0,160)}));
const art=JSON.parse(fs.readFileSync('contracts/out/DecisionLog.sol/DecisionLog.json','utf8'));
const chain=defineChain({id:9800,name:'d',nativeCurrency:{name:'QOR',symbol:'QOR',decimals:18},rpcUrls:{default:{http:[EVM]}}});
const w=createWalletClient({account:privateKeyToAccount(acc.privateKey),chain,transport:http(EVM)});
const p=createPublicClient({chain,transport:http(EVM)});
const h=await w.deployContract({abi:art.abi,bytecode:art.bytecode.object,gas:1500000n});
const rc=await p.waitForTransactionReceipt({hash:h});
console.log(JSON.stringify({deployTx:h,status:rc.status,address:rc.contractAddress,block:String(rc.blockNumber)}));
