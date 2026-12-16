/** Unit tests for the pure helpers: OneDrive URL building and smart title / tag extraction.  npm run test:unit */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
const load = async (f) => import('data:text/javascript;base64,' + Buffer.from(transformSync(readFileSync(new URL(`../src/lib/${f}`, import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' }).code).toString('base64'))
const U = await load('onedriveUrl.ts'); const S = await load('smart.ts')
let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }

// ---------------------------------------------------------------- personal site segment
t('segment: dots and @', () => assert.equal(U.personalSegment('Jane.Doe@contoso.com'), 'jane_doe_contoso_com'))
t('segment: hyphens are kept', () => assert.equal(U.personalSegment('anne-marie.smith@contoso.com'), 'anne-marie_smith_contoso_com'))
t('segment: apostrophe', () => assert.equal(U.personalSegment("john.o'brien@contoso.co.uk"), 'john_o_brien_contoso_co_uk'))
t('segment: custom tenant domain with hyphen and subdomain', () => assert.equal(U.personalSegment('a.b@mail.my-bank.example.org'), 'a_b_mail_my-bank_example_org'))

// ---------------------------------------------------------------- base from the different sources
const base = { origin: 'https://contoso-my.sharepoint.com', segment: 'jane_doe_contoso_com' }
t('mySite with trailing slash', () => assert.deepEqual(U.parseOneDriveUrl('https://contoso-my.sharepoint.com/personal/jane_doe_contoso_com/'), base))
t('mySite, mixed case, no slash', () => assert.deepEqual(U.parseOneDriveUrl('https://Contoso-my.sharepoint.com/personal/Jane_Doe_contoso_com'), base))
t('sharing link (:v:/g/personal/...)', () => assert.deepEqual(U.parseOneDriveUrl('https://contoso-my.sharepoint.com/:v:/g/personal/jane_doe_contoso_com/EZx1AbCdEfGhIjK?e=4aBcDe'), base))
t('item web URL', () => assert.deepEqual(U.parseOneDriveUrl('https://contoso-my.sharepoint.com/personal/jane_doe_contoso_com/Documents/Apps/Video%20Recorder/rec-1.webm'), base))
t('custom tenant: host comes from mySite, not from the e-mail domain', () => assert.deepEqual(U.parseOneDriveUrl("https://pncbank-my.sharepoint.com/personal/john_o_brien_pnc_com/"), { origin: 'https://pncbank-my.sharepoint.com', segment: 'john_o_brien_pnc_com' }))
t('sovereign cloud host', () => assert.equal(U.parseOneDriveUrl('https://agency-my.sharepoint.us/personal/a_b_agency_gov/')?.origin, 'https://agency-my.sharepoint.us'))
t('rejects other hosts, http and team sites', () => {
  for (const bad of ['https://evil.example/personal/x_y/', 'http://contoso-my.sharepoint.com/personal/x/', 'https://contoso.sharepoint.com/sites/team/', 'https://contoso-my.sharepoint.com.evil.example/personal/x/', 'javascript:alert(1)', '', null, undefined]) assert.equal(U.parseOneDriveUrl(bad), null, String(bad))
})
t('UPN alone: only *.onmicrosoft.com', () => {
  assert.deepEqual(U.baseFromUpn('Jane.Doe@contoso.onmicrosoft.com'), { origin: 'https://contoso-my.sharepoint.com', segment: 'jane_doe_contoso_onmicrosoft_com' })
  assert.equal(U.baseFromUpn('jane.doe@contoso.com'), null)
  assert.equal(U.baseFromUpn("john.o'brien@pnc.com"), null)
})
t('known host + UPN', () => assert.deepEqual(U.baseFromHostAndUpn('https://pncbank-my.sharepoint.com/:v:/g/personal/someone_else/Eabc', "John.O'Brien@pnc.com"), { origin: 'https://pncbank-my.sharepoint.com', segment: 'john_o_brien_pnc_com' }))

// ---------------------------------------------------------------- folder / file URLs
t('server-relative path', () => assert.equal(U.serverRelative(base, '/Apps/Video Recorder'), '/personal/jane_doe_contoso_com/Documents/Apps/Video Recorder'))
t('folder URL', () => assert.equal(U.folderUrl(base, '/Apps/Video Recorder'),
  'https://contoso-my.sharepoint.com/personal/jane_doe_contoso_com/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Fjane_doe_contoso_com%2FDocuments%2FApps%2FVideo%20Recorder&view=0'))
t('folder URL tolerates missing / doubled slashes', () => assert.equal(U.folderUrl(base, 'Apps//Video Recorder/'), U.folderUrl(base, '/Apps/Video Recorder')))
t('file URL has id + parent', () => assert.equal(U.fileUrl(base, '/Apps/Video Recorder/rec-20261210-1.webm'),
  'https://contoso-my.sharepoint.com/personal/jane_doe_contoso_com/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Fjane_doe_contoso_com%2FDocuments%2FApps%2FVideo%20Recorder%2Frec-20261210-1.webm&parent=%2Fpersonal%2Fjane_doe_contoso_com%2FDocuments%2FApps%2FVideo%20Recorder'))
t('special characters in folder names are encoded', () => {
  const u = U.folderUrl({ origin: 'https://x-my.sharepoint.com', segment: 'john_o_brien_x_com' }, "/Apps/R&D's (new) #1")
  assert.ok(u.endsWith("id=%2Fpersonal%2Fjohn_o_brien_x_com%2FDocuments%2FApps%2FR%26D%27s%20%28new%29%20%231&view=0"), u)
  assert.equal(new URL(u).searchParams.get('id'), "/personal/john_o_brien_x_com/Documents/Apps/R&D's (new) #1")
})
t('root folder', () => assert.ok(U.folderUrl(base, '/').includes('id=%2Fpersonal%2Fjane_doe_contoso_com%2FDocuments&view=0')))
t('ETag -> unique id', () => { assert.equal(U.uniqueIdFromETag('"{4F6B1C2D-0A1B-4C3D-9E8F-001122334455},3"'), '4f6b1c2d-0a1b-4c3d-9e8f-001122334455'); assert.equal(U.uniqueIdFromETag('W/"abc"'), ''); assert.equal(U.uniqueIdFromETag(undefined), '') })
t('embed URL + snippet', () => {
  const src = U.embedUrl(base, '4f6b1c2d-0a1b-4c3d-9e8f-001122334455')
  assert.equal(src, 'https://contoso-my.sharepoint.com/personal/jane_doe_contoso_com/_layouts/15/embed.aspx?UniqueId=4f6b1c2d-0a1b-4c3d-9e8f-001122334455')
  const code = U.embedCode(src, 'Demo "Q4" <b>')
  assert.ok(code.startsWith('<iframe src="https://contoso-my.sharepoint.com/') && !/"Q4"|<b>/.test(code) && code.endsWith('</iframe>'))
})
t('Teams share URL', () => assert.equal(U.teamsShareUrl('https://a.example/x?y=1&z=2', 'Q4 demo'), 'https://teams.microsoft.com/share?href=https%3A%2F%2Fa.example%2Fx%3Fy%3D1%26z%3D2&msgText=Q4%20demo'))

// ---------------------------------------------------------------- smart titles / tags / chapters
const talk = [
  [1000, 'Welcome everyone to the quarterly demo of the new dashboard'],
  [9000, 'The dashboard shows revenue by region and the revenue trend'],
  [18000, 'You can filter the dashboard by region with one click'],
  [50000, 'Next the export to Excel, the Excel export keeps all the filters'],
  [61000, 'The Excel export also works for very large reports'],
  [70000, 'Exporting to Excel takes just a few seconds'],
  [100000, 'Finally the mobile app, the mobile app has offline mode'],
  [112000, 'Offline mode syncs when the phone is back online'],
  [125000, 'Any questions so far about the mobile app'],
].map(([t, text]) => ({ t, text }))
const sug = S.suggest(talk, 135000)
t('smart: 3 to 5 tags, no stop words, the main topics', () => {
  assert.ok(sug.tags.length >= 3 && sug.tags.length <= 5, JSON.stringify(sug.tags))
  for (const x of sug.tags) assert.ok(!['the', 'and', 'welcome', 'everyone', 'questions'].includes(x), x)
  const flat = sug.tags.join(' ')
  assert.ok(/dashboard/.test(flat) && /excel/.test(flat) && /mobile/.test(flat), flat)
})
t('smart: title suggestions', () => { assert.ok(sug.titles.length >= 2 && sug.titles.every((x) => x.length >= 5 && x.length <= 70 && /^[A-Z0-9]/.test(x)), JSON.stringify(sug.titles)) })
t('smart: chapters follow the talk in order', () => {
  assert.ok(sug.chapters.length >= 3, JSON.stringify(sug.chapters))
  assert.deepEqual(sug.chapters.map((c) => c.t), sug.chapters.map((c) => c.t).slice().sort((a, b) => a - b))
  const l = sug.chapters.map((c) => c.label.toLowerCase())
  assert.ok(/dashboard|revenue|region/.test(l[0]) && l.some((x) => /excel|export/.test(x)) && /mobile|offline/.test(l[l.length - 1]), l.join(' | '))
  assert.equal(new Set(l).size, l.length)
})
t('smart: existing tags are not suggested again', () => assert.ok(!S.suggest(talk, 135000, [sug.tags[0]]).tags.includes(sug.tags[0])))
t('smart: nothing from an empty or tiny transcript', () => { assert.deepEqual(S.suggest([], 1000), { titles: [], tags: [], chapters: [] }); assert.deepEqual(S.suggest([{ t: 0, text: 'ok thanks' }], 1000).tags, []) })
t('smart: tf-idf prefers the distinctive term', () => { const m = S.tfidf([['alpha', 'common'], ['beta', 'common'], ['gamma', 'common']]); assert.ok(m.get('alpha') > m.get('common') / 3) })
console.log(`\nPASS - ${n} unit tests`)
console.log('suggestions for the sample talk:', JSON.stringify(sug))
