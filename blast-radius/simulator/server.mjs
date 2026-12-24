// Simulated Cisco cloud: a subset of the real Meraki Dashboard API v1 and ThousandEyes API v7 (same paths, auth, paging and
// field names), plus /sim/* endpoints that break and repair things.
import http from 'node:http'
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { ORG, NETWORKS, DEVICES, LINKS, SERVERS, TE_TESTS, INVENTORY } from './world.mjs'

const byName = new Map(DEVICES.map((d) => [d.name, d]))
const bySerial = new Map(DEVICES.map((d) => [d.serial, d]))
const netName = (id) => NETWORKS.find((n) => n.id === id)?.name
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest())

export function createSimulator({ key, ratePerSecond = 10 }) {
  if (!key) throw new Error('The simulator needs an API key (SIM_API_KEY).')
  /** broken things: "SERIAL" for a device, "SERIAL:wan1" for an internet line -> time it failed */
  const broken = new Map()
  const burst = ratePerSecond * 2 // Meraki allows 10 requests per second plus a short burst
  let bucket = burst
  let last = Date.now()

  // ---- physics: which devices can still reach the internet? ----
  function onlineDevices() {
    const seen = new Set()
    const queue = DEVICES.filter((d) => d.wans && !broken.has(d.serial) && d.wans.some((_, i) => !broken.has(`${d.serial}:wan${i + 1}`)))
    queue.forEach((d) => seen.add(d.name))
    while (queue.length) {
      const d = queue.shift()
      for (const [a, b] of LINKS) {
        const other = a === d.name ? b : b === d.name ? a : null
        if (!other || seen.has(other) || broken.has(byName.get(other).serial)) continue
        seen.add(other)
        queue.push(byName.get(other))
      }
    }
    return seen
  }
  const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d+Z/, 'Z')
  const statusOf = (d, online) => (online.has(d.name) ? 'online' : 'offline')

  function clients(networkId, online) {
    const out = []
    const add = (d, i, name, ip, port, vlan) => {
      const id = 'k' + createHash('md5').update(`${d.serial}/${i}`).digest('hex').slice(0, 7)
      const up = online.has(d.name)
      out.push({
        id, mac: `02:${createHash('md5').update(id).digest('hex').slice(0, 10).match(/../g).join(':')}`, ip, description: name, vlan,
        firstSeen: '2026-01-05T09:00:00Z', lastSeen: iso(), status: up ? 'Online' : 'Offline', user: null, os: null, manufacturer: null,
        switchport: d.productType === 'switch' ? port : null, ssid: d.productType === 'wireless' ? 'Contoso-Corp' : null,
        recentDeviceSerial: d.serial, recentDeviceName: d.name, recentDeviceMac: d.mac,
        recentDeviceConnection: d.productType === 'wireless' ? 'Wireless' : 'Wired', usage: { sent: 1000 + i, recv: 4000 + i },
      })
    }
    for (const s of SERVERS) { const d = byName.get(s.on); if (d.networkId === networkId) add(d, `srv-${s.name}`, s.name, s.ip, s.port, '20') }
    const site = networkId.slice(-1)
    let n = 0
    for (const d of DEVICES.filter((x) => x.networkId === networkId)) {
      for (let i = 0; i < d.users; i++) { n++; add(d, i, `${d.name.slice(0, 3)}-PC-${String(n).padStart(3, '0')}`, `10.${site}0.${40 + (n >> 8)}.${n & 255}`, String(5 + (i % 38)), '40') }
    }
    return out
  }

  function topology(networkId, online) {
    const inNet = DEVICES.filter((d) => d.networkId === networkId)
    const derived = (d) => d.mac.replaceAll(':', '')
    return {
      nodes: inNet.map((d) => ({
        derivedId: derived(d), mac: d.mac, type: 'device', root: d.productType === 'appliance',
        device: { serial: d.serial, name: d.name, model: d.model, productType: d.productType, status: statusOf(d, online), lastReportedAt: iso() },
      })),
      links: LINKS.filter(([a]) => byName.get(a).networkId === networkId).map((pair) => ({
        ends: pair.map((name) => { const d = byName.get(name); return { node: { derivedId: derived(d), type: 'device' }, device: { serial: d.serial, name }, discovered: { lldp: null, cdp: null } } }),
        lastReportedAt: iso(),
      })),
      errors: [],
    }
  }

  function alerts(online, origin) {
    return TE_TESTS.filter((t) => [t.from, t.to].some((s) => !online.has(SERVERS.find((x) => x.name === s).on))).map((t) => {
      const start = Math.max(...broken.values())
      const id = createHash('md5').update(t.testId + start).digest('hex').slice(0, 12)
      return {
        id, alertId: id, alertRuleId: '91', ruleId: 91, alertType: 'end-to-end-server', alertState: 'trigger', state: 'trigger', alertSeverity: 'critical', severity: 'critical',
        startDate: iso(start), violationCount: 1, duration: Math.round((Date.now() - start) / 1000), suppressed: false,
        _links: { test: { href: `${origin}/v7/tests/${t.testId}` } },
      }
    })
  }

  const send = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)) }

  function paged(res, url, list, idOf) {
    const perPage = Math.min(Math.max(Number(url.searchParams.get('perPage')) || 100, 3), 1000)
    const after = url.searchParams.get('startingAfter')
    const start = after ? list.findIndex((x) => idOf(x) === after) + 1 : 0
    const page = list.slice(start, start + perPage)
    const headers = {}
    if (start + perPage < list.length) {
      const next = new URL(url)
      next.searchParams.set('startingAfter', idOf(page.at(-1)))
      headers.link = `<${next}>; rel=next`
    }
    send(res, 200, page, headers)
  }

  return http.createServer((req, res) => {
    const proto = req.headers['x-forwarded-proto']?.split(',')[0] === 'https' ? 'https' : 'http'
    const origin = `${proto}://${req.headers.host ?? 'localhost'}`
    let url
    try { url = new URL(req.url, origin) } catch { return send(res, 400, { errors: ['Bad request'] }) }
    const path = url.pathname.replace(/\/+$/, '') || '/'
    if (path === '/healthz') return send(res, 200, { ok: true, service: 'cisco-simulator' })
    if (path === '/') return send(res, 200, { service: 'Simulated Cisco cloud for Blast Radius. Not affiliated with Cisco.', meraki: '/api/v1', thousandeyes: '/v7', powerPlatform: '/sim/powerplatform', chaos: '/sim/state' })

    const given = req.headers['x-cisco-meraki-api-key'] ?? req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? ''
    if (!same(given, key)) return send(res, 401, { errors: ['Invalid API key'] })
    const online = onlineDevices()
    let m

    // ---- Meraki Dashboard API v1 ----
    if (path.startsWith('/api/v1/')) {
      const now = Date.now()
      bucket = Math.min(burst, bucket + ((now - last) / 1000) * ratePerSecond); last = now
      if (bucket < 1) return send(res, 429, { errors: ['API rate limit exceeded for organization'] }, { 'retry-after': '1' })
      bucket--
      if (req.method !== 'GET') return send(res, 405, { errors: ['The simulator is read-only on the Meraki API'] })
      const p = path.slice('/api/v1'.length)
      if (p === '/organizations') return send(res, 200, [{ id: ORG.id, name: ORG.name, api: { enabled: true } }])
      if ((m = p.match(/^\/organizations\/([^/]+)\/(.+)$/))) {
        if (m[1] !== ORG.id) return send(res, 404, { errors: ['Organization not found'] })
        if (m[2] === 'networks') return paged(res, url, NETWORKS.map((n) => ({ ...n, organizationId: ORG.id, tags: [], isBoundToConfigTemplate: false })), (x) => x.id)
        if (m[2] === 'devices') return paged(res, url, DEVICES.map(({ users, wans, ...d }) => ({ ...d, tags: [], firmware: 'simulated' })), (x) => x.serial)
        if (m[2] === 'devices/availabilities') return paged(res, url, DEVICES.map((d) => ({ mac: d.mac, name: d.name, network: { id: d.networkId }, productType: d.productType, serial: d.serial, status: statusOf(d, online), tags: [] })), (x) => x.serial)
        if (m[2] === 'uplinks/statuses') return paged(res, url, DEVICES.filter((d) => d.wans).map((d) => ({
          networkId: d.networkId, serial: d.serial, model: d.model, lastReportedAt: iso(), highAvailability: { enabled: d.name.startsWith('CHI'), role: d.name.endsWith('02') ? 'spare' : 'primary' },
          uplinks: d.wans.map((provider, i) => ({ interface: `wan${i + 1}`, status: broken.has(`${d.serial}:wan${i + 1}`) ? 'failed' : i ? 'ready' : 'active', provider, ip: `203.0.113.${i + 10}` })),
        })), (x) => x.serial)
        if (m[2] === 'appliance/vpn/statuses') return paged(res, url, NETWORKS.map((n) => ({ networkId: n.id, networkName: n.name, deviceSerial: DEVICES.find((d) => d.networkId === n.id && d.wans).serial, vpnMode: n.id === 'N_1002' ? 'hub' : 'spoke', merakiVpnPeers: NETWORKS.filter((x) => x !== n).map((x) => ({ networkId: x.id, networkName: x.name, reachability: 'reachable' })) })), (x) => x.networkId)
      }
      if ((m = p.match(/^\/networks\/([^/]+)\/(.+)$/))) {
        if (!netName(m[1])) return send(res, 404, { errors: ['Network not found'] })
        if (m[2] === 'topology/linkLayer') return send(res, 200, topology(m[1], online))
        if (m[2] === 'clients') return paged(res, url, clients(m[1], online), (x) => x.id)
      }
      return send(res, 404, { errors: [`${p} is not simulated`] })
    }

    // ---- ThousandEyes API v7 ----
    if (path === '/v7/alerts') return send(res, 200, { alerts: alerts(online, origin), _links: { self: { href: `${origin}/v7/alerts` } } })
    if (path === '/v7/tests') return send(res, 200, { tests: TE_TESTS.map((t) => ({ testId: t.testId, testName: t.testName, type: 'agent-to-server', server: `${t.to}:${t.port}`, interval: 60, enabled: true, alertsEnabled: true })), _links: { self: { href: `${origin}/v7/tests` } } })

    // ---- simulator control ----
    if (path === '/sim/powerplatform/inventory') return send(res, 200, INVENTORY)
    if (path === '/sim/state' && req.method === 'GET') return send(res, 200, { broken: [...broken].map(([target, since]) => ({ target, since: iso(since) })), offline: DEVICES.filter((d) => !online.has(d.name)).map((d) => d.name) })
    if (path === '/sim/reset' && req.method === 'POST') { broken.clear(); return send(res, 200, { broken: [] }) }
    if ((m = path.match(/^\/sim\/(break|repair)\/([^/]+)$/)) && req.method === 'POST') {
      const target = decodeURIComponent(m[2])
      const [serial, wan] = target.split(':')
      const d = bySerial.get(serial)
      if (!d || (wan !== undefined && !d.wans?.some((_, i) => wan === `wan${i + 1}`))) return send(res, 404, { errors: [`Unknown target ${target}`] })
      if (m[1] === 'break') { if (!broken.has(target)) broken.set(target, Date.now()) } else broken.delete(target)
      return send(res, 200, { broken: [...broken.keys()], requestId: randomUUID() })
    }
    send(res, 404, { errors: ['Not found'] })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4100
  createSimulator({ key: process.env.SIM_API_KEY }).listen(port, process.env.HOST, () => console.log(`Cisco simulator listening on ${port}`))
}
