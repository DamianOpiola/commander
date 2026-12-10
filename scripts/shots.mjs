// Screenshots of the remaining screens (start, country pick, turn report, world) for visual review.
import { chromium, devices } from 'playwright';
const url = process.argv[2] || 'http://127.0.0.1:8090/';
const browser = await chromium.launch();
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', devices['Pixel 7']]]) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block', locale: 'pl-PL' });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.screenshot({ path: `shots/${label}-start.png` });
  await page.getByRole('button', { name: /Mała/ }).click();
  await page.getByRole('button', { name: /Generuj mapę/ }).click();
  const canvas = page.locator('canvas'); await canvas.waitFor();
  const box = await canvas.boundingBox(); await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await page.screenshot({ path: `shots/${label}-pick.png` });
  await page.getByRole('button', { name: /Gram jako/ }).click();
  await page.getByLabel('Gospodarka', { exact: true }).click();
  await page.locator('.action', { hasText: 'Siej zboże' }).getByRole('button', { name: 'Siej' }).click();
  await page.getByLabel('Koniec tury').click();
  await page.locator('section#report').waitFor(); await page.waitForTimeout(600);
  await page.locator('section#report').screenshot({ path: `shots/${label}-report.png` });
  await page.getByLabel('Świat', { exact: true }).click();
  await page.screenshot({ path: `shots/${label}-world.png` });
  await page.getByLabel('Nauka', { exact: true }).click();
  await page.screenshot({ path: `shots/${label}-sci.png` });
  await ctx.close();
}
await browser.close();
console.log('shots written to shots/');
