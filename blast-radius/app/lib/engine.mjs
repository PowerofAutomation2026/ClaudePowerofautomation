// Turns raw data into one graph and answers "what stops if X fails?" by reachability. No AI in here: answers are reproducible.
import { checkInventory } from './collect.mjs'

const short = (s) => String(s ?? '').trim().toLowerCase()
const bare = (s) => (isIp(s) ? short(s) : short(s).split('.')[0])
const isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(s ?? '').trim())
const UP_WAN = new Set(['active', 'ready'])

export function buildModel(raw, mappings = {}) {
  const inv = checkInventory(raw.inventory)
  const nodes = new Map()
  const adj = new Map()
  const add = (n) => { nodes.set(n.id, n); adj.set(n.id, new Set()); return n }
  const link = (a, b) => { if (a !== b && adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a) } }
  const site = new Map(raw.networks.map((n) => [n.id, n.name]))
  const avail = new Map(raw.availability.map((a) => [a.serial, a.status]))

  add({ id: 'internet', kind: 'internet', label: 'Internet' })
  for (const d of raw.devices) {
    add({ id: `dev:${d.serial}`, kind: d.productType ?? 'device', label: d.name || d.serial, site: site.get(d.networkId), networkId: d.networkId, model: d.model, ip: d.lanIp, status: avail.get(d.serial) ?? 'unknown', users: 0 })
  }
  const vpnNets = new Set(raw.vpn.filter((v) => v.merakiVpnPeers?.length).map((v) => v.networkId))
  for (const u of raw.uplinks) {
    if (!nodes.has(`dev:${u.serial}`)) continue
    for (const w of u.uplinks ?? []) {
      if (w.status === 'not connected') continue // unused port
      const n = add({ id: `wan:${u.serial}:${w.interface}`, kind: 'wan', label: `${w.provider || 'ISP'} (${nodes.get(`dev:${u.serial}`).label} ${w.interface})`, site: site.get(u.networkId), networkId: u.networkId, status: UP_WAN.has(w.status) ? 'online' : 'offline', vpn: vpnNets.has(u.networkId) })
      link(n.id, 'internet'); link(n.id, `dev:${u.serial}`)
    }
  }
  // physical links; switch stacks and third-party devices become nodes of their own
  for (const { networkId, topology } of raw.perNet) {
    const ref = new Map()
    for (const t of topology.nodes ?? []) {
      if (t.device?.serial && nodes.has(`dev:${t.device.serial}`)) { ref.set(t.derivedId, `dev:${t.device.serial}`); continue }
      const id = `ext:${networkId}:${t.derivedId}`
      const seen = t.discovered?.lldp?.systemName ?? t.discovered?.cdp?.deviceId ?? t.stack?.name ?? t.mac ?? t.derivedId
      add({ id, kind: 'external', label: seen, site: site.get(networkId), networkId, status: 'unknown' })
      ref.set(t.derivedId, id)
    }
    for (const l of topology.links ?? []) {
      const ends = (l.ends ?? []).map((e) => (e.device?.serial && nodes.has(`dev:${e.device.serial}`) ? `dev:${e.device.serial}` : ref.get(e.node?.derivedId)))
      if (ends.length === 2 && ends[0] && ends[1]) link(ends[0], ends[1])
      // a stack end names the member device AND the stack: keep the members joined
      for (const [i, e] of (l.ends ?? []).entries()) { const s = ref.get(e.node?.derivedId); if (s && ends[i] && s !== ends[i]) link(s, ends[i]) }
    }
  }

  // ---- match machine names from Power Platform to clients seen by the network ----
  const clients = raw.perNet.flatMap((p) => p.clients).filter((c) => c.recentDeviceSerial && nodes.has(`dev:${c.recentDeviceSerial}`))
  const keyOf = (c) => c.mac || c.id
  const used = new Set()
  const machines = new Map() // name -> { nodeId, confidence, detail }
  function resolve(name, ip, role) {
    const k = bare(name)
    if (machines.has(k)) { const e = machines.get(k); if (!e.roles.includes(role)) e.roles.push(role); return e }
    const entry = { machine: name, roles: [role], nodeId: null, confidence: 'none', detail: 'Not seen on the network under this name' }
    machines.set(k, entry)
    const take = (c, confidence, detail) => {
      const id = `host:${keyOf(c)}`
      if (!nodes.has(id)) { const sw = nodes.get(`dev:${c.recentDeviceSerial}`); add({ id, kind: 'host', label: isIp(name) ? c.description || name : String(name).split('.')[0], site: sw.site, networkId: sw.networkId, ip: c.ip, status: short(c.status) === 'online' ? 'online' : 'offline', on: sw.label, port: c.switchport }); link(id, sw.id) }
      used.add(keyOf(c))
      const sw = nodes.get(`dev:${c.recentDeviceSerial}`).label
      Object.assign(entry, { nodeId: id, confidence, detail: `${detail}: ${c.ip ?? 'no IP'} on ${sw}${c.switchport ? ` port ${c.switchport}` : ''}` })
    }
    const manual = mappings[k]
    if (manual) {
      const c = clients.find((x) => keyOf(x) === manual)
      if (c) take(c, 'confirmed', 'Confirmed by an admin'); else entry.detail = 'The device confirmed by an admin is no longer on the network'
      return entry
    }
    const wantIp = isIp(name) ? name : ip
    const named = isIp(name) ? [] : clients.filter((c) => bare(c.description) === k || bare(c.deviceName) === k)
    const byIp = wantIp ? clients.filter((c) => c.ip === wantIp) : []
    if (named.length === 1 && byIp.some((c) => keyOf(c) === keyOf(named[0]))) take(named[0], 'high', 'Name and IP address match')
    else if (named.length === 1 && !byIp.length && !wantIp) take(named[0], 'medium', 'Name matches')
    else if (isIp(name) && byIp.length === 1) take(byIp[0], 'medium', 'IP address matches')
    else if (named.length || byIp.length) entry.detail = `Conflicting matches (${named.length} by name, ${byIp.length} by IP address)`
    return entry
  }
  const gateways = new Map(inv.gateways.map((g) => [g.id, { ...g, members: g.members.map((m) => ({ ...m, match: resolve(m.machine, m.ip, 'Gateway') })) }]))
  const connections = new Map(inv.connections.map((c) => [c.id, { ...c, match: c.gatewayId && c.server ? resolve(c.server, c.serverIp, 'Data source') : null }]))
  for (const c of clients) if (!used.has(keyOf(c))) nodes.get(`dev:${c.recentDeviceSerial}`).users++

  const model = { org: raw.org, at: raw.at, notes: raw.notes, alerts: raw.alerts, source: inv.source, nodes, adj, gateways, connections, assets: inv.assets, processes: inv.processes ?? [], machines }
  model.candidates = clients.filter((c) => !used.has(keyOf(c)) && c.recentDeviceConnection !== 'Wireless').map((c) => ({ key: keyOf(c), label: `${c.description ?? 'unnamed'} · ${c.ip ?? 'no IP'} · ${c.recentDeviceName ?? c.recentDeviceSerial}${c.switchport ? ` port ${c.switchport}` : ''}` }))
  model.healthy = reach(model, new Set())
  model.live = liveFailures(model)
  return model
}

/** Reachability with a set of failed nodes. Results are memoised per start node. */
function reach(model, failed) {
  const memo = new Map()
  const walk = (start, viaVpn) => {
    const key = `${viaVpn}|${start}`
    if (memo.has(key)) return memo.get(key)
    const seen = new Set()
    memo.set(key, seen)
    if (failed.has(start) || !model.nodes.has(start)) return seen
    seen.add(start)
    const queue = [start]
    while (queue.length) {
      const id = queue.shift()
      const n = model.nodes.get(id)
      if (id !== start && n.kind === 'host') continue // servers do not forward traffic
      if (!viaVpn && n.kind === 'internet' && id !== start) continue
      for (const next of model.adj.get(id)) {
        if (seen.has(next) || failed.has(next)) continue
        if (viaVpn && model.nodes.get(next).kind === 'wan' && !model.nodes.get(next).vpn) continue // site to site needs VPN at both ends
        seen.add(next); queue.push(next)
      }
    }
    return seen
  }
  return { online: (a) => walk(a, false).has('internet'), between: (a, b) => a === b ? !failed.has(a) : walk(a, true).has(b) }
}

/** Devices behind a dead switch also show as offline. Keep only the ones at the edge of the working network: the likely causes. */
function liveFailures(model) {
  const off = new Set([...model.nodes.values()].filter((n) => n.status === 'offline' && n.kind !== 'host').map((n) => n.id))
  if (!off.size) return []
  const cause = new Set()
  const seen = new Set(['internet'])
  const queue = ['internet']
  while (queue.length) {
    for (const next of model.adj.get(queue.shift())) {
      if (seen.has(next)) continue
      seen.add(next)
      if (off.has(next)) cause.add(next); else if (model.nodes.get(next).kind !== 'host') queue.push(next)
    }
  }
  // A firewall that is offline while its lines still report "up": the line nodes led us to it. If every line is down, the lines are the cause.
  for (const id of off) if (![...model.adj.get(id)].some((x) => seen.has(x)) && !cause.has(id) && ![...cause].some((c) => connectedWithout(model, id, c))) cause.add(id)
  return [...cause]
}
const connectedWithout = (model, a, b) => { const s = new Set([a]); const q = [a]; while (q.length) for (const n of model.adj.get(q.shift())) { if (n === b) return true; if (n !== 'internet' && !s.has(n)) { s.add(n); q.push(n) } } return false }

const RANK = { ok: 0, degraded: 1, unknown: 2, down: 3 }

function judge(model, failed) {
  const net = reach(model, failed)
  const label = (id) => model.nodes.get(id).label
  function member(m, conn) {
    const h = m.match.nodeId
    if (!h) return ['unknown', `Gateway server ${m.machine} is not mapped to the network`]
    if (!model.healthy.online(h)) return ['unknown', `The network map has no path from ${m.machine} to the internet`]
    if (failed.has(h)) return ['down', `Gateway server ${m.machine} is down`]
    if (!net.online(h)) return ['down', `Gateway server ${m.machine} loses its internet connection`]
    if (!conn.match) return ['ok']
    const s = conn.match.nodeId
    if (!s) return ['unknown', `Data source ${conn.server} is not mapped to the network`]
    if (!model.healthy.between(h, s)) return ['unknown', `The network map has no path from ${m.machine} to ${label(s)}`]
    if (failed.has(s)) return ['down', `Data source ${label(s)} is down`]
    if (!net.between(h, s)) return ['down', `${m.machine} can no longer reach ${label(s)}`]
    return ['ok']
  }
  const conns = new Map()
  for (const c of model.connections.values()) {
    if (!c.gatewayId) { conns.set(c.id, { status: 'ok' }); continue }
    const results = model.gateways.get(c.gatewayId).members.map((m) => member(m, c))
    const by = (s) => results.filter((r) => r[0] === s)
    const ok = by('ok').length
    if (ok && by('down').length) conns.set(c.id, { status: 'degraded', reason: `${by('down')[0][1]}; ${ok} other gateway server keeps it running` })
    else if (ok) conns.set(c.id, { status: 'ok' })
    else if (by('unknown').length) conns.set(c.id, { status: 'unknown', reason: by('unknown')[0][1] })
    else conns.set(c.id, { status: 'down', reason: [...new Set(results.map((r) => r[1]))].join('; ') })
  }
  const assets = new Map()
  for (const a of model.assets) {
    if (/stopped|suspended/i.test(a.state ?? '')) { assets.set(a.id, { status: 'stopped' }); continue }
    let worst = { status: 'ok' }
    for (const id of a.connectionIds ?? []) if (RANK[conns.get(id).status] > RANK[worst.status]) worst = conns.get(id)
    assets.set(a.id, worst)
  }
  return { net, assets, conns }
}

export function impact(model, ids, { includeLive = true } = {}) {
  const targets = [...new Set(ids)]
  for (const id of targets) if (!model.nodes.has(id) || id === 'internet') throw Object.assign(new Error(`Unknown device: ${id}`), { status: 404 })
  const base = new Set(includeLive ? model.live.filter((x) => !targets.includes(x)) : [])
  const before = judge(model, base)
  const failed = new Set([...base, ...targets])
  const after = judge(model, failed)

  const row = (a, r) => ({ id: a.id, name: a.name, kind: a.kind, process: a.process ?? 'Unassigned', owner: a.owner ?? null, environment: a.environment, status: r.status, reason: r.reason, runsPerHour: a.runsPerHour ?? 0, costPerHour: a.costPerHour ?? 0 })
  const rows = model.assets.map((a) => ({ a, was: before.assets.get(a.id).status, r: after.assets.get(a.id) }))
  const changed = rows.filter((x) => x.r.status !== x.was)
  const down = changed.filter((x) => x.r.status === 'down').map((x) => row(x.a, x.r)).sort((x, y) => y.costPerHour - x.costPerHour)
  const degraded = changed.filter((x) => x.r.status === 'degraded').map((x) => row(x.a, x.r))
  const unknown = rows.filter((x) => x.r.status === 'unknown').map((x) => row(x.a, x.r))
  const already = rows.filter((x) => x.r.status === 'down' && x.was === 'down').map((x) => row(x.a, x.r))

  const order = new Map(model.processes.map((p, i) => [p.name, { i, tier: p.tier }]))
  const processes = [...new Set(down.map((d) => d.process))].map((name) => {
    const mine = rows.filter((x) => (x.a.process ?? 'Unassigned') === name && x.r.status !== 'stopped')
    const lost = mine.filter((x) => x.r.status === 'down').length
    return { name, tier: order.get(name)?.tier, lost, total: mine.length, status: lost === mine.length ? 'stopped' : 'partly stopped' }
  }).sort((a, b) => (a.tier ?? 9) - (b.tier ?? 9) || b.lost / b.total - a.lost / a.total)

  // everything that goes dark, for the map
  const nodes = {}
  let users = 0
  for (const n of model.nodes.values()) {
    if (n.kind === 'internet') continue
    if (failed.has(n.id)) nodes[n.id] = targets.includes(n.id) ? 'failed' : 'live'
    else if (n.kind !== 'wan' && model.healthy.online(n.id) && !after.net.online(n.id)) nodes[n.id] = 'down'
    if (n.users && before.net.online(n.id) && !after.net.online(n.id)) users += n.users
  }
  for (const a of model.assets) { const s = after.assets.get(a.id).status; if (s !== 'ok') nodes[`asset:${a.id}`] = s }
  for (const g of model.gateways.values()) {
    const st = g.members.map((m) => (!m.match.nodeId ? 'unknown' : failed.has(m.match.nodeId) || !after.net.online(m.match.nodeId) ? 'down' : 'ok'))
    const s = st.every((x) => x === 'down') ? 'down' : st.every((x) => x !== 'ok') ? 'unknown' : st.includes('down') ? 'degraded' : 'ok'
    if (s !== 'ok') nodes[`gw:${g.id}`] = s
  }
  for (const p of processes) nodes[`proc:${p.name}`] = p.status === 'stopped' ? 'down' : 'degraded'

  return {
    targets: targets.map((id) => { const n = model.nodes.get(id); return { id, label: n.label, site: n.site, kind: n.kind } }),
    summary: { down: down.length, degraded: degraded.length, unknown: unknown.length, processes: processes.length, usersOffline: users, runsPerHour: sum(down, 'runsPerHour'), costPerHour: sum(down, 'costPerHour') },
    processes, down, degraded, unknown, already, nodes, network: model.at,
    owners: Object.values(Object.groupBy(down.filter((d) => d.owner?.email), (d) => d.owner.email)).map((l) => ({ ...l[0].owner, items: l.map((x) => x.name) })),
  }
}
const sum = (l, k) => l.reduce((t, x) => t + (Number(x[k]) || 0), 0)

/** What is broken right now, measured against a fully healthy network. */
export const incident = (model) => (model.live.length ? impact(model, model.live, { includeLive: false }) : null)

export function weakPoints(model) {
  return [...model.nodes.values()].filter((n) => !['internet', 'host'].includes(n.kind)).map((n) => {
    const { summary, processes } = impact(model, [n.id], { includeLive: false })
    return { id: n.id, label: n.label, site: n.site, kind: n.kind, ...summary, processNames: processes.map((p) => p.name) }
  }).filter((x) => x.down || x.degraded || x.usersOffline).sort((a, b) => b.costPerHour - a.costPerHour || b.down - a.down || b.usersOffline - a.usersOffline)
}

/** Free-text lookup by device, server, provider or site name. */
export function find(model, text) {
  const norm = (s) => ` ${short(s).replace(/[^a-z0-9]+/g, ' ').trim()} `
  const q = norm(text)
  const all = [...model.nodes.values()].filter((n) => n.kind !== 'internet')
  const exact = all.filter((n) => q.includes(norm(n.label)) || (n.ip && String(text).includes(n.ip)))
  if (exact.length) return exact
  const KIND = [[/\b(firewall|mx|router|appliance)s?\b/, 'appliance'], [/\b(isp|internet|wan|circuit|line)s?\b/, 'wan'], [/\b(ap|access point|wifi|wireless)s?\b/, 'wireless'], [/\b(core|switch)(es)?\b/, 'switch'], [/\b(server)s?\b/, 'host']]
  const kind = KIND.find(([re]) => re.test(q))?.[1]
  const GENERIC = new Set(['branch', 'data', 'center', 'centre', 'office', 'site', 'warehouse', 'the', 'hq'])
  const sites = new Set(all.map((n) => n.site).filter(Boolean))
  const site = [...sites].find((s) => norm(s).trim().split(' ').some((w) => w.length > 2 && !GENERIC.has(w) && q.includes(` ${w} `))) ?? [...sites].find((s) => q.includes(norm(s)))
  if (!kind) return []
  return all.filter((n) => n.kind === kind && (!site || n.site === site) && (!/\bcore\b/.test(q) || /core/i.test(n.label)))
}
