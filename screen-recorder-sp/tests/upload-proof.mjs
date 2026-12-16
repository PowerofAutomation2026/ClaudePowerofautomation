/**
 * Proof that uploads leave the code-apps SDK as RAW BYTES.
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
 *   3. Fix: after ensureBinaryBody() from src/services/binaryfix.ts the body is an application/octet-stream Blob
 *      with exactly the bytes of the recording (same length, EBML header 1A 45 DF A3).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

globalThis.window ??= globalThis                     // the SDK calls window.atob

// ---- mocked Power Apps host (the SDK picks up an injected bridge instead of postMessage to the parent frame)
const sent = []
const json = (o) => new TextEncoder().encode(JSON.stringify(o)).buffer
globalThis.powerAppsBridge = {
  async initialize() {},
  async executePluginAsync(plugin, action, params = []) {
    if (plugin === 'AppPowerAppsClientPlugin' && action === 'loadAppConnectionsAsync_v2') {
      return { onedriveforbusiness: { apiId: '/providers/Microsoft.PowerApps/apis/shared_onedriveforbusiness', runtimeUrl: 'https://host.invalid/apim/onedriveforbusiness', connectionName: 'conn-1', datasetName: '' } }
    }
    if (plugin === 'AppPowerAppsClientPlugin') return {}
    if (plugin === 'AppIdentityServicePlugin') return 'token'
    if (plugin === 'AppHttpClientPlugin' && action === 'sendHttpAsync') {
      const [request, body] = params
      const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new TextEncoder().encode(String(body ?? ''))
      sent.push({ request, bodyType: body instanceof Blob ? body.type : typeof body, bytes })
      return [{ status: 200, headers: { 'Content-Type': 'application/json' } }, json({ Id: 'file-1', Name: 'x.webm', Size: bytes.length })]
    }
    return undefined                                  // telemetry etc.
  },
}

const { getClient } = await import('@microsoft/power-apps/data')
const src = transformSync(readFileSync(new URL('../src/services/binaryfix.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' }).code
const { ensureBinaryBody } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))

// ---- the schema shape `pac code add-data-source` produced in the field: a body parameter WITHOUT format: 'binary'
const P = '/{connectionId}/datasets/default'
const q = (name) => ({ name, in: 'query', required: true, type: 'string' })
const info = { onedriveforbusiness: { tableId: '', apis: {
  CreateFile: { path: `${P}/files`, method: 'POST', parameters: [{ name: 'connectionId', in: 'path', required: true, type: 'string' }, q('folderPath'), q('name'), { name: 'body', in: 'body', required: true, type: 'object' }] },
  UpdateFile: { path: `${P}/files/{id}`, method: 'PUT', parameters: [{ name: 'connectionId', in: 'path', required: true, type: 'string' }, { name: 'id', in: 'path', required: true, type: 'string' }] },
} } }

// ---- a "recording" of exactly the size from the field report, starting with the WebM / EBML magic
const SIZE = 1807471
const video = new Uint8Array(SIZE)
for (let i = 0, x = 12345; i < SIZE; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; video[i] = x >>> 16 }
video.set([0x1a, 0x45, 0xdf, 0xa3], 0)
const b64 = Buffer.from(video).toString('base64')

const client = getClient(info)
const run = async (operationName, parameters) => {
  sent.length = 0
  const res = await client.executeAsync({ connectorOperation: { tableName: 'onedriveforbusiness', operationName, parameters } })
  assert.equal(res.success, true, `executeAsync failed: ${res.error?.message ?? JSON.stringify(res.error)}`)
  const http = sent.at(-1)
  assert.ok(http, 'the SDK did not call sendHttpAsync')
  return { ...http, stored: res.data.Size }
}
const hex = (u) => [...u.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')
const args = { folderPath: '/Apps/Video Recorder', name: 'x.webm' }

console.log(`recording: ${SIZE} bytes, first bytes ${hex(video)}`)

// 1. control - the bug
let r = await run('CreateFile', { ...args, body: b64 })
console.log(`control  base64 string, schema without format   -> ${r.bodyType}, ${r.bytes.length} bytes`)
assert.equal(r.bodyType, 'application/json'); assert.equal(r.bytes.length, b64.length + 2)
r = await run('CreateFile', { ...args, body: { '$content-type': 'video/webm', '$content': b64 } })
console.log(`control  {"$content"} envelope                    -> ${r.bodyType}, ${r.bytes.length} bytes   (field report: 2410008)`)
assert.equal(r.bytes.length, 2410008)

// 2. control - typed values are JSON.stringified too
r = await run('CreateFile', { ...args, body: video.subarray(0, 1000) })
console.log(`control  Uint8Array (1000 bytes)                  -> ${r.bodyType}, ${r.bytes.length} bytes, starts ${JSON.stringify(Buffer.from(r.bytes.subarray(0, 14)).toString())}`)
assert.equal(r.bodyType, 'application/json'); assert.notEqual(r.bytes.length, 1000)
r = await run('CreateFile', { ...args, body: new Blob([video.subarray(0, 1000)]) })
console.log(`control  Blob (1000 bytes)                        -> ${r.bodyType}, ${r.bytes.length} bytes, body ${JSON.stringify(Buffer.from(r.bytes).toString())}`)
assert.notEqual(r.bytes.length, 1000)

// 3. the fix: patch the in-memory schema the SDK already holds a reference to
const f1 = ensureBinaryBody(info, 'onedriveforbusiness', 'CreateFile')
const f2 = ensureBinaryBody(info, 'onedriveforbusiness', 'UpdateFile')       // no body parameter at all -> one is added
assert.equal(f1.patched, true); assert.equal(f2.patched, true)
assert.equal(ensureBinaryBody(info, 'onedriveforbusiness', 'CreateFile').patched, false)   // idempotent

for (const [op, params] of [['CreateFile', { ...args, body: b64 }], ['UpdateFile', { id: 'file-1', body: b64 }]]) {
  r = await run(op, params)
  console.log(`FIXED    ${op}: base64 string + format "binary"   -> ${r.bodyType}, ${r.bytes.length} bytes, first bytes ${hex(r.bytes)}, ${r.request.method} ${r.request.url}`)
  assert.equal(r.bodyType, 'application/octet-stream', 'body must be a binary Blob')
  assert.equal(r.request.headers['Content-Type'], 'application/octet-stream', 'request header must be binary')
  assert.equal(r.bytes.length, SIZE, 'same length as the recording')
  assert.deepEqual([...r.bytes.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'EBML header')
  assert.ok(Buffer.from(r.bytes).equals(Buffer.from(video)), 'every byte identical')
  assert.equal(r.stored, SIZE)
}
assert.match(r.request.url, /\/conn-1\/datasets\/default\/files\/file-1$/)
console.log('\nPASS - the real SDK executor sends the raw bytes of the recording as application/octet-stream.')
