// Reads the network (Meraki + ThousandEyes) and the automation inventory. Only GET requests are ever sent.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getJson(url, token, tries = 6) {
  for (let i = 1; ; i++) {
    let res
    try {
      res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(30_000), redirect: 'error' })
    } catch (e) {
      if (i >= tries) throw new Error(`${new URL(url).host} is unreachable: ${e.cause?.code ?? e.message}`)
      await sleep(500 * i); continue
    }
    if (res.ok) return { body: await res.json(), link: res.headers.get('link') }
    await res.body?.cancel()
    if ((res.status === 429 || res.status >= 500) && i < tries) { await sleep(Math.min(Number(res.headers.get('retry-after')) || i, 30) * 1000 + Math.random() * 250); continue }
    const err = new Error(`${new URL(url).pathname} returned HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
}

/** The API key only ever follows a paging link on the same origin or, over https, within meraki.com. */
export function safeNext(link, base) {
  const m = link?.match(/<([^>]+)>;\s*rel="?next"?/)
  if (!m) return null
  const next = new URL(m[1], base)
  const from = new URL(base)
  const meraki = (u) => u.protocol === 'https:' && (u.hostname === 'meraki.com' || u.hostname.endsWith('.meraki.com'))
  if (next.origin !== from.origin && !(meraki(next) && meraki(from))) throw new Error('Refused a paging link to a different host')
  return next.href
}

async function all(url, token) {
  const out = []
  for (let next = url; next;) {
    const { body, link } = await getJson(next, token)
    out.push(...body)
    next = safeNext(link, url)
  }
  return out
}

async function mapLimit(items, n, fn) {
  const out = []
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }))
  return out
}

export async function collect(cfg) {
  const notes = []
  const soft = async (what, fn, fallback) => { try { return await fn() } catch (e) { notes.push(`${what}: ${e.message}`); return fallback } }
  const M = cfg.merakiUrl.replace(/\/+$/, '')
  const mk = (p) => all(`${M}${p}${p.includes('?') ? '&' : '?'}perPage=1000`, cfg.merakiKey)

  const orgs = (await getJson(`${M}/organizations`, cfg.merakiKey)).body
  const org = cfg.merakiOrg ? orgs.find((o) => o.id === cfg.merakiOrg) : orgs[0]
  if (!org) throw new Error('No Meraki organization is visible to this API key')
  if (!cfg.merakiOrg && orgs.length > 1) notes.push(`This key sees ${orgs.length} organizations; using "${org.name}". Set MERAKI_ORG_ID to choose.`)
  const o = `/organizations/${org.id}`

  const [networks, devices] = [await mk(`${o}/networks`), await mk(`${o}/devices`)]
  const availability = await mk(`${o}/devices/availabilities`)
  // uplinks and VPN are needed to judge reachability, so a failure here must stop the refresh instead of yielding a wrong answer
  const uplinks = await mk(`${o}/uplinks/statuses`)
  const vpn = await soft('Site-to-site VPN', () => mk(`${o}/appliance/vpn/statuses`), [])
  const perNet = await mapLimit(networks, 3, async (n) => ({
    networkId: n.id,
    topology: await soft(`Topology of ${n.name}`, async () => (await getJson(`${M}/networks/${n.id}/topology/linkLayer`, cfg.merakiKey)).body, { nodes: [], links: [] }),
    clients: await soft(`Clients of ${n.name}`, () => mk(`/networks/${n.id}/clients?timespan=604800`), []),
  }))

  let alerts = []
  if (cfg.teUrl && cfg.teKey) {
    alerts = await soft('ThousandEyes', async () => {
      const T = cfg.teUrl.replace(/\/+$/, '')
      const [a, t] = await Promise.all([getJson(`${T}/alerts`, cfg.teKey), getJson(`${T}/tests`, cfg.teKey)])
      const names = new Map((t.body.tests ?? []).map((x) => [String(x.testId), x.testName]))
      return (a.body.alerts ?? []).filter((x) => (x.alertState ?? x.state) !== 'clear').map((x) => {
        const testId = x._links?.test?.href?.match(/\/tests\/([^/?]+)/)?.[1]
        return { id: x.id ?? x.alertId, test: names.get(testId) ?? x.alertType, severity: x.alertSeverity ?? x.severity, since: x.startDate ?? x.dateStart }
      })
    }, [])
  }
  const inventory = cfg.inventory ?? (await getJson(cfg.inventoryUrl, cfg.inventoryKey)).body
  return { org: { id: org.id, name: org.name }, networks, devices, availability, uplinks, vpn, perNet, alerts, inventory, notes, at: new Date().toISOString() }
}

/** Throws a readable error when an inventory file does not match the documented format. */
export function checkInventory(inv) {
  const bad = (m) => { throw new Error(`Inventory: ${m}`) }
  if (!inv || typeof inv !== 'object') bad('not a JSON object')
  for (const k of ['gateways', 'connections', 'assets']) if (!Array.isArray(inv[k])) bad(`"${k}" must be a list`)
  const gw = new Set(inv.gateways.map((g) => g.id))
  const conns = new Set(inv.connections.map((c) => c.id))
  for (const g of inv.gateways) if (!g.id || !Array.isArray(g.members) || !g.members.length || g.members.some((m) => !m.machine)) bad(`gateway "${g.name ?? g.id}" needs an id and members with a "machine" name`)
  for (const c of inv.connections) if (!c.id || (c.gatewayId && !gw.has(c.gatewayId))) bad(`connection "${c.id}" points to an unknown gateway "${c.gatewayId}"`)
  for (const a of inv.assets) {
    if (!a.id || !a.name) bad('every asset needs an id and a name')
    for (const id of a.connectionIds ?? []) if (!conns.has(id)) bad(`"${a.name}" uses an unknown connection "${id}"`)
  }
  return inv
}
