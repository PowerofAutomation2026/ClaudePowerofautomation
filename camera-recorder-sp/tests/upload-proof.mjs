/**
 * Proof that SharePoint uploads (connector "SharePoint", operation CreateFile) leave the code-apps SDK as RAW BYTES.
 *
 *   npm install && npm run test:upload
 *
 * Runs the REAL connector executor of @microsoft/power-apps from node_modules (getClient().executeAsync, the same
 * call the app makes) against a mocked Power Apps host bridge, and inspects the body handed to the host's
 * AppHttpClientPlugin.sendHttpAsync - the last thing the SDK controls before the request goes to the connector.
 *
 *   1. Control: the schema as generated without `format: 'binary'` reproduces the field bug exactly
 *      (1807471 bytes -> 2410008 bytes of JSON text with the {"$content"} envelope).
 *   2. Control: a Blob / Uint8Array value does not help either.
 *   3. Fix: after ensureBinaryBody() from src/services/binaryfix.ts the SharePoint CreateFile body is an
 *      application/octet-stream Blob with exactly the bytes of the recording (same length, EBML header 1A 45 DF A3),
 *      and the same SHA-256 that the app writes into the sidecar and re-checks after the upload.
 *   4. The site: the explicit `dataset` parameter (the chosen site URL) ends up in the request address.
 *
 * What this cannot show: the SharePoint connector itself (a tenant is needed). The app therefore reads every upload
 * back and compares the SHA-256 before it reports "Saved".
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

globalThis.window ??= globalThis                     // the SDK calls window.atob

// ---- mocked Power Apps host (the SDK picks up an injected bridge instead of postMessage to the parent frame)
const sent = []
const store = new Map()
const json = (o) => new TextEncoder().encode(JSON.stringify(o)).buffer
globalThis.powerAppsBridge = {
  async initialize() {},
  async executePluginAsync(plugin, action, params = []) {
    if (plugin === 'AppPowerAppsClientPlugin' && action === 'loadAppConnectionsAsync_v2') {
      return { sharepointonline: { apiId: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', runtimeUrl: 'https://host.invalid/apim/sharepointonline', connectionName: 'conn-1', datasetName: '' } }
    }
    if (plugin === 'AppPowerAppsClientPlugin') return {}
    if (plugin === 'AppIdentityServicePlugin') return 'token'
    if (plugin === 'AppHttpClientPlugin' && action === 'sendHttpAsync') {
      const [request, body] = params
      const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new TextEncoder().encode(String(body ?? ''))
      sent.push({ request, bodyType: body instanceof Blob ? body.type : typeof body, bytes })
      store.set(request.url, bytes)                  // what SharePoint would keep: exactly what arrived
      return [{ status: 200, headers: { 'Content-Type': 'application/json' } }, json({ Id: 'file-1', Name: 'x.webm', Size: bytes.length })]
    }
    return undefined                                  // telemetry etc.
  },
}

const { getClient } = await import('@microsoft/power-apps/data')
const src = transformSync(readFileSync(new URL('../src/services/binaryfix.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' }).code
const { ensureBinaryBody } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))

// ---- the schema shape `pac code add-data-source` produces: a body parameter WITHOUT format: 'binary'
const P = '/{connectionId}/datasets/{dataset}'
const q = (name, required = true) => ({ name, in: 'query', required, type: 'string' })
const pth = (name) => ({ name, in: 'path', required: true, type: 'string' })
const info = { sharepointonline: { tableId: '', apis: {
  CreateFile: { path: `${P}/files`, method: 'POST', parameters: [pth('connectionId'), pth('dataset'), q('folderPath'), q('name'), { name: 'queryParametersSingleEncoded', in: 'query', required: false, type: 'boolean' }, { name: 'body', in: 'body', required: true, type: 'object' }] },
} } }

// ---- a "recording" of exactly the size from the field report, starting with the WebM / EBML magic
const SIZE = 1807471
const video = new Uint8Array(SIZE)
for (let i = 0, x = 12345; i < SIZE; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; video[i] = x >>> 16 }
video.set([0x1a, 0x45, 0xdf, 0xa3], 0)
const b64 = Buffer.from(video).toString('base64')
const sha = (u) => createHash('sha256').update(u).digest('hex')

const client = getClient(info)
const run = async (operationName, parameters) => {
  sent.length = 0
  const res = await client.executeAsync({ connectorOperation: { tableName: 'sharepointonline', operationName, parameters } })
  assert.equal(res.success, true, `executeAsync failed: ${res.error?.message ?? JSON.stringify(res.error)}`)
  const http = sent.at(-1)
  assert.ok(http, 'the SDK did not call sendHttpAsync')
  return { ...http, stored: res.data.Size }
}
const hex = (u) => [...u.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')
const SITE = 'https://contoso.sharepoint.com/sites/Compliance'
const args = { dataset: SITE, folderPath: '/Camera Recordings/jane_doe_contoso_com/2026/12', name: 'rec-1.webm', queryParametersSingleEncoded: true }

console.log(`recording: ${SIZE} bytes, first bytes ${hex(video)}, SHA-256 ${sha(video)}`)

// 1. control - the bug
let r = await run('CreateFile', { ...args, body: b64 })
console.log(`control  base64 string, schema without format   -> ${r.bodyType}, ${r.bytes.length} bytes`)
assert.equal(r.bodyType, 'application/json'); assert.equal(r.bytes.length, b64.length + 2)
r = await run('CreateFile', { ...args, body: { '$content-type': 'video/webm', '$content': b64 } })
console.log(`control  {"$content"} envelope                    -> ${r.bodyType}, ${r.bytes.length} bytes   (the size seen in the field: 2410008)`)
assert.equal(r.bytes.length, 2410008)

// 2. control - typed values are JSON.stringified too
r = await run('CreateFile', { ...args, body: video.subarray(0, 1000) })
console.log(`control  Uint8Array (1000 bytes)                  -> ${r.bodyType}, ${r.bytes.length} bytes`)
assert.equal(r.bodyType, 'application/json'); assert.notEqual(r.bytes.length, 1000)
r = await run('CreateFile', { ...args, body: new Blob([video.subarray(0, 1000)]) })
console.log(`control  Blob (1000 bytes)                        -> ${r.bodyType}, ${r.bytes.length} bytes`)
assert.notEqual(r.bytes.length, 1000)

// 3. the fix: patch the in-memory schema the SDK already holds a reference to
const f1 = ensureBinaryBody(info, 'sharepointonline', 'CreateFile')
assert.equal(f1.patched, true)
assert.equal(ensureBinaryBody(info, 'sharepointonline', 'CreateFile').patched, false)   // idempotent
r = await run('CreateFile', { ...args, body: b64 })
console.log(`FIXED    SharePoint CreateFile: base64 string + format "binary" -> ${r.bodyType}, ${r.bytes.length} bytes, first bytes ${hex(r.bytes)}`)
console.log(`         ${r.request.method} ${r.request.url}`)
assert.equal(r.bodyType, 'application/octet-stream', 'body must be a binary Blob')
assert.equal(r.request.headers['Content-Type'], 'application/octet-stream', 'request header must be binary')
assert.equal(r.request.method, 'POST')
assert.equal(r.bytes.length, SIZE, 'same length as the recording')
assert.deepEqual([...r.bytes.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'EBML header')
assert.ok(Buffer.from(r.bytes).equals(Buffer.from(video)), 'every byte identical')
assert.equal(r.stored, SIZE)
// byte-for-byte post-upload check, as the app does it: hash of what was stored === hash taken before the upload
const kept = store.get(r.request.url)
assert.equal(sha(kept), sha(video), 'SHA-256 of the stored file equals the SHA-256 in the sidecar')
console.log(`         stored SHA-256 ${sha(kept)}  ==  recording SHA-256`)

// 4. the site (dataset) and the folder reach the request address
const u = new URL(r.request.url)
const path = decodeURIComponent(decodeURIComponent(u.pathname))
assert.match(u.pathname, /^\/apim\/sharepointonline\/conn-1\/datasets\/[^/]+\/files$/, u.pathname)
assert.ok(path.includes(`/datasets/${SITE}/files`), `the chosen site must be the dataset: ${u.pathname}`)
assert.equal(u.searchParams.get('folderPath'), args.folderPath)
assert.equal(u.searchParams.get('name'), 'rec-1.webm')
console.log(`         dataset segment as sent: ${u.pathname.split('/datasets/')[1].split('/files')[0]}`)

// 5. a JSON sidecar goes through the same operation as bytes, not as a quoted string
const sidecar = JSON.stringify({ id: 'rec-1', sha256: sha(video), size: SIZE })
r = await run('CreateFile', { ...args, name: 'rec-1.json', body: Buffer.from(sidecar).toString('base64') })
assert.equal(Buffer.from(r.bytes).toString(), sidecar)
console.log(`FIXED    sidecar rec-1.json                        -> ${r.bodyType}, ${r.bytes.length} bytes, parses as JSON: ${JSON.parse(Buffer.from(r.bytes).toString()).id}`)

console.log('\nPASS - the real SDK executor sends SharePoint CreateFile bodies as raw bytes (application/octet-stream), byte for byte.')
