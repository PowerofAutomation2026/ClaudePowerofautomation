import type { Asset, Backend, ConnectionInfo, Env, LeakHit, Person } from '../types'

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

// One of Alex's running flows was edited after the sample leak (used by Blast Map).
store.filter((a) => a.kind === 'flow' && a.ownerId === 'u-1' && a.state === 'Started').slice(0, 1).forEach((a) => { a.modifiedTime = daysAgo(2) })
const day = (n: number) => daysAgo(n).slice(0, 10)
const LEAKS: LeakHit[] = [
  { email: 'alex.morgan@contoso.com', source: 'Sample stealer logs', date: day(6), exposed: ['Email addresses', 'Passwords'], malware: true },
  { email: 'alex.morgan@contoso.com', source: 'Sample web shop', date: '2023-04-11', exposed: ['Email addresses', 'Passwords'] },
  { email: 'priya.shah@contoso.com', source: 'Sample travel site', date: '2021-09-02', exposed: ['Email addresses', 'Passwords'] },
  { email: 'sam.ortega@contoso.com', source: 'Sample newsletter tool', date: '2024-01-20', exposed: ['Email addresses', 'Names'] },
]
const CONNECTORS = ['sharepointonline', 'office365', 'sql', 'teams', 'commondataserviceforapps']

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
  resultsReady: () => true,
  async readResults() {
    await sleep(250)
    const at = (h: number) => new Date(Date.now() - h * 36e5).toISOString(), row = (kind: string, h: number, ...l: string[]) => ({ kind, title: '', detail: l.map((x) => `- ${x}`).join('\n'), created: at(h) })
    return [
      row('leaks', 2, 'alex.morgan@contoso.com: Sample stealer logs. Password-stealing malware on a device. Clean the device first, then change the password.', 'priya.shah@contoso.com: Sample travel site. Password stolen from another website. Change it if it was also used at work.'),
      row('leaks', 50),
      row('fakes', 8, 'Website (do not open) cont0so[.]com: DANGER: shows your name and asks for a password', 'Instagram: https://www.instagram.com/contoso_support/'),
    ]
  },
  // The demo shows what a deployment without any key can do. The extras with a key of their own stay off, as in a fresh deployment.
  blastFeatures: () => ({ breach: false, domain: false, ip: false, search: false, freeBreach: true, freeStats: true, dns: true, breachList: true, staff: true, connections: true, pause: true, quarantine: true, revoke: true, account: true, bedrock: false, live: true }),
  async whoAmI() { return { me: { id: 'demo-admin', name: 'Demo Admin', email: 'admin@contoso.com' }, params: {} } },
  async testBreachService() { await sleep(200) },
  async checkBreaches(email) { await sleep(350); return LEAKS.filter((l) => l.email === email.toLowerCase()).map((l) => ({ ...l })) },
  async freeBreaches(email) { await sleep(250); return LEAKS.filter((l) => l.email === email.toLowerCase()).map((l) => ({ ...l })) },
  async freeDomainStats(domain) { await sleep(400); return { domain, staff: domain === 'contoso.com' ? 2 : 0, customers: domain === 'contoso.com' ? 5 : 0, lastStaff: domain === 'contoso.com' ? '2026-12-14' : undefined } },
  // Made-up companies. The second and third must NOT match anything: a name inside another name is not a match.
  async recentBreaches() { await sleep(300); const d = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); return [
    { name: 'SampleCRM', title: 'Sample CRM', domain: 'samplecrm.example', breachDate: d(21), added: d(6), data: ['Email addresses', 'Passwords', 'API keys'], accounts: 1200000 },
    { name: 'SamplePayroll', title: 'Sample Payroll', domain: 'payroll.example', breachDate: d(33), added: d(12), data: ['Email addresses', 'Bank details'], accounts: 48000 },
    { name: 'TeamsFanForum', title: 'Teams fan forum', domain: 'teams.example', breachDate: d(40), added: d(9), data: ['Email addresses'] },
    { name: 'MySampleCRMBlog', title: 'My Sample CRM blog', domain: 'mysamplecrm.example', breachDate: d(90), added: d(30), data: ['Email addresses'] }] },
  async attackedHoles() { await sleep(200); const d = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); return [
    { id: 'CVE-2026-139934', date: d(3), vendor: 'Microsoft', product: 'Azure API Management (APIM)', name: 'Microsoft Azure API Management Incorrect Authorization Vulnerability', text: 'Sample entry. Open the link for the real description.', fix: 'Follow the instructions of the supplier.' },
    { id: 'CVE-2026-40217', date: d(20), vendor: 'BerriAI', product: 'LiteLLM', name: 'BerriAI LiteLLM Unprotected Alternate Channel Vulnerability', text: 'Sample entry. Open the link for the real description.', fix: 'Follow the instructions of the supplier.' }] },
  async newHoles(word) { await sleep(150); return word === 'AWS' ? [{ id: 'CVE-2026-150291', date: '2026-12-14', score: 9.9, text: 'Sample entry for an AWS tool. Open the link for the real description.' }] : [] },
  async securityNews(topic, brand) { await sleep(250); const at = new Date(Date.now() - 20 * 6e4).toISOString(), link = `https://example.com/${topic}`; return [{ title: topic === 'brand' ? `Sample: scam mails use the name ${brand} for a fake refund` : topic === 'azure' ? 'Sample: storage account left open exposes customer files' : topic === 'aws' ? 'Sample: leaked AWS access keys used to copy S3 buckets' : 'Sample: prompt injection attack made an AI assistant leak mail', at, link }] },
  async lookupSites(names) { await sleep(120); return names.map((name) => ({ name, state: /^(contoso\.net|cont0so\.com|contoso-login\.com)$/.test(name) ? 'taken' as const : 'free' as const, mail: name === 'cont0so.com' })) },
  async searchWeb(q) { await sleep(150); return q.includes('instagram.com') ? [{ title: 'Contoso Support', url: 'https://www.instagram.com/contoso_support/' }] : q.includes('x.com') ? [{ title: 'Contoso', url: 'https://x.com/contoso' }, { title: 'A post', url: 'https://x.com/someone/status/1' }] : q.includes('facebook.com') ? [{ title: 'Contoso Fans', url: 'https://www.facebook.com/contosofans' }] : [] },
  async scanDomain(domain) {
    await sleep(700)
    if (domain !== 'contoso.com') throw new Error(`${domain} is not verified for this key. In the demo use contoso.com.`)
    return { hits: [...LEAKS.map((l) => ({ ...l })), { email: 'former.employee@contoso.com', source: 'Sample forum', date: '2025-11-03', exposed: ['Passwords'] }, { email: 'invoices@contoso.com', source: 'Malware logs, login stolen for payroll.example, bank.example', exposed: ['Passwords'], malware: true }], notes: [] }
  },
  async listStaff() { await sleep(300); return { emails: people.map((p) => p.email), truncated: false } },
  async listConnections(user, envs, onProgress) {
    const connections: ConnectionInfo[] = []
    for (const [i, e] of envs.entries()) {
      onProgress(e.name); await sleep(120)
      if (!store.some((a) => a.envId === e.id && a.ownerId === user.id)) continue
      for (let k = 0; k <= i % 3; k++) { const c = CONNECTORS[(i + k) % CONNECTORS.length]!; connections.push({ id: `${e.id}-c${k}`, envId: e.id, envName: e.name, connector: c, name: `${user.email} (${c})`, broken: false }) }
    }
    // One supplier outside Microsoft and one connector the company built itself, for "Supplier shock".
    const home = envs.find((e) => store.some((a) => a.envId === e.id && a.ownerId === user.id))
    if (home && connections.length > 3) connections.push({ id: `${home.id}-crm`, envId: home.id, envName: home.name, connector: 'samplecrm', name: `${user.email} (Sample CRM)`, broken: false }, { id: `${home.id}-pay`, envId: home.id, envName: home.name, connector: 'new-5fpayroll-20api-5f1a2b3c', name: 'Payroll API', broken: false })
    return { connections, notes: [] }
  },
  async setFlowState(asset, on) { await sleep(300); const r = store.find((a) => a.key === asset.key); if (!r) throw new Error('Not found'); r.state = on ? 'Started' : 'Stopped'; return true },
  async setAgentQuarantine(asset) { await sleep(300); if (!store.some((a) => a.key === asset.key)) throw new Error('Not found'); return true },
  async revokeSessions() { await sleep(500) },
  async setAccountEnabled() { await sleep(400) },
  async diagnostics() {
    return [{ name: 'Demo mode', ok: true, detail: 'Using built-in sample tenant. Nothing is changed in Power Platform.' }]
  },
}
