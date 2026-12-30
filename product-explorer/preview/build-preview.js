// Builds preview/preview.html: the real compiled web part running on sample content, with SharePoint simulated.
// Usage: npm run build && npm run preview
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const dist = fs.readdirSync(path.join(root, 'dist')).filter(f => f.endsWith('.js'));
const bundle = dist.find(f => f.startsWith('product-explorer-web-part_'));
const strings = dist.find(f => f.startsWith('ProductExplorerWebPartStrings_en-us'));
if (!bundle || !strings) throw new Error('Run "npm run build" first.');
const inline = code => `<script>${code.replace(/<\/script/gi, '<\\/script')}</script>`;

function host(content) {
  // Minimal stand-ins for the SharePoint page: an AMD loader, the web part base class and the REST API.
  const site = 'https://contoso.sharepoint.com/sites/demo';
  const options = new URLSearchParams(location.search);
  const link = Url => (Url ? { Url, Description: '' } : null);
  const rows = window.demoRows = {
    MicrosoftProducts: content.products.map((p, i) => ({ ...p, Id: i + 1, OpenUrl: link(p.OpenUrl), LearnUrl: link(p.LearnUrl), IconUrl: null })),
    MicrosoftProductFeatures: content.features.map((f, i) => ({ ...f, Id: i + 1, ProductId: content.products.findIndex(p => p.Title === f.Product) + 1, LearnUrl: null, ReleaseDate: null })),
    ThirdPartyProducts: content.thirdParty.map((p, i) => ({ ...p, Id: i + 1 })),
    FeatureRequests: content.requests.map((r, i) => ({ ...r, Id: i + 1, AuthorId: i % 3 ? 8 : 7, Created: new Date(Date.now() - (20 - i) * 864e5).toISOString() }))
  };
  // ?many adds enough requests of other people to push the sample ones out of the newest 200.
  if (options.has('many')) {
    for (let i = 0; i < 230; i++) {
      rows.FeatureRequests.push({ Title: `Filler request ${i + 1}`, ProductName: i % 2 ? 'Teams' : 'Zoom', ProductType: i % 2 ? 'Microsoft' : 'Third party', RequestType: 'Improvement',
        Description: 'Generated for the preview.', Impact: 'My team', Status: 'New', Response: null, Id: 7 + i, AuthorId: 20 + i % 5, Created: new Date(Date.now() - (230 - i) * 36e5).toISOString() });
    }
  }
  // A test can change rows before the page loads: sessionStorage.demoPatch = '{"1":{"Status":"Done"}}'.
  try {
    const patch = JSON.parse(sessionStorage.getItem('demoPatch') || '{}');
    rows.FeatureRequests.forEach(r => Object.assign(r, patch[r.Id]));
  } catch { /* no patch */ }
  if (options.has('norequests')) { delete rows.FeatureRequests; delete rows.ThirdPartyProducts; }
  // The signed-in person: ?user=8, ?user=5 (no requests), and ?title= to try other display names.
  const users = { 7: 'Sam Rivera', 8: 'Okafor, Chidi', 5: 'Madonna' };
  const me = Number(options.get('user')) || 7;
  window.demoCalls = [];
  window.demoStatus = Number(options.get('status')) || 200;
  const spHttpClient = {
    async get(url) {
      window.demoCalls.push(decodeURIComponent(url));
      if (url.includes('/currentuser')) return { ok: true, status: 200, json: async () => ({ Id: me, Title: options.has('title') ? options.get('title') : users[me] || '' }) };
      let status = window.demoStatus;
      const list = decodeURIComponent(url).match(/GetList\('\/sites\/demo\/Lists\/(\w+)'\)/)[1];
      if (!rows[list]) status = 404;
      let body = { Low: !options.has('reader') ? '4294967295' : list === 'FeatureRequests' ? '3' : '1' };
      const author = (decodeURIComponent(url).match(/AuthorId eq (\d+)/) || [])[1];
      if (author && window.demoFilterStatus) status = window.demoFilterStatus;
      if (status === 200 && list === 'FeatureRequests' && url.includes('/items?')) {
        const skip = Number((url.match(/skip=(\d+)/) || [])[1] || 0);
        const top = author ? 3 : 200; // small pages for the own requests, so paging is really used
        const found = rows[list].filter(r => !author || r.AuthorId === Number(author)).sort((a, b) => b.Id - a.Id);
        body = { value: found.slice(skip, skip + top) };
        if (author && found.length > skip + top) body['@odata.nextLink'] = `${url.split('&skip=')[0]}&skip=${skip + top}`;
      }
      else if (status === 200 && url.includes('/items?')) {
        const skip = Number((url.match(/skip=(\d+)/) || [])[1] || 0);
        body = { value: rows[list].slice(skip, skip + 40) };
        if (rows[list].length > skip + 40) body['@odata.nextLink'] = `${site}/_api/web/GetList('/sites/demo/Lists/${list}')/items?skip=${skip + 40}`;
      }
      return { ok: status === 200, status, json: async () => JSON.parse(JSON.stringify(body)) };
    },
    async post(url, configuration, request) {
      await new Promise(done => setTimeout(done, 400)); // a real save takes a moment
      const status = window.demoPostStatus || 201;
      const list = rows.FeatureRequests;
      const row = { ...JSON.parse(request.body), Id: list.length + 1, AuthorId: me, Status: 'New', Response: null, Created: new Date().toISOString() };
      if (status === 201) list.push(row);
      return { ok: status === 201, status, json: async () => row };
    }
  };
  function BaseClientSideWebPart() { // a function, because the bundle is compiled to ES5
    this.domElement = document.getElementById('app');
    this.properties = { heading: 'What can Microsoft 365 do for you?', siteUrl: '', refreshMinutes: 5 };
    this.context = { spHttpClient, pageContext: { web: { absoluteUrl: site } } };
  }
  const modules = {
    react: window.React,
    'react-dom/client': window.ReactDOM,
    '@microsoft/sp-core-library': { Version: { parse: v => v } },
    '@microsoft/sp-property-pane': {},
    '@microsoft/sp-webpart-base': { BaseClientSideWebPart },
    '@microsoft/sp-http': { SPHttpClient: { configurations: { v1: {} } } }
  };
  window.define = (id, deps, factory) => {
    if (Array.isArray(id)) { modules.ProductExplorerWebPartStrings = deps(); return; }
    const exports = factory(...deps.map(d => modules[d]));
    const part = window.demoPart = new exports.default();
    part.onThemeChanged({ isInverted: options.has('dark') });
    if (options.has('dark')) document.body.style.background = '#1c1f27';
    part.render();
  };
}

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Microsoft Product Explorer preview</title>
<meta name="claude:search" content="Interactive preview of a SharePoint web part that explains Microsoft 365 products and features. Search with suggestions, browse by task, compare products, and switch between light, dark and high contrast. Uses sample content.">
<style>body{margin:0;font-family:"Segoe UI",system-ui,sans-serif}</style></head>
<body><div id="app"></div>
${inline(read('node_modules/react/umd/react.production.min.js'))}
${inline(read('node_modules/react-dom/umd/react-dom.production.min.js'))}
${inline(`(${host.toString()})(${JSON.stringify(JSON.parse(read('provisioning/content.json')))})`)}
${inline(read(`dist/${strings}`))}
${inline(read(`dist/${bundle}`))}
</body></html>`;
fs.writeFileSync(path.join(__dirname, 'preview.html'), html);
console.log('Wrote preview/preview.html');
