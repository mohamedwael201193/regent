import { chromium } from 'playwright';
const b = await chromium.launch({ args: ['--no-proxy-server'] });
const pg = await b.newPage();
try {
  await pg.goto('https://regent-app-five.vercel.app/?nolenis', { waitUntil: 'domcontentloaded', timeout: 30000 });
  console.log('NO-PROXY live load OK, title:', await pg.title());
} catch (e) { console.log('NO-PROXY failed:', String(e).split('\n')[0]); }
await b.close();
