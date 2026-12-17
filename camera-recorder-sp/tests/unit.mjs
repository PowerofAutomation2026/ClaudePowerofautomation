/** Unit tests: SharePoint paths, the write-once guard (no delete / no update, source AND bundle), SHA-256, presets, smart titles.  npm run test:unit */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { transformSync } from 'esbuild'
globalThis.crypto ??= webcrypto
const root = new URL('../', import.meta.url)
const load = async (f) => import('data:text/javascript;base64,' + Buffer.from(transformSync(readFileSync(new URL(`src/lib/${f}`, root), 'utf8'), { loader: 'ts', format: 'esm' }).code).toString('base64'))
const U = await load('spUrl.ts'); const G = await load('spguard.ts'); const H = await load('hash.ts'); const S = await load('smart.ts')
let n = 0
const t = async (name, fn) => { await fn(); n++; console.log(`ok  ${name}`) }

// ---------------------------------------------------------------- SharePoint paths
const SITE = 'https://contoso.sharepoint.com/sites/Compliance'
await t('site URL: pasted page addresses are cut down to the site', () => {
  assert.equal(U.cleanSiteUrl('https://contoso.sharepoint.com/sites/Compliance/Shared%20Documents/Forms/AllItems.aspx?id=1'), SITE)
  assert.equal(U.cleanSiteUrl('contoso.sharepoint.com/teams/Risk/'), 'https://contoso.sharepoint.com/teams/Risk')
  assert.equal(U.cleanSiteUrl('https://contoso.sharepoint.com/'), 'https://contoso.sharepoint.com')
  for (const bad of ['http://contoso.sharepoint.com/sites/x', 'javascript:alert(1)', '', null]) assert.equal(U.cleanSiteUrl(bad), '')
})
await t('user folder is UPN-safe', () => {
  assert.equal(U.userFolder('Jane.Doe@contoso.com'), 'jane_doe_contoso_com')
  assert.equal(U.userFolder("John.O'Brien@pnc.com"), 'john_o_brien_pnc_com')
  assert.equal(U.userFolder('', 'ABC-123'), 'abc_123')
  assert.equal(U.userFolder('../../etc'), 'etc')
  assert.ok(!/[^a-z0-9_]/.test(U.userFolder('Zoë Müller/..\\x@y.z')))
})
await t('record folder: /<Library>/<user>/<yyyy>/<MM>', () => {
  assert.equal(U.recordFolder('/Camera Recordings', 'jane_doe_contoso_com', '2026-12-16T09:30:00Z'), '/Camera Recordings/jane_doe_contoso_com/2026/12')
  assert.equal(U.recordFolder('Camera Recordings/', 'u', '2027-01-01T00:00:00Z'), '/Camera Recordings/u/2027/01')
})
await t('server-relative path, direct URL, Open in SharePoint', () => {
  const f = '/Camera Recordings/u/2026/12/rec-1.webm'
  assert.equal(U.serverRelative(SITE, f), '/sites/Compliance/Camera Recordings/u/2026/12/rec-1.webm')
  assert.equal(U.directUrl(SITE, f), 'https://contoso.sharepoint.com/sites/Compliance/Camera%20Recordings/u/2026/12/rec-1.webm')
  const o = new URL(U.openInSharePoint(SITE, f))
  assert.equal(o.pathname, '/sites/Compliance/Camera%20Recordings/Forms/AllItems.aspx')
  assert.equal(o.searchParams.get('id'), '/sites/Compliance/Camera Recordings/u/2026/12/rec-1.webm')
  assert.equal(o.searchParams.get('parent'), '/sites/Compliance/Camera Recordings/u/2026/12')
})
await t('REST string literal: apostrophes doubled and encoded', () => { assert.equal(U.restQuote("R&D's"), "'R%26D%27%27s'") })
await t('library names are cleaned', () => { assert.equal(U.cleanLibraryName('  Camera: Recordings/#1. '), 'Camera Recordings 1'); assert.equal(U.cleanLibraryName('..'), '') })
await t('Teams share URL', () => assert.equal(U.teamsShareUrl('https://a.example/x?y=1&z=2', 'Q4 demo'), 'https://teams.microsoft.com/share?href=https%3A%2F%2Fa.example%2Fx%3Fy%3D1%26z%3D2&msgText=Q4%20demo'))

// ---------------------------------------------------------------- SHA-256
await t('sha256: known vectors', async () => {
  assert.equal(await H.sha256Hex(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(await H.sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(await H.sha256Hex(new Blob([new TextEncoder().encode('abc')])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})
await t('sha256: one flipped byte changes the hash; sub-arrays hash only their own bytes', async () => {
  const a = new Uint8Array(100000).map((_, i) => (i * 31) & 255); const b = a.slice(); b[64] ^= 0xff
  assert.notEqual(await H.sha256Hex(a), await H.sha256Hex(b))
  assert.equal(await H.sha256Hex(a.subarray(10, 20)), await H.sha256Hex(a.slice(10, 20)))
})

// ---------------------------------------------------------------- WRITE-ONCE GUARD
const ok = (method, uri, headers) => assert.equal(G.checkRest({ method, uri, headers }), null, `${method} ${uri} should be allowed`)
const no = (method, uri, headers) => assert.notEqual(G.checkRest({ method, uri, headers }), null, `${method} ${uri} must be refused`)
const F = "_api/web/GetFolderByServerRelativePath(decodedurl='%2Fsites%2FC%2FCamera%20Recordings%2Fu')"
await t('guard: reading, create library/folder, helper files, label and share link are allowed', () => {
  ok('GET', '_api/web/lists?$filter=BaseTemplate eq 101'); ok('GET', `${F}/Files?$select=Name`)
  ok('POST', '_api/web/lists'); ok('POST', '_api/web/folders')
  ok('POST', `${F}/Files/add(url='_index.json',overwrite=true)`); ok('POST', `${F}/Files/add(url='_camerarecorder.json',overwrite=true)`)
  ok('POST', "_api/web/lists/getbytitle('Camera%20Recordings')/items(12)/SetComplianceTag"); ok('POST', "_api/web/lists/getbytitle('Camera%20Recordings')/items(12)/ShareLink")
})
await t('guard: nothing that deletes, changes, moves or overwrites a record gets through', () => {
  for (const m of ['DELETE', 'PUT', 'PATCH', 'MERGE', '']) no(m, "_api/web/GetFileByServerRelativePath(decodedurl='/sites/C/L/u/rec-1.webm')")
  no('POST', `${F}/Files/add(url='rec-1.webm',overwrite=true)`)          // a record name: not a helper
  no('POST', `${F}/Files/add(url='rec-1.json',overwrite=true)`)
  no('POST', `${F}/Files/add(url='_index.json',overwrite=true)/ListItemAllFields`)
  no('POST', "_api/web/GetFileByServerRelativePath(decodedurl='/x/rec-1.webm')/recycle"); no('POST', "_api/web/GetFileByServerRelativePath(decodedurl='/x/rec-1.webm')/deleteObject")
  no('POST', "_api/web/GetFileByServerRelativePath(decodedurl='/x/a')/moveto(newurl='/x/b',flags=1)"); no('POST', "_api/web/GetFileByServerRelativePath(decodedurl='/x/a')/$value")
  no('POST', "_api/web/lists/getbytitle('L')/items(3)"); no('POST', "_api/web/lists/getbytitle('L')/items(3)/ValidateUpdateListItem")
  no('POST', "_api/web/lists/getbytitle('L')"); no('POST', '_api/web/lists', { 'X-HTTP-Method': 'DELETE' }); no('POST', '_api/web/lists', { 'IF-MATCH': '*' })
  no('GET', 'https://evil.example/_api/web'); no('POST', '_api/web/recyclebin')
})
await t('guard: helper names start with "_" - record names never do', () => {
  for (const x of ['_index.json', '_playlists.json', '_camerarecorder.json']) assert.ok(G.isHelperName(x))
  for (const x of ['rec-20261216-abc.webm', 'rec-1.json', 'rec-1.note-1.json', '../_x', '_a/b']) assert.ok(!G.isHelperName(x))
})
await t('guard: update / delete connector operations are refused by name', () => {
  for (const op of ['DeleteFile', 'UpdateFile', 'DeleteItem', 'PatchItem', 'PatchFileItem', 'UpdateFileItem', 'MoveFileAsync', 'CopyFileAsync', 'CheckOutFile', 'DiscardFileCheckOut', 'GrantAccess', 'UnshareItem', 'RemoveItem']) assert.ok(G.FORBIDDEN_OPERATION.test(op), op)
  for (const op of ['CreateFile', 'GetFileContentByPath', 'GetFileContent', 'GetFileMetadataByPath', 'GetDataSets', 'GetAllTables', 'ListFolder', 'CreateSharingLink', 'HttpRequest', 'MyProfile_V2', 'SendEmailV2']) assert.ok(!G.FORBIDDEN_OPERATION.test(op), op)
})

// ---- the source: the connector operation table and every caller
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = new URL(f + (statSync(new URL(f, dir)).isDirectory() ? '/' : ''), dir); return p.href.endsWith('/') ? walk(p) : [p] })
const sources = walk(new URL('src/', root)).filter((u) => /\.(ts|tsx)$/.test(u.pathname) && !/\/generated\//.test(u.pathname))
const text = (u) => readFileSync(u, 'utf8')
const connector = text(new URL('src/services/connector.ts', root))
await t('source: the operation table (OPS) holds no delete / update operation', () => {
  const table = connector.slice(connector.indexOf('export const OPS = {'), connector.indexOf('\n}\n', connector.indexOf('export const OPS = {')))
  const keys = [...table.matchAll(/^  (\w+): \(\) =>/gm)].map((m) => m[1])
  assert.ok(keys.length >= 10 && keys.includes('createFile') && keys.includes('httpRequest'), keys.join())
  for (const k of keys) assert.ok(!G.FORBIDDEN_OPERATION.test(k), `OPS.${k}`)
  const names = [...table.matchAll(/norm === '([a-z0-9_]+)'/g), ...table.matchAll(/\/\^\(?([a-z0-9_|]+)/g)].flatMap((m) => m[1].split('|'))
  assert.ok(names.includes('createfile'), names.join())
  for (const x of names) assert.ok(!G.FORBIDDEN_OPERATION.test(x), `operation id ${x}`)
  assert.ok(!/'(PUT|PATCH|DELETE|MERGE)'/.test(table), 'no PUT / PATCH / DELETE / MERGE operation is looked up')
})
await t('source: call() refuses forbidden operations and every verb except GET / POST', () => {
  assert.match(connector, /if \(FORBIDDEN_OPERATION\.test\(o\.op\) \|\| !\['GET', 'POST'\]\.includes\(o\.method\)\) throw new ConnectorError/)
})
const BAD_WORDS = /\b(DeleteFile|UpdateFile|DeleteItem|PatchItem|PatchFileItem|UpdateFileItem|UpdateItem|MoveFile(?:Async)?|CopyFile(?:Async)?|deleteFile|updateFile|deleteRecording|removeRecording|updateRecording|repairRecording|replaceFile|renameFile)\b/
const BAD_VERB = /method:\s*['"`](DELETE|PUT|PATCH|MERGE)['"`]|['"`]X-HTTP-Method['"`]\s*:|['"`]IF-MATCH['"`]\s*:/i
await t('source: no file names a delete / update operation or sends a changing verb', () => {
  for (const u of sources) {
    if (/\/lib\/spguard\.ts$|\/services\/fakecloud\.ts$/.test(u.pathname)) continue        // the guard itself and the dev-only fake
    const s = text(u).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
    assert.ok(!BAD_WORDS.test(s), `${u.pathname}: ${(BAD_WORDS.exec(s) || [])[0]}`)
    assert.ok(!BAD_VERB.test(s), `${u.pathname}: ${(BAD_VERB.exec(s) || [])[0]}`)
    // the only SDK data call is executeAsync (connector operations); the SDK's table-record update / delete API is never used
    // One exception: services/orgconfig.ts creates / changes the two environment-variable rows (the organisation-wide setting). It can never delete.
    const org = /\/services\/orgconfig\.ts$/.test(u.pathname)
    assert.ok(!/\b(deleteRecordAsync|deleteFileOrImage\w*)\b/.test(s), `${u.pathname} uses a delete call of the SDK`)
    if (!org) assert.ok(!/\b(updateRecordAsync|createRecordAsync|sdkClient)\b/.test(s) || /\/services\/connector\.ts$/.test(u.pathname) && !/\b(updateRecordAsync|createRecordAsync)\b/.test(s), `${u.pathname} uses the SDK record API`)
  }
})
await t('source: every "Send an HTTP request" call goes through checkRest', () => {
  const users = sources.filter((u) => /OPS\.httpRequest\(\)/.test(text(u))).map((u) => u.pathname.split('/src/')[1])
  assert.deepEqual(users.filter((f) => !/^(services\/sp\.ts|services\/connector\.ts|pages\/Diagnostics\.tsx)$/.test(f)), [], users.join())
  const sp = text(new URL('src/services/sp.ts', root))
  assert.match(sp, /checkRest\(/); assert.equal((sp.match(/OPS\.httpRequest\(\)/g) || []).length <= 3, true)
})
// ---- the production bundle (after `npm run build`)
const dist = new URL('dist/assets/', root)
if (existsSync(dist)) {
  const js = readdirSync(dist).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dist), 'utf8')).join('\n')
  await t(`bundle (${(js.length / 1024).toFixed(0)} kB): no delete / update operation, no changing verb, guard present`, () => {
    assert.ok(!BAD_WORDS.test(js), `bundle names ${(BAD_WORDS.exec(js) || [])[0]}`)
    // (the SDK's own generic Dataverse record code is part of every code-app bundle; the app never reaches it - see the source test above)
    const verb = /method:\s*['"`](DELETE|PUT|PATCH|MERGE)['"`]|['"`]X-HTTP-Method['"`]\s*:/i
    assert.ok(!verb.test(js), `bundle sends ${(verb.exec(js) || [])[0]}`)
    assert.ok(js.includes('this app only reads and adds'), 'the call() guard is in the bundle')
    assert.ok(js.includes('write-once allow-list'), 'the REST guard is in the bundle')
  })
  await t('bundle: the dev-only fake SharePoint is not in production', () => { assert.ok(!/__fakecloud|contoso\.sharepoint/.test(js)) })
} else console.log('skip bundle checks - run `npm run build` first (npm test does)')

// ---------------------------------------------------------------- presets
const P = await load('presets.ts').catch(() => null)
if (P) await t('presets: three presets with distinct ids', () => { assert.deepEqual(P.PRESETS.map((x) => x.id), ['quick', 'training', 'interview']); assert.equal(P.presetById('interview').id, 'interview') })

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
await t('smart: 3 to 5 tags, no stop words, the main topics', () => {
  assert.ok(sug.tags.length >= 3 && sug.tags.length <= 5, JSON.stringify(sug.tags))
  for (const x of sug.tags) assert.ok(!['the', 'and', 'welcome', 'everyone', 'questions'].includes(x), x)
  const flat = sug.tags.join(' ')
  assert.ok(/dashboard/.test(flat) && /excel/.test(flat) && /mobile/.test(flat), flat)
})
await t('smart: title suggestions', () => { assert.ok(sug.titles.length >= 2 && sug.titles.every((x) => x.length >= 5 && x.length <= 70 && /^[A-Z0-9]/.test(x)), JSON.stringify(sug.titles)) })
await t('smart: chapters follow the talk in order', () => {
  assert.ok(sug.chapters.length >= 3, JSON.stringify(sug.chapters))
  assert.deepEqual(sug.chapters.map((c) => c.t), sug.chapters.map((c) => c.t).slice().sort((a, b) => a - b))
  const l = sug.chapters.map((c) => c.label.toLowerCase())
  assert.ok(/dashboard|revenue|region/.test(l[0]) && l.some((x) => /excel|export/.test(x)) && /mobile|offline/.test(l[l.length - 1]), l.join(' | '))
  assert.equal(new Set(l).size, l.length)
})
await t('smart: existing tags are not suggested again', () => assert.ok(!S.suggest(talk, 135000, [sug.tags[0]]).tags.includes(sug.tags[0])))
await t('smart: nothing from an empty or tiny transcript', () => { assert.deepEqual(S.suggest([], 1000), { titles: [], tags: [], chapters: [] }); assert.deepEqual(S.suggest([{ t: 0, text: 'ok thanks' }], 1000).tags, []) })
await t('smart: tf-idf prefers the distinctive term', () => { const m = S.tfidf([['alpha', 'common'], ['beta', 'common'], ['gamma', 'common']]); assert.ok(m.get('alpha') > m.get('common') / 3) })
// ---------------------------------------------------------------- regressions
const src = (f) => readFileSync(new URL(`src/${f}`, root), 'utf8')
await t('recorder: nothing optional waits before recording (no blocking area step)', () => {
  const r = src('services/recorder.ts')
  assert.ok(!/wait\('region'\)/.test(r), 'the recorder must not wait for an area')
  assert.ok(/Nothing was recorded because the camera stopped before recording began/.test(r))
  assert.ok(!/p === 'armed'\) cancelRecording\(\)/.test(r), 'stop sharing before the start must not end silently')
})
await t('defaults: every optional recording feature is off', () => {
  const m = /DEFAULT_OPTIONS: RecordOptions = (\{[\s\S]*?\})\s*\n\nexport const TEXT_SIZES/.exec(src('lib/settings.ts'))
  const d = new Function(`return ${m[1]}`)()
  for (const k of ['captions', 'introCard', 'outroCard', 'autoPause', 'softFocus']) assert.equal(d[k], false, k)
  assert.equal(d.camFilter, 'none'); assert.equal(d.facing, 'user')
  assert.equal(d.prompter.on, false); assert.equal(d.preset, '')
  assert.equal(d.mode, 'standard'); assert.equal(d.social.endCard, false); assert.equal(d.social.hook, ''); assert.deepEqual(d.testimonial.questions, [])
})
await t('record page: Start is not disabled by the consent box', () => assert.ok(!/disabled=\{blocked/.test(src('pages/Record.tsx'))))
await t('connector: built-in SharePoint actions cover what the app needs and nothing that changes a file', () => {
  const c = src('services/connector.ts')
  const b = c.slice(c.indexOf('const BUILTIN_SP'), c.indexOf('const BUILTIN_SP') + 6000)
  for (const op of ['GetDataSets', 'CreateFile', 'GetFileContentByPath', 'HttpRequest']) assert.ok(b.includes(op), op)
  assert.ok(!/DeleteFile|UpdateFile|MoveFile|CopyFile|PatchItem|DeleteItem/.test(b))
})
await t('org setup: the only table writes go to the two environment-variable tables', () => {
  const o = src('services/orgconfig.ts')
  assert.ok(/async function writeRow\(t: 'def' \| 'val',/.test(o))
  assert.equal((o.match(/createRecordAsync|updateRecordAsync/g) || []).length, 2, 'exactly one create and one update call')
  assert.ok(!/deleteRecord/.test(o))
  for (const n of ['vr_CameraRecorderSiteUrl', 'vr_CameraRecorderLibrary', 'vr_CameraRecorderRetentionLabel']) assert.ok(o.includes(n), n)
  assert.ok(!/siteUrl"\s*:\s*"https/.test(src('config/storage.json')), 'no site is baked into the package')
})
console.log('suggestions for the sample talk:', JSON.stringify(sug))

// ---------------------------------------------------------------- camera edition
const walk2 = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk2(new URL(`${e.name}/`, d)) : [new URL(e.name, d)]))
await t('camera only: no screen capture anywhere in the source', () => {
  for (const u of walk2(new URL('src/', root)).filter((u) => /\.(ts|tsx)$/.test(u.pathname) && !/\/generated\//.test(u.pathname))) {
    const m = /getDisplayMedia|display-capture|captureController|popout/i.exec(readFileSync(u, 'utf8'))
    assert.ok(!m, `${u.pathname.split('/src/')[1]} mentions ${m && m[0]}`)
  }
})
await t('camera only: no screen capture in the bundle', () => {
  const dir = new URL('dist/assets/', root)
  if (!existsSync(dir)) return
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) assert.ok(!/getDisplayMedia|display-capture/.test(readFileSync(new URL(f, dir), 'utf8')), f)
})
await t('review: no warning banner, no Save anyway / Check again / Download raw', () => {
  const r = src('pages/Record.tsx') + src('services/recorder.ts')
  assert.ok(!/save-anyway|Save anyway|Check again|download-raw|unverified/.test(r))
  assert.ok(/Nothing was recorded - please try again/.test(r))
  assert.ok(/fixWebmDuration\(blob, finalMs\)/.test(r), 'saved WebM files get a duration')
})
await t('separate from the screen edition: env vars, marker file, local storage prefix', () => {
  assert.ok(/vr_CameraRecorderSiteUrl.*vr_CameraRecorderLibrary.*vr_CameraRecorderRetentionLabel/.test(src('services/orgconfig.ts')))
  assert.ok(/MARKER = '_camerarecorder\.json'/.test(src('services/location.ts')))
  assert.ok(/'cr-anon'/.test(src('lib/scope.ts')))
  assert.ok(!/ScreenRecorder|_screenrecorder|'sr[-.]/.test(walk2(new URL('src/', root)).filter((u) => /\.(ts|tsx|json)$/.test(u.pathname)).map((u) => readFileSync(u, 'utf8')).join('\n')))
})
// ---------------------------------------------------------------- playback (1.0.1)
await t('guard: the content of a file may be READ through REST ($value), never written', () => {
  const V = "_api/web/GetFileByServerRelativePath(decodedurl='/sites/C/Camera Recordings/u/rec-1.mp4')/$value"
  assert.equal(G.checkRest({ method: 'GET', uri: V, headers: { accept: '*/*' } }), null)
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'MERGE']) assert.ok(G.checkRest({ method: m, uri: V }), m)
  assert.ok(G.checkRest({ method: 'GET', uri: V, headers: { 'X-HTTP-Method': 'PUT' } }))
})
await t('playback: three ways to read, data: URL fallback, Watch in SharePoint, nothing silent', () => {
  assert.ok(/GetFileContentByPath[\s\S]*GetFileContent \(by id\)[\s\S]*Send an HTTP request \(\$value\)/.test(src('services/sp.ts')))
  assert.ok(/blobToDataUrl/.test(src('components/common.tsx')) && /onError=\{failed\}/.test(src('components/common.tsx')))
  assert.ok(/watch-in-sp/.test(src('components/PlayerModal.tsx')) && /Loading video from SharePoint/.test(src('services/library.ts')))
  assert.ok(/ensureRawResponse/.test(src('services/connector.ts')))
})
// ---------------------------------------------------------------- recording modes (1.1)
await t('modes: every mode records through the same pipeline; a testimonial always needs consent', () => {
  const r = src('services/recorder.ts')
  assert.ok(/consentNeeded = \(\) => settingsStore\.get\(\)\.requireConsent \|\| optionsStore\.get\(\)\.mode === 'testimonial'/.test(r))
  assert.ok(/if \(consentNeeded\(\) && !consentStore\.get\(\)\) \{ nudgeConsent\(\); return \}/.test(r))
  assert.ok(/\|\| mode !== 'standard'/.test(r), 'the styled modes never record the raw camera track')
  assert.ok(/SOCIAL_SIZE\[o\.social\.aspect\]\.w/.test(r))
  const ty = src('types.ts')
  assert.ok(/'9:16': \{ w: 1080, h: 1920/.test(ty) && /'1:1': \{ w: 1080, h: 1080/.test(ty) && /'4:5': \{ w: 1080, h: 1350/.test(ty))
  assert.ok(/mode: result\.mode && result\.mode !== 'standard' \? result\.mode : undefined/.test(src('pages/Record.tsx')), 'the mode goes into the sidecar')
})
await t('modes: background replacement runs from the app\'s own files - no CDN, no trademark drawing', () => {
  const g = src('services/segment.ts'), m = src('services/modes.ts')
  assert.ok(!/https?:\/\//.test(g) && !/https?:\/\//.test(m.replace(/replace\(\/\^https\?:.*$/m, '')), 'no absolute URL in the mode code')
  assert.ok(/new URL\('mediapipe\/', document\.baseURI\)/.test(g) && /wasmBlocked/.test(g) && /unavailable\(/.test(g))
  assert.ok(existsSync(new URL('public/mediapipe/selfie_segmenter.tflite', root)), 'the model is part of the app')
  const dist = new URL('dist/', root)
  if (existsSync(dist) && process.env.CR_NO_MEDIAPIPE !== '1') {
    for (const f of ['mediapipe/selfie_segmenter.tflite', 'mediapipe/wasm/vision_wasm_internal.js', 'mediapipe/wasm/vision_wasm_internal.wasm']) assert.ok(existsSync(new URL(f, dist)), `dist/${f}`)
    const js = walk2(dist).filter((u) => /\.js$/.test(u.pathname)).map((u) => readFileSync(u, 'utf8')).join('\n')
    assert.ok(!/cdn\.jsdelivr|unpkg\.com|storage\.googleapis|gstatic\.com/.test(js), 'the bundle names no CDN')
  }
})
console.log(`\nPASS - ${n} unit tests`)
