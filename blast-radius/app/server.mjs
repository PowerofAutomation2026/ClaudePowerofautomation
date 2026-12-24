// Blast Radius: web app, JSON API and MCP endpoint. No npm packages, so there is nothing to install or build.
import http from 'node:http'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { createHash, timingSafeEqual } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { collect } from './lib/collect.mjs'
import { buildModel, impact, incident, weakPoints } from './lib/engine.mjs'
import { ask } from './lib/ask.mjs'
import { handleMcp } from './lib/mcp.mjs'

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/styles.css': ['styles.css', 'text/css; charset=utf-8'] }
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
}

export async function configFromEnv(env = process.env) {
  const sim = env.SIMULATOR_URL?.replace(/\/+$/, '')
  return {
    appKey: env.APP_KEY, simUrl: sim, simKey: env.SIM_API_KEY,
    merakiUrl: sim ? `${sim}/api/v1` : env.MERAKI_BASE_URL || 'https://api.meraki.com/api/v1', merakiKey: sim ? env.SIM_API_KEY : env.MERAKI_API_KEY, merakiOrg: sim ? undefined : env.MERAKI_ORG_ID,
    teUrl: sim ? `${sim}/v7` : 'https://api.thousandeyes.com/v7', teKey: sim ? env.SIM_API_KEY : env.THOUSANDEYES_TOKEN,
    inventoryUrl: sim ? `${sim}/sim/powerplatform/inventory` : undefined, inventoryKey: sim ? env.SIM_API_KEY : undefined,
    inventory: !sim && env.INVENTORY_FILE ? JSON.parse((await readFile(env.INVENTORY_FILE, 'utf8')).replace(/^\uFEFF/, '')) : undefined,
    aiEndpoint: env.AZURE_OPENAI_ENDPOINT, aiModel: env.AZURE_OPENAI_DEPLOYMENT, dataDir: env.DATA_DIR || path.join(process.cwd(), '.data'), ttl: Number(env.REFRESH_SECONDS || 30) * 1000,
  }
}

export function createApp(cfg) {
  if (!cfg.appKey || cfg.appKey.length < 16) throw new Error('APP_KEY must be set to a secret of at least 16 characters.')
  if (!cfg.merakiKey) throw new Error('No Meraki API key. Set MERAKI_API_KEY, or SIMULATOR_URL and SIM_API_KEY.')
  if (!cfg.inventory && !cfg.inventoryUrl) throw new Error('No automation inventory. Set INVENTORY_FILE, or use the simulator.')
  const digest = (s) => createHash('sha256').update(String(s)).digest()
  const want = digest(cfg.appKey)
  const mapFile = path.join(cfg.dataDir, 'mappings.json')
  let mappings, raw, model, at = 0, problem = null, running = null

  async function loadMappings() { if (!mappings) { try { mappings = JSON.parse(await readFile(mapFile, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e; mappings = {} } } }
  async function refresh() {
    running ??= (async () => {
      try { await loadMappings(); raw = await collect(cfg); model = buildModel(raw, mappings); at = Date.now(); problem = null }
      catch (e) { problem = e.message; console.error('Refresh failed:', e.message); if (!model) throw Object.assign(new Error(`Could not read the network: ${e.message}`), { status: 503 }) }
      finally { running = null }
    })()
    return running
  }
  const getModel = async (force) => { if (force || !model || Date.now() - at > cfg.ttl) await refresh(); return model }

  function view(m) {
    return {
      org: m.org.name, at: m.at, problem, notes: m.notes, source: m.source, simulated: !!cfg.simUrl, ai: !!(cfg.aiEndpoint && cfg.aiModel), alerts: m.alerts,
      nodes: [...m.nodes.values()], links: [...m.adj].flatMap(([a, s]) => [...s].filter((b) => a < b).map((b) => [a, b])),
      gateways: [...m.gateways.values()].map((g) => ({ id: g.id, name: g.name, hosts: g.members.map((x) => x.match.nodeId).filter(Boolean) })),
      assets: m.assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind, process: a.process ?? 'Unassigned', state: a.state, gateways: [...new Set((a.connectionIds ?? []).map((c) => m.connections.get(c).gatewayId).filter(Boolean))], sources: [...new Set((a.connectionIds ?? []).map((c) => m.connections.get(c).match?.nodeId).filter(Boolean))] })),
      processes: [...new Set([...m.processes.map((p) => p.name), ...m.assets.map((a) => a.process ?? 'Unassigned')])],
      machines: [...m.machines.entries()].map(([key, x]) => ({ key, ...x })), candidates: m.candidates,
      incident: incident(m), weak: weakPoints(m),
    }
  }

  async function body(req) {
    let size = 0; const parts = []
    for await (const c of req) { size += c.length; if (size > 64_000) throw Object.assign(new Error('Request too large'), { status: 413 }); parts.push(c) }
    try { return JSON.parse(Buffer.concat(parts).toString() || '{}') } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }) }
  }
  async function lab({ action, target }) {
    if (!cfg.simUrl) throw Object.assign(new Error('The lab only works with the simulator. Blast Radius never changes a real network.'), { status: 409 })
    if (!['break', 'repair', 'reset'].includes(action)) throw Object.assign(new Error('Unknown lab action'), { status: 400 })
    const id = String(target ?? '').replace(/^(dev|wan):/, '')
    const r = await fetch(`${cfg.simUrl}/sim/${action}${action === 'reset' ? '' : `/${encodeURIComponent(id)}`}`, { method: 'POST', headers: { authorization: `Bearer ${cfg.simKey}` }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw Object.assign(new Error('The simulator can only break devices and internet lines'), { status: 400 })
    if (running) await running.catch(() => {}) // a refresh that started before the change would show the old state
    return view(await getModel(true))
  }
  async function saveMapping({ machine, client }) {
    const m = await getModel()
    if (typeof machine !== 'string' || !m.machines.has(machine)) throw Object.assign(new Error('Unknown machine'), { status: 400 })
    if (client && !m.candidates.some((c) => c.key === client)) throw Object.assign(new Error('That device is not available for mapping'), { status: 400 })
    const next = { ...mappings }
    if (client) next[machine] = client; else delete next[machine]
    await mkdir(cfg.dataDir, { recursive: true })
    await writeFile(`${mapFile}.tmp`, JSON.stringify(next, null, 2)); await rename(`${mapFile}.tmp`, mapFile)
    mappings = next; model = buildModel(raw, mappings)
    return view(model)
  }

  return http.createServer(async (req, res) => {
    const send = (code, data, type = 'application/json; charset=utf-8') => { res.writeHead(code, { ...HEADERS, 'content-type': type }); res.end(data === undefined ? '' : typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)) }
    try {
      const p = req.url.split('?')[0]
      if (p === '/healthz') return send(200, { ok: true, service: 'blast-radius' })
      if (req.method === 'GET' && Object.hasOwn(FILES, p)) return send(200, await readFile(path.join(PUBLIC, FILES[p][0])), FILES[p][1])
      if (p !== '/mcp' && !p.startsWith('/api/')) return send(404, { error: 'Not found' })
      if (!timingSafeEqual(digest(req.headers['x-api-key'] ?? ''), want)) return send(401, { error: 'Missing or wrong access key' })

      if (p === '/mcp') {
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return send(405, { error: 'Use POST' }) }
        const out = await handleMcp(await body(req), () => getModel())
        return out ? send(200, out) : send(202)
      }
      if (req.method === 'GET' && p === '/api/state') return send(200, view(await getModel()))
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' })
      const b = (await body(req)) ?? {}
      if (p === '/api/refresh') return send(200, view(await getModel(true)))
      if (p === '/api/impact') { if (!Array.isArray(b.nodes) || !b.nodes.length || b.nodes.length > 50) return send(400, { error: '"nodes" must list 1 to 50 ids' }); return send(200, impact(await getModel(), b.nodes)) }
      if (p === '/api/ask') { const q = String(b.question ?? '').trim(); if (!q || q.length > 1000) return send(400, { error: 'Ask a question of up to 1,000 characters' }); return send(200, await ask(await getModel(), q, cfg)) }
      if (p === '/api/lab') return send(200, await lab(b))
      if (p === '/api/mappings') return send(200, await saveMapping(b))
      send(404, { error: 'Not found' })
    } catch (e) {
      if (!e.status) console.error(e)
      if (!res.headersSent) send(e.status ?? 500, { error: e.status ? e.message : 'Something went wrong. See the server log.' }); else res.end()
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4000
  createApp(await configFromEnv()).listen(port, process.env.HOST, () => console.log(`Blast Radius listening on ${port}`))
}
