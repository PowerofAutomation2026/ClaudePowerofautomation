// Drives the approval page in headless Chromium (Playwright). Called by test_approval_page.py:
//   node approval_page_browser.cjs <url> <scenario>
// Prints one JSON line: what the page shows, which hosts it talked to, what is left in the browser storage.
const { chromium } = require('playwright');

(async () => {
  const [url, scenario] = process.argv.slice(2);
  const browser = await chromium.launch();
  const out = { requests: [], console: [], scenario };
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('request', r => out.requests.push(r.method() + ' ' + r.url().split('#')[0]));
    page.on('console', m => { if (m.type() === 'error') out.console.push(m.text()); });
    page.on('pageerror', e => out.console.push('pageerror: ' + e.message));
    if (scenario === 'app-js-blocked') await page.route('**/app.js', r => r.abort());
    if (scenario === 'app-js-silent') {                    // the script loads but never does anything: only the watchdog is left
      await page.clock.install();
      await page.route('**/app.js', r => r.fulfill({ contentType: 'application/javascript', body: '' }));
    }
    await page.goto(url);
    if (scenario === 'app-js-silent') {
      out.before = await page.locator('#app').innerText();
      await page.clock.fastForward(21000);
    }
    await page.waitForFunction(() => document.getElementById('app').dataset.state !== 'loading', null, { timeout: 15000 });
    if (scenario === 'approve') {
      await page.fill('#c', 'looks right');
      await page.click('#ok');
      await page.waitForFunction(() => document.getElementById('app').dataset.state === 'decided', null, { timeout: 15000 });
    }
    out.state = await page.locator('#app').getAttribute('data-state');
    out.text = await page.locator('#app').innerText();
    out.url = page.url();
    out.retry = await page.locator('#retry').count();
    out.storage = await page.evaluate(() => JSON.stringify([Object.assign({}, sessionStorage), Object.assign({}, localStorage)]));
    if (scenario === 'retry') {                            // "Sign in again" starts a new sign-in and returns to the same plan
      await page.click('#retry');
      await page.waitForFunction(() => document.getElementById('app').dataset.state === 'plan', null, { timeout: 15000 });
      out.afterRetry = { state: await page.locator('#app').getAttribute('data-state'), url: page.url() };
    }
  } catch (e) {
    out.failure = String(e);
    try { out.text = await (await browser.contexts()[0].pages()[0]).locator('body').innerText(); } catch (_) { /* nothing to add */ }
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify(out));
})();
