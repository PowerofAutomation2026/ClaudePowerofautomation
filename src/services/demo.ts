import type { Asset, Backend, Env, EnvRoleState, Person, RoleCatalogEntry, RoleRef } from '../types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const ENVS: Env[] = [
  { id: 'Default-0000', name: 'Contoso (default)', isDefault: true },
  { id: 'env-prod', name: 'Production' },
  { id: 'env-uat', name: 'UAT' },
  { id: 'env-dev', name: 'Development' },
  { id: 'env-sandbox', name: 'Sandbox - Finance' },
]

const APP_NAMES = ['Expense Tracker', 'Asset Inspector', 'Visitor Check-in', 'Leave Requests', 'Field Survey', 'Inventory Scanner', 'Onboarding Hub', 'Safety Walkthrough']
const AGENT_NAMES = ['HR Helpdesk Agent', 'IT Support Copilot', 'Sales Assistant', 'Policy Q&A Bot', 'Weather MCP Server', 'Expense Lookup Tool', 'Meeting Notes (Agent Builder)']
const FLOW_NAMES = ['Approve invoices', 'Notify on new lead', 'Sync SharePoint to SQL', 'Weekly digest email', 'Teams alert on failure', 'Archive old files', 'New hire provisioning', 'Daily backup', 'Form to Planner task']

let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString()

const store: Asset[] = []
const people: Person[] = [
  { id: 'u-1', name: 'Alex Morgan', email: 'alex.morgan@contoso.com' },
  { id: 'u-2', name: 'Priya Shah', email: 'priya.shah@contoso.com' },
  { id: 'u-3', name: 'Sam Ortega', email: 'sam.ortega@contoso.com' },
  { id: 'u-4', name: 'Jordan Lee', email: 'jordan.lee@contoso.com' },
]

ENVS.forEach((env) => {
  const n = 2 + Math.floor(rnd() * 5)
  for (let i = 0; i < n; i++) {
    const r = rnd()
    const kind = r > 0.55 ? 'app' : r > 0.15 ? 'flow' : 'agent'
    const isApp = kind === 'app'
    const owner = rnd() > 0.35 ? people[0] : pick(people)
    const name = kind === 'app' ? pick(APP_NAMES) : kind === 'flow' ? pick(FLOW_NAMES) : pick(AGENT_NAMES)
    const id = `${env.id}-${kind[0]}${i}`
    store.push({
      key: `${kind}:${env.id}:${id}`,
      id,
      kind,
      name,
      envId: env.id,
      envName: env.name,
      ownerId: owner.id,
      ownerName: owner.name,
      ownerEmail: owner.email,
      state: isApp ? 'Published' : kind === 'agent' ? pick(['Started', 'Stopped']) : pick(['Started', 'Started', 'Stopped', 'Suspended']),
      createdTime: daysAgo(100 + Math.floor(rnd() * 600)),
      modifiedTime: daysAgo(Math.floor(rnd() * 200)),
      inSolution: rnd() > 0.7,
      connections: Math.floor(rnd() * 6),
      category: kind === 'agent' ? (/MCP/.test(name) ? 'mcp' : /Tool/.test(name) ? 'tool' : /Agent Builder/.test(name) ? 'agentbuilder' : 'agent') : undefined,
    })
  }
})

// ---- Security roles (demo) ----
const ROLE_CATALOG = ['Basic User', 'Environment Maker', 'System Customizer', 'System Administrator', 'Delegate', 'Bot Author', 'Service Reader', 'Sales Manager (custom)', 'Contoso Admin Ops']
const roleId = (env: string, name: string) => `${env}-role-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`
const demoRoles = new Map<string, EnvRoleState>() // key userId|envId
function seedRoles(user: Person): void {
  if (ENVS.some((e) => demoRoles.has(`${user.id}|${e.id}`))) return
  const known = people.findIndex((p) => p.id === user.id)
  ENVS.forEach((env, i) => {
    const key = `${user.id}|${env.id}`
    const mk = (name: string, via: RoleRef['via'] = 'direct', team?: string): RoleRef => ({ id: roleId(env.id, name), name, via, team })
    if (known < 0 && i > 1) { demoRoles.set(key, { envId: env.id, envName: env.name, status: 'not-member', detail: 'no Dataverse user record', roles: [] }); return }
    const roles: RoleRef[] = [mk('Basic User')]
    if (known === 0) {
      roles.push(mk('Environment Maker'))
      if (i === 0 || i === 3) roles.push(mk('System Administrator'))
      if (i === 1) roles.push(mk('System Customizer'), mk('Sales Manager (custom)', 'team', 'Sales Ops'))
      if (i === 2) roles.push(mk('Delegate'), mk('Environment Maker', 'team', 'Makers'))
      if (i === 4) roles.push(mk('Contoso Admin Ops', 'team', 'Finance Admins'))
    } else if (known === 1) {
      if (i < 3) roles.push(mk('Environment Maker'))
      if (i === 1) roles.push(mk('Bot Author'))
    } else if (known === 2 && i === 3) roles.push(mk('Service Reader'))
    if (i === 4 && known !== 0) { demoRoles.set(key, { envId: env.id, envName: env.name, status: 'no-route', detail: 'Microsoft Dataverse connector is not in this build (simulated)', roles: [] }); return }
    demoRoles.set(key, { envId: env.id, envName: env.name, status: 'ok', systemUserId: `${user.id}-${env.id}`, disabled: known === 0 && i === 4, accessMode: 0, businessUnitId: `${env.id}-bu`, businessUnit: env.name.split(' ')[0].toLowerCase() + '-root', roles })
  })
}

export const demoBackend: Backend = {
  label: 'Demo',
  async listEnvironments() {
    await sleep(300)
    return ENVS
  },
  async resolveUser(q) {
    await sleep(350)
    const hit = people.find((p) => p.email.toLowerCase() === q.toLowerCase() || p.id === q)
    if (hit) return hit
    if (!q.includes('@')) throw new Error('No user found')
    return { id: 'u-' + q.length + q.charCodeAt(0), name: q.split('@')[0].replace(/[._]/g, ' '), email: q }
  },
  async getManager() { return { id: 'mgr', name: 'Demo Manager', email: 'manager@contoso.com' } },
  async sendMail(msg) { await sleep(500); console.info('[demo] mail to', msg.to, msg.subject, msg.attachments?.map((a) => a.name)) },
  async listSolutions(assets) {
    await sleep(400)
    const picks = assets.slice(0, 3)
    if (!picks.length) return []
    return [{ key: 'demo:sol1', envId: picks[0]!.envId, envName: picks[0]!.envName, name: 'Contoso Sales Suite', uniqueName: 'contoso_sales', version: '1.0.0.4', managed: false, assetKeys: picks.map((a) => a.key), totalComponents: picks.length + 14 }]
  },
  async listAssets(user, envs, onProgress) {
    let i = 0
    for (const e of envs) {
      await sleep(250)
      onProgress(++i, envs.length, e.name)
    }
    const assets = store.filter((a) => a.ownerId === user.id && envs.some((e) => e.id === a.envId)).map((a) => ({ ...a }))
    return { assets, notes: [{ env: '(demo)', kind: 'env' as const, level: 'info' as const, text: `Scanned ${envs.length} sample environments` }] }
  },
  async prepareOwner(envId, to) {
    await sleep(400)
    return `added ${to.email} as a member of ${envId} (demo)`
  },
  async verifyOwner() {
    return true
  },
  async transfer(asset, to, opts) {
    await sleep(300 + rnd() * 600)
    if (asset.kind === 'agent' && /Policy|IT Support/.test(asset.name)) throw new Error('HTTP 502: The response is not in a JSON format. — "Failed to reassign agent. The new owner was only partially updated, and the agent may not function correctly until another reassignment is performed." (simulated demo error)')
    if (asset.name === 'Daily backup') throw new Error('Simulated failure: flow is locked by a solution (managed)')
    const real = store.find((a) => a.key === asset.key)
    if (!real) throw new Error('Not found')
    real.ownerId = to.id
    real.ownerName = to.name
    real.ownerEmail = to.email
    void opts
  },
  async listUserRoles(user, envs, onProgress) {
    seedRoles(user)
    const out: EnvRoleState[] = []
    for (const [i, e] of envs.entries()) {
      onProgress?.(i, envs.length, e.name)
      await sleep(180)
      const st = demoRoles.get(`${user.id}|${e.id}`)
      out.push(st ? { ...st, roles: [...st.roles] } : { envId: e.id, envName: e.name, status: 'not-member', detail: 'no Dataverse user record', roles: [] })
    }
    onProgress?.(envs.length, envs.length, '')
    return out
  },
  async listRoleCatalog(envId) {
    await sleep(200)
    return ROLE_CATALOG.map<RoleCatalogEntry>((name) => ({ id: roleId(envId, name), name, businessUnitId: `${envId}-bu` }))
  },
  canAssignRoles() { return true },
  async assignRole(envId, user, role) {
    await sleep(500)
    seedRoles(user)
    const key = `${user.id}|${envId}`
    const st = demoRoles.get(key)
    if (!st || st.status !== 'ok') throw new Error(`${user.email} is not a user in this environment – add them first (simulated)`)
    if (st.roles.some((r) => r.via === 'direct' && r.id === role.id)) return 'already assigned'
    st.roles.push({ id: role.id, name: role.name, via: 'direct' })
    return 'assigned and confirmed (demo)'
  },
  async diagnostics() {
    return [{ name: 'Demo mode', ok: true, detail: 'Using built-in sample tenant. Nothing is changed in Power Platform.' }]
  },
}
