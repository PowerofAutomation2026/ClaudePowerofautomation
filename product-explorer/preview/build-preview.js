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
  if (options.has('norequests')) { delete rows.FeatureRequests; delete rows.ThirdPartyProducts; }
  window.demoStatus = Number(options.get('status')) || 200;
  const spHttpClient = {
    async get(url) {
      if (url.includes('/currentuser')) return { ok: true, status: 200, json: async () => ({ Id: 7 }) };
      let status = window.demoStatus;
      const list = decodeURIComponent(url).match(/GetList\('\/sites\/demo\/Lists\/(\w+)'\)/)[1];
      if (!rows[list]) status = 404;
      let body = { Low: !options.has('reader') ? '4294967295' : list === 'FeatureRequests' ? '3' : '1' };
      if (status === 200 && list === 'FeatureRequests' && url.includes('/items?')) body = { value: rows[list].slice().reverse() };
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
      const row = { ...JSON.parse(request.body), Id: list.length + 1, AuthorId: 7, Status: 'New', Response: null, Created: new Date().toISOString() };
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
