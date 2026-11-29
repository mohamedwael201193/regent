import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage();
pg.on('requestfailed', r => console.log('REQFAIL', r.url(), '|', r.failure()?.errorText));
pg.on('response', r => { if (r.status() >= 400) console.log('HTTP' + r.status(), r.url()); });
pg.on('console', m => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0, 200)); });
for (const route of ['/', '/judges']) {
  console.log('--- goto', route);
  await pg.goto('http://127.0.0.1:4173' + route + '?nolenis', { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(4000);
}
await b.close();
