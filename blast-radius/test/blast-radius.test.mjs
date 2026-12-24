import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createSimulator } from '../simulator/server.mjs'
import { createApp, configFromEnv } from '../app/server.mjs'
import { safeNext, collect } from '../app/lib/collect.mjs'
import { buildModel, impact } from '../app/lib/engine.mjs'

const KEY = 'test-app-key-0123456789', SIM = 'test-sim-key'
let sim, app, simUrl, url, dir, cfg
const up = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)))
const api = async (p, b, key = KEY) => { const r = await fetch(url + p, { method: b ? 'POST' : 'GET', headers: { 'x-api-key': key }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) } }
const dev = async (label) => (await api('/api/state')).body.nodes.find((n) => n.label === label).id
const names = (l) => l.map((x) => x.name).sort()
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'br-'))
  sim = createSimulator({ key: SIM, ratePerSecond: 5000 }); simUrl = await up(sim)
  cfg = await configFromEnv({ APP_KEY: KEY, SIMULATOR_URL: simUrl, SIM_API_KEY: SIM, DATA_DIR: dir })
  app = createApp(cfg); url = await up(app)
})
after(async () => { sim.close(); app.close(); await rm(dir, { recursive: true }) })

test('everything except the page needs the access key', async () => {
  for (const p of ['/api/state', '/mcp']) assert.equal((await api(p, undefined, 'wrong')).status, 401)
  assert.equal((await fetch(url + '/')).status, 200)
  assert.equal((await fetch(url + '/..%2fserver.mjs')).status, 404)
  assert.throws(() => createApp({ ...cfg, appKey: '' }), /APP_KEY/)
})

test('Dallas server switch: stops what depends on it, not what does not', async () => {
  const { body } = await api('/api/impact', { nodes: [await dev('DAL-SW-SRV-01')] })
  assert.deepEqual(names(body.down), ['Approve invoices', 'Consolidation export', 'Credit check on new order', 'Expense Tracker', 'Order Status Copilot', 'Sync stock to ERP'])
  assert.equal(body.summary.costPerHour, 3200 + 1800 + 2600 + 900 + 1400 + 1900)
  assert.deepEqual(names(body.unknown), ['Contract archive sync'], 'an unmapped gateway is reported as unknown, never as safe')
  assert.ok(!names(body.down).includes('Legacy tax export'), 'stopped flows are ignored')
})

test('redundancy is respected', async () => {
  for (const d of ['CHI-MX-01', 'CHI-CORE-01', 'DAL-CORE-01']) assert.equal((await api('/api/impact', { nodes: [await dev(d)] })).body.summary.down, 0, d)
  assert.ok((await api('/api/impact', { nodes: [await dev('CHI-MX-01'), await dev('CHI-MX-02')] })).body.summary.down === 7)
  const sw = (await api('/api/impact', { nodes: [await dev('CHI-SW-SRV-02')] })).body
  assert.deepEqual(names(sw.down), ['Post payments to SAP'])
  assert.ok(names(sw.degraded).includes('Nightly ledger load'), 'one of two gateway servers lost')
})

test('one of two internet lines is harmless, both are not', async () => {
  const n = (await api('/api/state')).body.nodes.filter((x) => x.kind === 'wan' && x.site === 'Dallas HQ').map((x) => x.id)
  assert.equal(n.length, 2)
  assert.equal((await api('/api/impact', { nodes: [n[0]] })).body.summary.down, 0)
  assert.equal((await api('/api/impact', { nodes: n })).body.summary.down, 6)
})

test('lab: breaking a switch shows a live incident with one cause, repair clears it', async () => {
  const id = await dev('PHX-SW-01')
  let s = (await api('/api/lab', { action: 'break', target: id })).body
  assert.ok(s.nodes.filter((n) => n.status === 'offline' && n.kind !== 'host').length > 1, 'devices behind it are offline too')
  assert.deepEqual(s.incident.targets.map((t) => t.label), ['PHX-SW-01'])
  assert.deepEqual(names(s.incident.down), ['Inventory Scanner', 'Release pick lists', 'Sync stock to ERP'])
  assert.deepEqual(s.alerts.map((a) => a.test), ['Chicago DC > WMS (Phoenix)'])
  const extra = (await api('/api/impact', { nodes: [await dev('DAL-SW-SRV-01')] })).body
  assert.ok(!names(extra.down).includes('Sync stock to ERP') && names(extra.already).includes('Sync stock to ERP'), 'already-broken flows are not blamed on the next failure')
  s = (await api('/api/lab', { action: 'reset' })).body
  assert.equal(s.incident, null)
})

test('lab: a dead internet line and a dead firewall are told apart', async () => {
  const wan = (await api('/api/state')).body.nodes.find((n) => n.kind === 'wan' && n.site === 'Phoenix Warehouse').id
  let s = (await api('/api/lab', { action: 'break', target: wan })).body
  assert.deepEqual(s.incident.targets.map((t) => t.kind), ['wan'])
  await api('/api/lab', { action: 'reset' })
  s = (await api('/api/lab', { action: 'break', target: await dev('PHX-MX-01') })).body
  assert.deepEqual(s.incident.targets.map((t) => t.label), ['PHX-MX-01'])
  await api('/api/lab', { action: 'reset' })
  assert.equal((await api('/api/lab', { action: 'break', target: 'dev:nope' })).status, 400)
})

test('confirming a mapping turns unknown into a real answer and survives a restart', async () => {
  const s = (await api('/api/state')).body
  const gap = s.machines.find((m) => !m.nodeId)
  assert.equal(gap.machine, 'LEGAL-VM-07')
  assert.equal((await api('/api/mappings', { machine: gap.key, client: 'made-up' })).status, 400)
  await api('/api/mappings', { machine: gap.key, client: s.candidates.find((c) => c.label.startsWith('VMware-9f2c41')).key })
  const other = createApp(cfg); const keep = url; url = await up(other)
  assert.deepEqual(names((await api('/api/impact', { nodes: [await dev('DAL-SW-FL2')] })).body.down), ['Contract archive sync'])
  other.close(); url = keep
  await api('/api/mappings', { machine: gap.key, client: null })
})

test('plain-language questions work without Azure OpenAI', async () => {
  const ask = async (question) => (await api('/api/ask', { question })).body
  assert.deepEqual((await ask('what breaks if I reboot the Dallas firewall tonight?')).impact.targets.map((t) => t.label), ['DAL-MX-01'])
  assert.match((await ask('What does Approve invoices depend on?')).answer, /DAL-SQL-ERP.*DAL-SW-SRV-01/)
  assert.match((await ask('what are our weakest points')).answer, /most damaging/)
  assert.match((await ask('is anything down right now?')).answer, /Nothing is down/)
  assert.match((await ask('hello')).answer, /could not match/)
})

test('Azure OpenAI path: tool loop, and fallback when it errors', async () => {
  let calls = 0, broken = false
  const ai = http.createServer(async (req, res) => {
    let t = ''; for await (const c of req) t += c
    const b = JSON.parse(t); calls++
    if (broken) { res.writeHead(500); return res.end('x') }
    const done = b.messages.find((m) => m.role === 'tool')
    res.end(JSON.stringify({ choices: [{ message: done ? { content: `saw ${JSON.parse(done.content).summary.down}` } : { content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'what_stops_if', arguments: '{"devices":["PHX-MX-01"]}' } }] } }] }))
  })
  const other = createApp({ ...cfg, aiEndpoint: await up(ai), aiModel: 'm', aiToken: 't' }); const keep = url; url = await up(other)
  const r = (await api('/api/ask', { question: 'phoenix?' })).body
  assert.equal(r.answer, 'saw 3'); assert.equal(r.engine, 'ai'); assert.equal(calls, 2); assert.equal(r.impact.summary.down, 3)
  broken = true
  const f = (await api('/api/ask', { question: 'if PHX-MX-01 fails?' })).body
  assert.equal(f.engine, 'rules'); assert.ok(f.aiError)
  other.close(); ai.close(); url = keep
})

test('MCP endpoint for Copilot Studio', async () => {
  const rpc = (method, params, id = 1) => api('/mcp', { jsonrpc: '2.0', id, method, params })
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).body.result.protocolVersion, '2025-06-18')
  assert.equal((await api('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
  assert.equal((await rpc('tools/list')).body.result.tools.length, 5)
  const r = (await rpc('tools/call', { name: 'what_stops_if', arguments: { devices: ['PHX-MX-01'] } })).body.result
  assert.equal(JSON.parse(r.content[0].text).summary.down, 3)
  assert.equal((await rpc('tools/call', { name: 'what_stops_if', arguments: { devices: ['zzz'] } })).body.result.isError, true)
  assert.equal((await rpc('tools/call', { name: 'nope' })).body.error.code, -32602)
})

test('the Meraki key never follows a paging link to another host', () => {
  const base = 'https://api.meraki.com/api/v1/x'
  assert.equal(safeNext('<https://n1.meraki.com/api/v1/x?a=1>; rel=next', base), 'https://n1.meraki.com/api/v1/x?a=1')
  for (const u of ['https://evil.com/x', 'https://evilmeraki.com/x', 'http://api.meraki.com/x']) assert.throws(() => safeNext(`<${u}>; rel=next`, base))
})

test('missing topology gives "unknown", not a false alarm or a false all-clear', async () => {
  const raw = await collect(cfg)
  raw.perNet.find((p) => p.networkId === 'N_1003').topology = { nodes: [], links: [] }
  const m = buildModel(raw)
  const i = impact(m, ['dev:Q2PH-MX01-0001'])
  assert.equal(i.summary.down, 0)
  assert.ok(names(i.unknown).includes('Release pick lists'))
})

test('reading the network survives Meraki rate limiting', async () => {
  const slow = createSimulator({ key: SIM, ratePerSecond: 5 }); const u = await up(slow)
  const raw = await collect(await configFromEnv({ APP_KEY: KEY, SIMULATOR_URL: u, SIM_API_KEY: SIM }))
  assert.equal(raw.devices.length, 23); assert.deepEqual(raw.notes, [])
  slow.close()
})
