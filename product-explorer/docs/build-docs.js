// Builds docs/index.html (the showcase) and docs/demo.html (the live demo) from the real app.
// The pictures in the showcase are not images: they are pieces of the running app, saved as HTML.
// Usage: npm run build && npm run docs    (needs Playwright with Chromium)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
require('../preview/build-preview.js');

const preview = path.join(__dirname, '../preview/preview.html');
const content = JSON.parse(fs.readFileSync(path.join(__dirname, '../provisioning/content.json'), 'utf8'));
const { version } = require('../package.json');

// Runs in the browser: returns the chosen parts of the app as inert HTML inside the app's own root element.
function snapshot(selectors) {
  const root = document.querySelector('[class*=explorer_]');
  root.querySelectorAll('input').forEach(i => {
    i.setAttribute('value', i.value);
    if (i.checked) i.setAttribute('checked', '');
  });
  const shell = root.cloneNode(false);
  selectors.forEach(s => {
    let node = root.querySelector(s);
    if (!node) throw new Error('Not in the app: ' + s);
    node = node.cloneNode(true);
    if (node.tagName === 'DIALOG') {
      const box = document.createElement('div');
      box.className = node.className;
      box.append(...node.childNodes);
      node = box;
    }
    shell.append(node);
  });
  // The same piece can appear more than once on a page, so nothing may carry an id or a group name.
  shell.querySelectorAll('*').forEach(e => {
    ['id', 'for', 'name', 'role', 'href', 'target', 'rel', 'tabindex'].forEach(a => e.removeAttribute(a));
    [...e.attributes].forEach(a => { if (/^aria-(?!pressed|selected|checked)/.test(a.name)) e.removeAttribute(a.name); });
  });
  return shell.outerHTML;
}

(async () => {
  const browser = await chromium.launch();
  const open = async (query = '', before) => {
    const page = await (await browser.newContext({ viewport: { width: 1180, height: 1000 }, reducedMotion: 'reduce' })).newPage();
    if (before) await page.addInitScript(before);
    await page.goto('file://' + preview + query);
    await page.locator('li h3').first().waitFor();
    return page;
  };
  const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const part = c => `[class*="${c}_"]`;

  const pieces = {
    hero: async () => (await open()).evaluate(snapshot, [part('hero')]),
    search: async () => {
      const page = await open('?dark');
      await page.getByRole('combobox').fill('teams');
      await page.getByRole('option').first().waitFor();
      return page.evaluate(snapshot, [part('search')]);
    },
    mine: async () => {
      // A first visit remembers the requests; then one of them gets another status and answer.
      const page = await open();
      await page.waitForTimeout(500);
      await page.evaluate(() => sessionStorage.setItem('demoPatch', JSON.stringify({ 1: { Status: 'Planned', Response: 'Good idea. We start in spring.' } })));
      await page.reload();
      await page.getByText('updated').first().waitFor();
      return page.evaluate(snapshot, [part('mine')]);
    },
    lines: async () => (await open()).evaluate(snapshot, [part('chips'), part('lines')]),
    detail: async () => {
      const page = await open();
      await button(page, 'Teams').click();
      return page.evaluate(snapshot, ['dialog']);
    },
    picker: async () => {
      const page = await open();
      await button(page, 'Request a feature').click();
      await page.getByRole('button', { name: 'Other companies' }).click();
      return page.evaluate(snapshot, ['dialog']);
    },
    requests: async () => {
      const page = await open('?dark');
      await button(page, /^Requests/).click();
      await button(page, /Everyone.s requests/).click();
      return page.evaluate(snapshot, [part('featureGrid')]);
    }
  };
  const looks = { light: ['', false], dark: ['?dark', false], contrast: ['', true], contrastDark: ['?dark', true] };
  Object.keys(looks).forEach(look => {
    pieces[look] = async () => {
      const page = await open(looks[look][0]);
      if (looks[look][1]) {
        await button(page, 'Accessibility').click();
        await page.getByLabel('High contrast').check();
      }
      return page.evaluate(snapshot, [part('line')]);
    };
  });

  const names = Object.keys(pieces);
  const html = {};
  (await Promise.all(names.map(n => pieces[n]()))).forEach((value, i) => { html[names[i]] = value; });
  const css = await (await open()).evaluate(() =>
    [...document.styleSheets].slice(1).map(s => [...s.cssRules].map(r => r.cssText).join('\n')).join('\n'));
  await browser.close();

  const values = {
    ...html, css, version,
    products: content.products.length, features: content.features.length, thirdParty: content.thirdParty.length
  };
  const page = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (all, key) => {
    if (values[key] === undefined) throw new Error('Unknown placeholder ' + all);
    return values[key];
  });
  fs.writeFileSync(path.join(__dirname, 'index.html'), page);
  fs.copyFileSync(preview, path.join(__dirname, 'demo.html'));
  console.log(`Wrote docs/index.html (${Math.round(page.length / 1024)} KB) and docs/demo.html`);
})().catch(e => { console.error(e); process.exit(1); });
