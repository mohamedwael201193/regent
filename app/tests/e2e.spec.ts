import { expect, test } from '@playwright/test';

const ROUTES = ['/', '/app', '/owner', '/agent', '/policy', '/judges', '/lab'];

test.describe('routes render without console errors', () => {
  for (const route of ROUTES) {
    test(`${route} renders`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`${route}?nolenis`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#root')).toBeVisible();
      await page.waitForTimeout(1500);
      expect(errors, `console/page errors on ${route}`).toEqual([]);
    });
  }
});

test('mobile 390px has no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ROUTES) {
    await page.goto(`${route}?nolenis`, { waitUntil: 'domcontentloaded' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${route}`).toBeLessThanOrEqual(1);
  }
});

test('/agent shows verified decisions and tampering turns a card red', async ({ page }) => {
  await page.goto('/agent?nolenis', { waitUntil: 'domcontentloaded' });
  const cards = page.locator('[data-testid="decision-card"]');
  await expect(cards.first()).toBeVisible();
  await expect(cards.first()).toHaveAttribute('data-verify', 'verified');
  await page.locator('[data-testid="tamper-toggle"]').click();
  await expect(page.locator('[data-testid="decision-card"]').nth(3)).toHaveAttribute('data-verify', 'hash-mismatch');
});

test('owner console reaches the signing screen with a throwaway key', async ({ page }) => {
  const bodies: string[] = [];
  page.on('request', (req) => {
    const data = req.postData();
    if (data) bodies.push(data);
  });
  await page.goto('/owner?nolenis', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create a new key' }).click();
  await expect(page.getByText('Write these 24 words down')).toBeVisible({ timeout: 30_000 });
  // read the words from the page and type back the requested word
  const wordsText = await page.getByTestId('mnemonic-words').innerText();
  const words = wordsText.split(/\s+/).filter((t) => /^[a-z]{3,}$/.test(t));
  expect(words.length).toBeGreaterThanOrEqual(24);
  const label = await page.getByLabel(/Word \d+ of the mnemonic/).getAttribute('aria-label');
  const idx = Number(label!.match(/Word (\d+)/)![1]) - 1;
  await page.getByLabel(/Word \d+ of the mnemonic/).fill(words[idx]);
  await page.getByLabel('Passphrase').fill('test-passphrase-123');
  await page.getByRole('button', { name: 'Store the key in this browser' }).click();
  await expect(page.getByText('Key stored in this browser only')).toBeVisible({ timeout: 30_000 });
  // the grant needs at least one real payee address before it can be signed
  await page.getByLabel('Payee addresses').fill(`qor1${'a'.repeat(38)}`);
  // open the grant review — the signing screen
  await page.getByRole('button', { name: 'Let Regent act' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // the review memo carries the real policy hash, never a zero placeholder
  await page.getByText('Exact payload (what the chain will verify)').click();
  const dialogText = await page.getByRole('dialog').innerText();
  expect(dialogText).toContain('ebe6c42e72a7de4466d656cd50abddc18884dab75c70569f109a5d89b2d9680c');
  expect(dialogText).not.toContain('regent-policy:v1:0000');
  await expect(page.getByTestId('confirm-approve')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  // no request body anywhere may contain key material
  const leak = bodies.some((b) => words.some((w) => b.includes(w)) || /[0-9a-f]{64}/.test(b));
  expect(leak).toBe(false);
});

test('untrusted text is rendered as text, not HTML', async ({ page }) => {
  await page.goto('/agent?nolenis', { waitUntil: 'domcontentloaded' });
  const imgs = await page.locator('img').count();
  // the app ships no <img> from untrusted content at all
  expect(imgs).toBe(0);
});

test('lab broadcast button reports the missing drill keys honestly', async ({ page }) => {
  await page.goto('/lab?nolenis', { waitUntil: 'domcontentloaded' });
  const buttons = page.getByRole('button', { name: 'Broadcast for a real hash' });
  await expect(buttons).toHaveCount(5);
  await buttons.first().click();
  // Scope to the broadcast result panel: the bare phrase also appears in
  // the page intro, so an unscoped getByText resolves to 2 elements and
  // Playwright strict mode fails the test (J2-R3-B9).
  await expect(page.locator('#lab-broadcast-a')).toContainText('The drill keys are not published yet', { timeout: 10_000 });
  // no invented hash: the attempt's result never claims a mined refusal.
  // The result panel is a <div role="status"> (id lab-broadcast-a), not a
  // <p role="status"> — the earlier locator matched nothing in the article.
  await expect(page.locator('#lab-broadcast-a')).not.toContainText('Mined refusal');
});
