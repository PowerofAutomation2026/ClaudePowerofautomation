/**
 * Proof that a video read from SharePoint through the code-apps SDK comes back BYTE FOR BYTE.
 *
 *   npm install && npm run test:download
 *
 * Runs the REAL connector executor of @microsoft/power-apps (getClient().executeAsync) against a mocked Power Apps
 * host that answers GetFileContentByPath with the bytes of a video and a given Content-Type, then decodes what
 * executeAsync returned with the app's decoder (src/services/decode.ts) and compares the SHA-256 with the upload.
 *
 *   application/octet-stream           -> the SDK returns a Uint8Array
 *   video/mp4, video/webm              -> the SDK returns a string with one character per byte
 *   the same with a declared response  -> the SDK answers "Invalid response" (it JSON.parses the bytes);
 *     type in the schema (responseInfo)   ensureRawResponse() from src/services/binaryfix.ts removes the declaration
 *   image/...                          -> base64 string
 *   no Content-Type                    -> success with data undefined (the app then tries the next way to read)
 *
 * What this cannot show: which Content-Type the real connector sends, and the host bridge itself (a tenant is needed).
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

globalThis.window ??= globalThis
let answer = { type: 'application/octet-stream', bytes: new Uint8Array() }
const asked = []
globalThis.powerAppsBridge = {
  async initialize() {},
  async executePluginAsync(plugin, action, params = []) {
    if (plugin === 'AppPowerAppsClientPlugin' && action === 'loadAppConnectionsAsync_v2') return { sharepointonline: { apiId: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', runtimeUrl: 'https://host.invalid/apim/sharepointonline', connectionName: 'conn-1', datasetName: '' } }
    if (plugin === 'AppPowerAppsClientPlugin') return {}
    if (plugin === 'AppIdentityServicePlugin') return 'token'
    if (plugin === 'AppHttpClientPlugin' && action === 'sendHttpAsync') {
      asked.push(params[0])
      const buf = answer.bytes.buffer.slice(answer.bytes.byteOffset, answer.bytes.byteOffset + answer.bytes.byteLength)
      return [{ status: 200, headers: answer.type ? { 'Content-Type': answer.type } : {} }, buf]
    }
    return undefined
  },
}
const { getClient } = await import('@microsoft/power-apps/data')
const load = async (f) => import('data:text/javascript;base64,' + Buffer.from(transformSync(readFileSync(new URL(`../src/services/${f}`, import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' }).code).toString('base64'))
const { toBytes, describeShape } = await load('decode.ts')
const { ensureRawResponse, cloneRawOperation } = await load('binaryfix.ts')

const P = '/{connectionId}/datasets/{dataset}'
const q = (name, required = false) => ({ name, in: 'query', required, type: 'string' })
const pth = (name) => ({ name, in: 'path', required: true, type: 'string' })
const info = { sharepointonline: { tableId: '', apis: {
  GetFileContentByPath: { path: `${P}/GetFileContentByPath`, method: 'GET', parameters: [pth('connectionId'), pth('dataset'), q('path', true), q('inferContentType'), q('queryParametersSingleEncoded')] },
  GetFileContentByPathTyped: { path: `${P}/GetFileContentByPath`, method: 'GET', parameters: [pth('connectionId'), pth('dataset'), q('path', true), q('inferContentType'), q('queryParametersSingleEncoded')], responseInfo: { 200: { type: 'string', format: 'binary' }, default: { type: 'object' } } },
  HttpRequest: { path: `${P}/httprequest`, method: 'POST', parameters: [pth('connectionId'), pth('dataset'), { name: 'parameters', in: 'body', required: true, type: 'object' }], responseInfo: { 200: { type: 'object' } } },
} } }
const client = getClient(info)
const sha = (u) => createHash('sha256').update(u).digest('hex')
const hex = (u) => [...u.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')
const make = (size, magic) => { const u = new Uint8Array(size); for (let i = 0, x = 4711; i < size; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; u[i] = x >>> 16 } u.set(magic, 0); return u }
const WEBM = make(1807471, [0x1a, 0x45, 0xdf, 0xa3]), MP4 = make(2500003, [0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70])
const SITE = 'https://contoso.sharepoint.com/sites/Compliance'
const read = (op, extra = {}) => client.executeAsync({ connectorOperation: { tableName: 'sharepointonline', operationName: op, parameters: op.startsWith('HttpRequest') ? { dataset: SITE, parameters: { method: 'GET', uri: "_api/web/GetFileByServerRelativePath(decodedurl='/sites/Compliance/Screen Recordings/u/rec-1.mp4')/$value" } } : { dataset: SITE, path: '/Screen Recordings/u/2026/12/rec-1.mp4', inferContentType: false, queryParametersSingleEncoded: true, ...extra } } })
let n = 0
const same = async (label, res, video) => {
  assert.equal(res.success, true, `${label}: executeAsync failed - ${res.error?.message}`)
  const bytes = await toBytes(res.data)
  assert.equal(bytes.length, video.length, `${label}: length`)
  assert.equal(sha(bytes), sha(video), `${label}: SHA-256`)
  console.log(`OK    ${label.padEnd(58)} SDK returned ${describeShape(res.data).padEnd(34)} -> ${bytes.length} bytes, ${hex(bytes)}, SHA-256 equal`); n++
}

for (const [name, video, type] of [['WebM', WEBM, 'video/webm'], ['MP4', MP4, 'video/mp4']]) {
  answer = { type: 'application/octet-stream', bytes: video }
  await same(`${name} as application/octet-stream`, await read('GetFileContentByPath'), video)
  answer = { type, bytes: video }
  await same(`${name} as ${type}`, await read('GetFileContentByPath'), video)
  answer = { type: `${type}; charset=binary`, bytes: video }
  await same(`${name} as ${type}; charset=binary`, await read('GetFileContentByPath'), video)
}
assert.match(asked.at(-1).url, /GetFileContentByPath\?path=%2FScreen%20Recordings%2Fu%2F2026%2F12%2Frec-1\.mp4&inferContentType=false/, `request address: ${asked.at(-1).url}`)
console.log(`      GET ${asked.at(-1).url}`)

// the trap: a declared response type makes the SDK JSON.parse the video
answer = { type: 'video/mp4', bytes: MP4 }
let r = await read('GetFileContentByPathTyped')
assert.equal(r.success, false, 'control: with responseInfo the SDK must refuse a video/mp4 answer')
console.log(`trap  MP4 as video/mp4, schema declares a response type      SDK answered success:false "${r.error?.message}"`)
assert.equal(ensureRawResponse(info, 'sharepointonline', 'GetFileContentByPathTyped').patched, true)
assert.equal(ensureRawResponse(info, 'sharepointonline', 'GetFileContentByPathTyped').patched, false)   // idempotent
await same('FIXED the same call after ensureRawResponse()', await read('GetFileContentByPathTyped'), MP4)

// "Send an HTTP request" ($value) through the copy without a response type
r = await read('HttpRequest')
assert.equal(r.success, false, 'control: HttpRequest with responseInfo refuses the video')
assert.equal(cloneRawOperation(info, 'sharepointonline', 'HttpRequest', 'HttpRequest__bytes'), true)
await same('HttpRequest__bytes ($value) as video/mp4', await read('HttpRequest__bytes'), MP4)
answer = { type: 'application/octet-stream', bytes: MP4 }
await same('HttpRequest__bytes ($value) as application/octet-stream', await read('HttpRequest__bytes'), MP4)

// other shapes
answer = { type: 'image/png', bytes: WEBM }
await same('bytes answered as image/png (SDK: base64)', await read('GetFileContentByPath'), WEBM)
answer = { type: '', bytes: MP4 }
r = await read('GetFileContentByPath')
assert.equal(r.success, true); assert.equal(r.data, undefined)
console.log('note  no Content-Type header                                   SDK returned success with data undefined -> the app tries the next way')

// shapes that do not come from this SDK version but are decoded all the same
const b64 = Buffer.from(MP4).toString('base64')
for (const [label, v] of [['ArrayBuffer', MP4.buffer.slice(0)], ['Blob', new Blob([MP4])], ['base64 string', b64], ['data URI', `data:video/mp4;base64,${b64}`], ['{$content} envelope', { '$content-type': 'video/mp4', $content: b64 }], ['array of numbers', Array.from(MP4.subarray(0, 5000))], ['index-keyed object', Object.fromEntries(Array.from(MP4.subarray(0, 5000)).entries())]]) {
  const want = /array|index/.test(label) ? MP4.subarray(0, 5000) : MP4
  const got = await toBytes(v)
  assert.equal(sha(got), sha(want), label); n++
}
console.log(`OK    also decoded: ArrayBuffer, Blob, base64 string, data URI, {$content}, number array, index-keyed object`)
console.log(`\nPASS - ${n} download checks: what the real SDK executor returns for a video decodes to the uploaded bytes (same SHA-256).`)
