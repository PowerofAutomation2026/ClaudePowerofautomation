// The questions Copilot can ask. Shared by the in-app Copilot (Azure OpenAI) and the MCP endpoint (Copilot Studio). All read-only.
import { impact, incident, weakPoints, find } from './engine.mjs'

const trim = (i) => ({
  failed: i.targets.map((t) => `${t.label}${t.site ? ` (${t.site})` : ''}`), summary: i.summary,
  processes: i.processes, stops: i.down.map(({ name, kind, process, owner, reason, costPerHour }) => ({ name, kind, process, owner: owner?.name, reason, costPerHour })),
  keepsRunningWithoutBackup: i.degraded.map(({ name, kind, reason }) => ({ name, kind, reason })),
  cannotAssess: i.unknown.map(({ name, reason }) => ({ name, reason })), alreadyDown: i.already.map((a) => a.name), dataAsOf: i.network,
})
const S = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

export const TOOLS = [
  {
    name: 'what_stops_if', title: 'What stops if this fails?',
    description: 'Work out which business processes, flows, apps and agents stop if the named network devices, internet lines or servers fail or are rebooted. Several devices are treated as failing together.',
    inputSchema: S({ devices: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: 'Device names, e.g. ["DAL-SW-SRV-01"], or a phrase such as "Dallas firewall"' } }, ['devices']),
    run(model, { devices }) {
      if (!Array.isArray(devices) || !devices.length) throw new Error('"devices" must be a list of names')
      const ids = []
      for (const d of devices.slice(0, 20)) {
        const hits = find(model, String(d))
        if (!hits.length) return { error: `No device matches "${d}". Use list_devices to see the names.` }
        ids.push(...hits.map((h) => h.id))
      }
      const i = impact(model, ids)
      return { data: trim(i), impact: i }
    },
  },
  {
    name: 'current_incident', title: 'What is broken right now?',
    description: 'Check the live network: which devices are down now, the likely cause, and which business processes are stopped.',
    inputSchema: S({}),
    run(model) { const i = incident(model); return i ? { data: { ...trim(i), thousandEyesAlerts: model.alerts }, impact: i } : { data: { healthy: true, thousandEyesAlerts: model.alerts, dataAsOf: model.at } } },
  },
  {
    name: 'weak_points', title: 'Biggest single points of failure',
    description: 'Rank the single devices or internet lines whose failure would hurt the business most.',
    inputSchema: S({ top: { type: 'integer', minimum: 1, maximum: 25 } }),
    run(model, { top = 5 }) { return { data: weakPoints(model).slice(0, Math.min(Math.max(Number(top) || 5, 1), 25)).map(({ label, site, down, costPerHour, usersOffline, processNames }) => ({ device: label, site, automationsStopped: down, costPerHour, usersOffline, processNames })) } },
  },
  {
    name: 'list_devices', title: 'List devices',
    description: 'List network devices, internet lines and mapped servers, optionally for one site.',
    inputSchema: S({ site: { type: 'string' } }),
    run(model, { site }) { const q = String(site ?? '').toLowerCase(); return { data: [...model.nodes.values()].filter((n) => n.kind !== 'internet' && (!q || n.site?.toLowerCase().includes(q))).map((n) => ({ name: n.label, type: n.kind, site: n.site, status: n.status })) } },
  },
  {
    name: 'what_does_it_need', title: 'What does this automation depend on?',
    description: 'For a flow, app or agent: list its connections, gateway servers, data sources and the single devices that would stop it.',
    inputSchema: S({ automation: { type: 'string' } }, ['automation']),
    run(model, { automation }) {
      const q = String(automation ?? '').toLowerCase().trim()
      const a = q && (model.assets.find((x) => x.name.toLowerCase() === q) ?? model.assets.find((x) => x.name.toLowerCase().includes(q) || q.includes(x.name.toLowerCase())))
      if (!a) return { error: `No flow, app or agent matches "${automation}".` }
      const stoppers = [...model.nodes.values()].filter((n) => n.kind !== 'internet' && impact(model, [n.id], { includeLive: false }).down.some((d) => d.id === a.id)).map((n) => n.label)
      return { data: { name: a.name, kind: a.kind, process: a.process, owner: a.owner?.name, state: a.state,
        connections: (a.connectionIds ?? []).map((id) => { const c = model.connections.get(id); return { connector: c.connector, dataSource: c.server, gatewayServers: c.gatewayId ? model.gateways.get(c.gatewayId).members.map((m) => `${m.machine} (${m.match.nodeId ? m.match.detail : 'not mapped'})`) : 'cloud, no gateway' } }),
        singlePointsOfFailure: stoppers } }
    },
  },
]

export function callTool(model, name, args) {
  const t = TOOLS.find((x) => x.name === name)
  if (!t) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 })
  return t.run(model, args && typeof args === 'object' ? args : {})
}
