import { chromium } from 'playwright';
const b = await chromium.launch();
for (const url of ['https://example.com/', 'https://api-testnet.qore.host/cosmos/base/tendermint/v1beta1/node_info', 'https://regent-monitor-api.onrender.com/feed']) {
  const pg = await b.newPage();
  try {
    const r = await pg.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    console.log('OK', url, '->', r.status());
  } catch (e) { console.log('FAIL', url, '->', String(e).split('\n')[0]); }
  await pg.close();
}
await b.close();
