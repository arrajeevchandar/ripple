import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 920 },
  reducedMotion: 'reduce',
});
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.error(e.message);
});
const button = (name) => page.getByRole('button', { name, exact: true });
const shot = async (name) => {
  if (process.env.RIPPLE_SCREENSHOTS)
    await page.screenshot({ path: 'docs/' + name + '.png', animations: 'disabled' });
};
try {
  await page.goto(process.env.RIPPLE_URL || 'http://127.0.0.1:4173');
  await page.locator('.tile').first().waitFor();
  await page.locator('.mini-diff').waitFor();
  await page.waitForLoadState('networkidle');
  await shot('impact');
  assert.equal(await page.locator('.tile').count(), 9);
  assert.equal(await button('3 tests').count(), 1);
  assert.equal(await button('8 affected').count(), 1);
  await button('Add repository').click();
  const dialog = page.getByRole('dialog');
  const access = dialog.getByRole('checkbox', { name: /Use GitHub CLI/ });
  assert.equal(await access.isChecked(), false);
  await access.check();
  await dialog.getByRole('textbox').fill('https://example.com/org/repo');
  await dialog.getByRole('button', { name: 'Add repository' }).click();
  await dialog
    .getByRole('alert')
    .getByText(/absolute local Git root/)
    .waitFor();
  assert.equal(await access.isChecked(), true);
  await button('Close').click();
  await button('View full diff').click();
  await page.locator('.monaco-diff-editor').waitFor();
  await button('Close').click();
  await page.getByText('useCheckout.js', { exact: true }).first().click();
  await page.locator('.identity').getByText('useCheckout.js').waitFor();
  await button('Simulate change').click();
  await button('Run simulation').click();
  await button('Exit simulation').waitFor();
  await button('Exit simulation').click();
  await button('Simulate change').waitFor();
  await button('1 changed').click();
  await page.getByText(/userId → customerId/).waitFor();
  await button('3 tests').click();
  assert.equal(await page.locator('.row').count(), 3);
  await page.getByText('tests/checkout.test.js').waitFor();
  await button('Release plan').click();
  await page.locator('.version').first().waitFor();
  assert.equal(await page.locator('.risk').count(), 2);
  await shot('release');
  await page.getByTitle('Compare revisions').click();
  await page.getByLabel('Target revision').fill('--help');
  await button('Compare').click();
  await page
    .getByRole('alert')
    .getByText(/Invalid revision/)
    .waitFor();
  await button('fix/consumers').click();
  await button('Compare').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await button('Release plan').click();
  await page.locator('.version').last().getByText('No detected conflicts').waitFor();
  await page.getByText(/Bridge both contracts/).waitFor();
  await shot('migration');
  await button('Save report').click();
  const download = page.waitForEvent('download');
  await button('Export JSON').click();
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.equal(exported.versions.newNew.length, 0);
  assert.equal(exported.versions.oldNew.length, 3);
  assert.equal(exported.versions.newOld.length, 3);
  const title = 'Browser regression ' + Date.now();
  await page.locator('[name=title]').fill(title);
  await page.locator('dialog button.primary').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page.locator('nav').getByText('Reports').click();
  await button(title).click();
  await page.locator('.canvas').waitFor();
  await page.locator('nav').getByText('Reports').click();
  await page.locator('.row').filter({ hasText: title }).getByTitle('Delete report').click();
  await button('Confirm delete').click();
  await button(title).waitFor({ state: 'hidden' });
  await page.reload();
  await page.locator('.mini-diff').waitFor();
  await page.getByTitle('Toggle theme').click();
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(650);
  await shot('dark');
  await page.getByTitle('Toggle theme').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(650);
  await shot('mobile');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const tiles = await page
    .locator('.tile')
    .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
  assert.equal(tiles.length, 9);
  for (const [i, a] of tiles.entries()) {
    assert.ok(a.left >= 0 && a.right <= 390, 'Mobile card cropped');
    for (const b of tiles.slice(i + 1))
      assert.ok(
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        'Mobile cards overlap',
      );
  }
  await page.getByTitle('Toggle sidebar').click();
  await page.locator('nav').getByText('History').click();
  await page.getByText('Architecture history').waitFor();
  if (process.env.RIPPLE_TEST_REPOSITORY) {
    await page.getByTitle('Toggle sidebar').click();
    await button('Add repository').click();
    assert.equal(await access.isChecked(), false);
    await dialog.getByRole('textbox').fill(process.env.RIPPLE_TEST_REPOSITORY);
    if (process.env.RIPPLE_TEST_GH === '1') await access.check();
    await dialog.getByRole('button', { name: 'Add repository' }).click();
    await dialog.waitFor({ state: 'hidden', timeout: 80000 });
    const repo = page.getByTitle(process.env.RIPPLE_TEST_REPOSITORY, { exact: true });
    await repo.waitFor();
    await page.locator('.tile').first().waitFor();
    await page.getByTitle('Refresh repository').click();
    await page.getByText('Repository refreshed').waitFor({ timeout: 80000 });
    await page.reload();
    await repo.waitFor();
    await page.locator('.tile').first().waitFor();
  }
  assert.deepEqual(errors, []);
  console.log('Browser workflows passed');
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(0, 1200));
  throw e;
} finally {
  await browser.close();
}
