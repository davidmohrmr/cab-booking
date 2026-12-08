// Dev helper: screenshots via headless Chrome (playwright-core). Output: screenshots-review/
process.loadEnvFile(__dirname + '/../.env');
const { chromium } = require('playwright-core');
const base = 'http://localhost:' + (process.env.PORT || 3000);
const out = __dirname + '/../screenshots-review/';
const tom = new Date(Date.now() + 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(base + '/');
  await page.screenshot({ path: out + '01-customer-booking-mobile-top.png' });
  await page.selectOption('#trip', 'airport');
  await page.fill('#date', tom);
  await page.waitForSelector('.slot');
  await page.locator('.slot', { hasText: '11:00 AM' }).click();
  await page.fill('[name=pickup]', '22 Maple Street'); await page.fill('[name=dropoff]', 'Regional Airport');
  await page.fill('[name=name]', 'Jamie Rivera'); await page.fill('[name=phone]', '555-777-1234');
  await page.screenshot({ path: out + '02-customer-booking-mobile-full.png', fullPage: true });
  // Confirmation (a real booking, deleted with the sample data afterwards)
  await page.click('#submitbtn'); await page.waitForURL('**/booking/**');
  await page.screenshot({ path: out + '03-customer-confirmation-mobile.png', fullPage: true });
  // Driver
  const d = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
  const dp = await d.newPage();
  await dp.goto(base + '/driver'); await dp.screenshot({ path: out + '04-driver-login-mobile.png' });
  await dp.fill('[name=password]', process.env.DRIVER_PASSWORD); await dp.click('button.btn'); await dp.waitForURL('**/driver');
  await dp.screenshot({ path: out + '05-driver-dashboard-mobile.png', fullPage: true });
  await dp.goto(base + '/driver/settings'); await dp.screenshot({ path: out + '07-driver-settings-mobile.png', fullPage: true });
  const w = await browser.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
  const wp = await w.newPage();
  await wp.goto(base + '/driver'); await wp.fill('[name=password]', process.env.DRIVER_PASSWORD); await wp.click('button.btn'); await wp.waitForURL('**/driver');
  await wp.screenshot({ path: out + '06-driver-dashboard-desktop.png', fullPage: true });
  await wp.goto(base + '/driver/settings'); await wp.screenshot({ path: out + '08-driver-settings-desktop.png', fullPage: true });
  await browser.close(); console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });
