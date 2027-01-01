import { blockList, findAttackers, sampleRadarLog } from '../src/radar'
import { findLeads, impossibleTrips, isPublicIp, keepLogsLetter, mapSvg, readFacts, verdict } from '../src/trace'
import { simulate } from './flowsim'
import type { Answer } from './flowsim'
import { accountOf, judgeAccounts } from '../src/brand'
import { lookalikes, readDns } from '../src/brand'
import { byAddress, domainHits } from '../src/domain'
import assert from 'node:assert/strict'
import { afterLock, closingHtml, findCauses, fixList, openPoints } from '../src/cause'
import { briefHtml, drillRow, drillTrend, rankDrill, rememberDrill, thiefChanges } from '../src/insight'
import { test } from 'node:test'
import { agentLabel, atRisk, changedSince, isClassic, judge, startsQuarantined, lockGate, parseLeaks, leaksToText } from '../src/blast'
import { readFileSync } from 'node:fs'
import { advice, buildDash, safeLink } from '../src/results'
import { ANSWER_ID, answerDefinition, answerFiles, checkSettings, cleanDomain, flowDefinition, solutionFiles, zip } from '../src/alertFlow'
import type { AlertSettings } from '../src/alertFlow'
import { evidenceHtml, groupIps, parseSignIns } from '../src/evidence'

test('leak lists never keep passwords', () => {
  const p = parseLeaks('Ann@x.com:Secret1\nbob@x.com,hunter2\ncid@x.com, Shop, 2026-02-30\ndee@x.com, Shop, 2026-02-03\nnope\neve@x.com; fay@x.com\nhttps://site/login:gus@x.com:pw')
  assert.equal(p.stripped, 4); assert.equal(p.badLines, 1)
  assert.doesNotMatch(leaksToText(p.rows) + JSON.stringify(p), /Secret1|hunter2|:pw/)
  assert.deepEqual(p.rows.find((r) => r.email === 'dee@x.com'), { email: 'dee@x.com', source: 'Shop', date: '2026-02-03' })
  assert.deepEqual(p.rows.map((r) => r.email).sort(), ['ann@x.com', 'bob@x.com', 'cid@x.com', 'dee@x.com', 'eve@x.com', 'fay@x.com', 'gus@x.com'])
})
test('judging a hit', () => {
  const now = Date.parse('2026-06-01')
  const h = { email: 'a@x.com', source: 's', exposed: ['Passwords'] }
  assert.equal(judge({ ...h, date: '2026-05-01' }, now).level, 'high')
  assert.equal(judge({ ...h, date: '2020-05-01' }, now).level, 'check')
  assert.equal(judge({ ...h, exposed: ['Names'], date: '2026-05-01' }, now).level, 'low')
  assert.equal(judge({ ...h, exposed: [], malware: true }, now).level, 'high')
})
test('risk and the lock guard', () => {
  const f: any = { key: 'f', kind: 'flow', state: 'Started', modifiedTime: '2026-05-02T00:00:00Z' }
  assert.equal(atRisk([f], {}).length, 1); assert.equal(atRisk([f], { f: { unconfirmed: true } }).length, 1); assert.equal(atRisk([f], { f: { handed: true } }).length, 0)
  assert.ok(changedSince(f, '2026-05-02')); assert.ok(!changedSince(f, ''))
  const person = { id: 'U1', name: '', email: '' }, base = { person, me: null, dry: false, emergency: false, risky: 0, handed: 2, reconnected: true, accept: false }
  assert.ok(lockGate(base).ok)
  assert.ok(!lockGate({ ...base, reconnected: false }).ok); assert.ok(!lockGate({ ...base, risky: 1 }).ok); assert.ok(!lockGate({ ...base, emergency: true }).ok)
  assert.ok(lockGate({ ...base, emergency: true, accept: true }).ok)
  assert.ok(!lockGate({ ...base, accept: true, me: { ...person, id: 'u1' } }).ok, 'never lock yourself')
})

test('only classic Copilot Studio agents get quarantine', () => {
  const a = (meta: any, category: any = 'agent'): any => ({ kind: 'agent', category, meta })
  assert.ok(isClassic(a({ harness: 'Standard' }))); assert.ok(isClassic(a({}))); assert.ok(isClassic(a({ orchestration: 'Generative' })))
  for (const x of [a({ flavor: 'GitHub Copilot' }), a({ harness: 'Microsoft Copilot' }), a({}, 'agentbuilder'), a({}, 'bedrock')]) assert.ok(!isClassic(x), agentLabel(x))
  assert.ok(startsQuarantined(a({ isQuarantined: 'true' }))); assert.ok(!startsQuarantined(a({ isQuarantined: 'false' })))
})

const S: AlertSettings = { alertTo: ['a@x.com'], domains: ['x.com'], suppliers: ['s.com'], brands: ['@{evil()}', "O'Brand & Co"], extraFeeds: ['https://f.example/rss'], checkPeople: true, notifyEmployee: true, perMinute: 10, appUrl: 'https://apps.powerapps.com/play/1?a=b' }
for (const askToLock of [false, true]) test(`flow: every reference resolves and names are unique (ask to lock: ${askToLock})`, () => {
  const def = flowDefinition({ ...S, askToLock, checkLookalikes: true, resultsSite: 'https://x.sharepoint.com/sites/Sec' }), names = new Set<string>(), exprs: string[] = []
  const strings = (x: any): void => { if (typeof x === 'string') exprs.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(strings) }
  const walk = (acts: any) => {
    for (const [n, a] of Object.entries<any>(acts)) {
      assert.ok(!names.has(n), `duplicate ${n}`); names.add(n); assert.ok(n.length <= 80)
      for (const dep of Object.keys(a.runAfter)) assert.ok(dep in acts, `${n} waits for ${dep}, which is not beside it`)
      assert.ok(!(a.type === 'InitializeVariable' && acts !== def.actions))
      if (a.actions) walk(a.actions); if (a.else) walk(a.else.actions)
      const { actions, else: other, ...own } = a; if (n !== 'Settings') strings(own)
    }
  }
  walk(def.actions)
  for (const e of exprs) {
    for (const m of e.matchAll(/(?:outputs|body|items|actions)\('([^']+)'\)/g)) assert.ok(names.has(m[1]!), `${m[1]} in ${e}`)
    for (const m of e.matchAll(/variables\('([^']+)'\)/g)) assert.ok(['People', 'Mentions', 'Problems', 'FeedProblems', 'FakeSites', 'SiteDate', 'SiteText', 'SiteSign', 'DarkWeb', 'Accounts', 'CloudProblems'].includes(m[1]!))
    const code = e.replace(/'(?:[^']|'')*'/g, "''"); let d = 0
    for (const c of code) { if (c === '(') d++; if (c === ')') d--; assert.ok(d >= 0, e) }
    if (code.includes('@')) assert.equal(d, 0, e)
  }
  assert.match(def.actions.Settings.inputs.brandWatch[0].brand, /^@@\{/, 'typed text is not run as an expression')
  assert.doesNotMatch(exprs.join(), /O'Brand/)
  assert.equal(names.has('Block_sign_in'), askToLock, 'the flow can only lock when the admin asked for it')
  if (askToLock) assert.deepEqual(def.actions.Anything_to_report.actions.Each_lock.actions.Approved.expression, { equals: [`@outputs('Ask_to_lock')?['body/outcome']`, 'Approve'] })
})
test('flow: without staff check the directory is still valid and settings are validated', () => {
  assert.deepEqual(checkSettings(S), [])
  assert.ok(checkSettings({ ...S, alertTo: ['x'], domains: [] }).length === 2)
  assert.equal(cleanDomain('https://www.X.com/a?b'), 'x.com')
  const f = solutionFiles(S); assert.ok(JSON.parse(f[Object.keys(f).find((k) => k.startsWith('Workflows/'))!]!))
  assert.equal(new DataView(zip(f).buffer).getUint32(0, true), 0x04034b50)
})

const CSV = '\uFEFF"Date (UTC)",Username,"IP address",Location,Application,Status,Browser,"Operating System","Request ID"\r\n' + [
  ['2026-05-01T08:00:00Z', 'A@x.com', '1.1.1.1', 'Lyon, Rhone, FR', 'Office', 'Success'], ['2026-05-11T08:00:00Z', 'a@x.com', '1.1.1.1', 'Lyon, Rhone, FR', 'Office', 'Success'],
  ['2026-05-12 03:00:00', 'a@x.com', '9.9.9.9', 'Oslo, Oslo, NO', '<script>alert(1)</script>', 'Success'], ['2026-05-12T04:00:00Z', 'a@x.com', '2.2.2.2', 'Paris, IdF, FR', 'Office', 'Failure'], ['2026-05-12T04:00:00Z', 'b@x.com', '9.9.9.9', 'Oslo, Oslo, NO', 'Office', 'Success'],
].map((r) => [...r, 'Edge', 'Windows', 'id'].map((c) => `"${c}"`).join(',')).join('\r\n')
test('evidence: only the person, only new countries are suggested, output is escaped', () => {
  const g = groupIps(parseSignIns(CSV), 'a@x.com', '2026-05-10')
  assert.equal(g.baseline, 1); assert.equal(g.groups.length, 3)
  assert.deepEqual(g.groups.filter((x) => x.suspect).map((x) => x.ip), ['9.9.9.9'])
  assert.equal(g.groups[0]!.first, '2026-05-12T03:00:00.000Z')
  const none = groupIps(parseSignIns(CSV), 'a@x.com', '2026-04-01'); assert.ok(none.groups.every((x) => !x.suspect), 'no baseline, no accusation')
  const html = evidenceHtml({ company: '<b>', contact: '', person: 'a@x.com', leak: '', leakDate: '', file: 'f', hash: 'h', groups: g.groups, actions: [], what: '', demo: false })
  assert.doesNotMatch(html, /<script>|<td><b>/)
  assert.throws(() => parseSignIns('a,b\n1,2'), /Missing column/)
})

test('fire drill ranks by running flows and never hides a failed check', () => {
  const p = (n: string): any => ({ id: n, name: n, email: `${n}@X.com` }), flow = (name: string, state = 'Started'): any => ({ key: name, name, kind: 'flow', state })
  const a = drillRow(p('a'), [flow('f1', 'Stopped')], 9, false), b = drillRow(p('b'), [flow('f2'), flow('f3')], null, false), bad = { ...drillRow(p('c'), [], null, true), error: 'HTTP 403' }
  assert.deepEqual(rankDrill([bad, a, b]).map((r) => r.name), ['b', 'a', 'c'])
  const mem = rememberDrill({}, [a, b, bad], '2026-12-01T00:00:00Z')
  assert.deepEqual(Object.keys(mem).sort(), ['a@x.com', 'b@x.com'])
  assert.match(drillTrend(drillRow(p('b'), [flow('f2')], null, false), mem), /^1 fewer than/); assert.equal(drillTrend(bad, mem), '')
})

test('thief timeline: only successful sign-ins, only shortly before a change', () => {
  const s = (at: string, ok = true): any => ({ at, ok, ip: '1.1.1.1', location: 'x' }), item = (key: string, modifiedTime?: string): any => ({ key, name: key, kind: 'flow', modifiedTime })
  const signs = [s('2026-12-01T10:00:00.000Z'), s('2026-12-01T10:30:00.000Z'), s('2026-12-01T20:00:00.000Z', false)]
  const r = thiefChanges([item('hit', '2026-12-01T10:45:00Z'), item('before', '2026-12-01T09:59:00Z'), item('late', '2026-12-01T12:31:00Z'), item('failed', '2026-12-01T20:05:00Z'), item('none')], signs)
  assert.deepEqual(r.map((x) => [x.asset.key, x.minutes]), [['hit', 15]])
})

test('manager brief is escaped and does not overclaim', () => {
  const person: any = { id: '1', name: '<b>A</b>', email: 'a@x.com' }, flow: any = { key: 'f', name: '<script>x</script>', kind: 'flow', state: 'Started', envName: 'E' }
  const base = { person, hits: [], leakDate: '', assets: [flow], st: {}, locked: false, blocked: false, reconnected: false, notes: 0, demo: false }
  const h = briefHtml(base)
  assert.ok(!h.includes('<script>') && !h.includes('<b>A</b>')); assert.match(h, /does not prove that someone used it/); assert.match(h, /Nothing has been changed yet/); assert.match(h, /leak date is not known/)
  const moved = { ...base, st: { f: { handed: true } }, locked: true }
  assert.match(briefHtml(moved), /still use the old connections/); assert.ok(!/No running process/.test(briefHtml(moved)))
  assert.match(briefHtml({ ...moved, reconnected: true }), /No running process/)
})

const sign = (at: string, o: any = {}): any => ({ at, ok: true, ip: '9.9.9.9', user: 'a@x.com', client: 'Browser', requirement: '', mfa: '', protocol: '', ...o })
test('root cause: each rule fires on its own sign and nothing fires without signs', () => {
  const ids = (hits: any[], mine: any[], unknown: any[]) => findCauses({ hits, mine, unknown }).map((c) => c.id)
  const hit = { email: 'a@x.com', source: 'Shop', exposed: ['Passwords'] }, T = '2026-12-01T10:00:00.000Z'
  assert.deepEqual(ids([], [], []), [])
  assert.deepEqual(ids([{ ...hit, malware: true }], [], []), ['malware'])
  assert.equal(findCauses({ hits: [hit], mine: [], unknown: [] })[0]!.sure, 'possible'); assert.equal(findCauses({ hits: [hit], mine: [], unknown: [sign(T)] })[0]!.sure, 'likely')
  const fails = (k: number) => Array.from({ length: k }, (_, i) => sign(`2026-12-01T09:${10 + i}:00.000Z`, { ok: false }))
  assert.deepEqual(ids([], fails(10), [sign(T)]), ['guessed']); assert.deepEqual(ids([], fails(9), [sign(T)]), []); assert.deepEqual(ids([], fails(20), [sign(T, { ok: false })]), [])
  assert.deepEqual(ids([], [], [sign(T, { client: 'IMAP4' })]), ['old']); assert.deepEqual(ids([], [], [sign(T, { protocol: 'Device code' })]), ['device-code'])
  assert.deepEqual(ids([], [], [sign(T, { requirement: 'Single-factor authentication' })]), ['no-mfa'])
  assert.deepEqual(ids([], [], [sign(T, { requirement: 'singleFactorAuthentication', mfa: 'MFA requirement satisfied by claim in the token' })]), ['session'])
  assert.deepEqual(ids([], [], [sign(T, { client: 'Mobile Apps and Desktop clients' })]), [])
})

test('a case closes only when the thief is out and every hole is handled', () => {
  const lock = '2026-12-01T10:00:00.000Z', late = sign('2026-12-01T12:00:00.000Z'), soon = sign('2026-12-01T10:30:00.000Z')
  assert.equal(afterLock('', [late], []).state, 'not-locked'); assert.equal(afterLock(lock, [soon], [soon]).state, 'need-log')
  assert.equal(afterLock(lock, [late], [soon]).state, 'quiet'); assert.equal(afterLock(lock, [late], [late]).state, 'active')
  const fixes = fixList([], 0), marks = Object.fromEntries(fixes.map((f) => [f.id, { as: 'done' as const, at: lock }]))
  assert.deepEqual(openPoints(fixes, { marks }, { state: 'quiet' }), [])
  assert.equal(openPoints(fixes, { marks }, { state: 'active' }).length, 1, 'ticks cannot hide a thief who is still in')
  assert.equal(openPoints(fixes, { marks }, { state: 'not-locked' }).length, 1)
  const html = closingHtml({ person: '<i>a</i>', leak: '', leakDate: '', causes: [], fixes, file: { marks, closedAt: lock }, after: { state: 'active' }, lock, actions: [], demo: false })
  assert.ok(!html.includes('<i>')); assert.match(html, /Status: <b>OPEN/); assert.match(html, /cause is not known/)
})

test('whole domain: breach details are joined, unknown breaches are kept, malware counts as urgent', () => {
  const cat = [{ Name: 'Shop', Title: 'The Shop', BreachDate: '2020-01-02', DataClasses: ['Names'] }, { Name: 'Logs', Title: 'Logs', BreachDate: '2026-01-02', DataClasses: ['Passwords'], IsStealerLog: true }]
  const r = byAddress(domainHits('x.com', { Ann: ['Shop', 'Brand new'], bob: ['Logs'] }, cat, { cid: ['bank.com'], dee: [] }))
  assert.deepEqual(r.map((x) => x.email), ['ann@x.com', 'bob@x.com', 'cid@x.com'])
  assert.deepEqual(r[0]!.hits.map((h) => h.source), ['The Shop', 'Brand new']); assert.equal(judge(r[0]!.hits[0]!).level, 'low'); assert.equal(judge(r[0]!.hits[1]!).level, 'check')
  assert.equal(judge(r[1]!.hits[0]!).level, 'high'); assert.equal(judge(r[2]!.hits[0]!).level, 'high')
  assert.deepEqual(domainHits('x.com', {}, cat), [])
})

test('lookalike websites: valid, unique, without our own, and an unclear answer is never "free"', () => {
  const l = lookalikes('contoso.co.uk', ['contoso.com'])
  assert.ok(l.length > 30 && l.length <= 60); assert.equal(new Set(l).size, l.length); assert.ok(!l.includes('contoso.co.uk') && !l.includes('contoso.com'))
  assert.ok(l.includes('contoso.net') && l.includes('contoso-login.co.uk') && l.includes('c0ntoso.co.uk'))
  l.forEach((x) => assert.match(x, /^[a-z0-9][a-z0-9-]*(\.[a-z0-9]+)+$/)); assert.deepEqual(lookalikes('nodot'), [])
  assert.equal(readDns('a', { Status: 3 }, null).state, 'free'); assert.equal(readDns('a', null, null).state, 'unknown'); assert.equal(readDns('a', { Status: 2 }, null).state, 'unknown')
  const ns = { Status: 0, Answer: [{ type: 2, data: 'ns' }] }
  assert.deepEqual(readDns('a', ns, { Status: 0, Answer: [{ type: 15, data: '0 .' }] }), { name: 'a', state: 'taken', mail: false }); assert.ok(readDns('a', ns, { Status: 0, Answer: [{ type: 15, data: '10 mx.a.' }] }).mail)
})

// ---------- the flow, run step by step with pretend answers ----------
const FULL: AlertSettings = { alertTo: ['Boss@x.com'], domains: ['contoso.com'], suppliers: ['payroll.example'], brands: ['Contoso'], extraFeeds: [], checkPeople: true, notifyEmployee: false, askToLock: true, checkLookalikes: true, checkDarkWeb: true, perMinute: 60, appUrl: 'https://apps.powerapps.com/play/e/x', domainApi: 'shared_new-5fpwned', searchApi: 'shared_new-5fbrand' }
const NOW = '2026-12-30T00:10:05Z', b64 = (x: any) => ({ '$content-type': 'application/rdap+json', $content: Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64') })
const breach = (Name: string, AddedDate: string, o: any = {}) => ({ Name, Title: `${Name} title`, Domain: 'shop.example', AddedDate, BreachDate: '2026-12-01', PwnCount: 5, DataClasses: ['Email addresses', 'Passwords'], IsStealerLog: false, ...o })
const world = (over: Record<string, Answer | ((p: any) => Answer)> = {}) => (op: string, p: any): Answer => {
  const key = op === 'GET' ? Object.keys(over).find((k) => p.includes(k)) : op
  const o = key ? over[key] : undefined
  if (o) return typeof o === 'function' ? o(p) : o
  if (op === 'AllBreaches') return { body: [breach('Shop', '2026-12-29T20:00:00Z'), breach('Old', '2026-12-01T00:00:00Z')] }
  if (op === 'ListMyDomains') return { body: [{ DomainName: 'Contoso.com' }] }
  if (op === 'ListDomainBreaches') return { body: { 'Ann.Lee': ['Old', 'Shop'], boss: ['Shop'], cid: ['Old'] } }
  if (op === 'AllBreachesAccount') return p.account.startsWith('account-exists') || /^ann@/i.test(p.account) ? { body: [breach('Shop', '2026-12-29T20:00:00Z')] } : { status: 404 }
  if (op === 'SearchUserV2') return { body: { value: [{ Id: '1', Mail: 'Ann@Contoso.com' }, { Id: '2', Mail: 'bob@contoso.com' }, { Id: '3', Mail: null }] } }
  if (op === 'ListFeedItems') return { body: [] }
  if (op === 'SearchWeb') return { body: p.q.includes('instagram') ? { web: { results: [{ title: 'Help', url: 'https://www.instagram.com/contoso_support/' }, { title: 'No', url: 'https://www.instagram.com/other/' }] } } : {} }
  if (op === 'StartAndWaitForAnApproval') return { body: { outcome: 'Approve' } }
  if (['SendEmailV2', 'PostMessageToConversation', 'UpdateUser', 'RefreshTokens'].includes(op)) return { body: {} }
  if (op === 'GET') {
    if (p.includes('cisagov')) return { body: JSON.stringify({ vulnerabilities: [kev('CVE-2026-2', 'N-able', 'N-central', '2026-12-20'), kev('CVE-2026-1', 'Microsoft', 'Azure APIM', '2026-12-04'), kev('CVE-2026-3', 'BerriAI', 'LiteLLM', '2026-11-18'), kev('CVE-2020-9', 'Microsoft', 'Azure Old', '2022-01-01')] }) }
    if (p.includes('nvd.nist.gov')) return { body: { vulnerabilities: p.includes('=Azure') ? [nvd('CVE-2026-1', 9.8), nvd('CVE-2026-7', 5), { cve: { id: 'CVE-2026-66', descriptions: [{ value: 'In the Linux kernel, x' }] } }, { cve: { id: 'CVE-2026-8', descriptions: [], metrics: {} } }] : [] } }
    if (p.includes('dns.google')) return { body: p.includes('name=contoso.net&') || p.includes('name=contoso.org&') ? { Status: 0, Answer: [{ type: 2 }] } : { Status: 3 } }
    if (p.includes('/domain/contoso.net')) return { body: b64({ events: [{ eventAction: 'last changed', eventDate: '2026-12-29T01:00:00Z' }, { eventAction: 'registration', eventDate: '2026-12-29T09:00:00Z' }] }) }
    if (p.includes('/domain/contoso.org')) return { body: b64({ events: [{ eventAction: 'registration', eventDate: '2011-01-01T09:00:00Z' }] }) }
    if (p === 'https://contoso.net') return { body: '<h1>CONTOSO</h1><input type="password">' }
    if (p.includes('ransomware.live')) return { body: [{ victim: 'Contoso Ltd', group: 'gang', discovered: '2026-12-29 21:00:00.123456', domain: 'contoso.com' }, { victim: 'Contoso Ltd', group: 'gang', discovered: '2026-12-20 21:00:00', domain: '' }, { victim: 'Else', group: 'g', discovered: '2026-12-29 21:00:00', domain: null }] }
    if (p.includes('hudsonrock')) return { body: { employees: 3, users: 9, last_employee_compromised: '2026-12-29T10:00:00.000Z' } }
  }
  throw new Error(`no pretend answer for ${op} ${p}`)
}
const kev = (cveID: string, vendorProject: string, product: string, dateAdded: string) => ({ cveID, vendorProject, product, vulnerabilityName: `${product} hole`, dateAdded, shortDescription: 'Bad | thing\nhappens', requiredAction: 'Update it' })
const nvd = (id: string, baseScore: number) => ({ cve: { id, descriptions: [{ lang: 'en', value: `About ${id}` }], metrics: { cvssMetricV31: [{ cvssData: { baseScore } }] } } })
const ops = (r: ReturnType<typeof simulate>, op: string) => r.sent.filter((x) => x.op === op).map((x) => x.params)

test('flow run: every kind of finding arrives in one alert', () => {
  const r = simulate(flowDefinition(FULL), NOW, world())
  assert.deepEqual(r.errors, []); assert.ok(!r.failed)
  assert.deepEqual(r.vars.People.map((x: any) => x.Person), ['ann.lee@contoso.com', 'boss@contoso.com']); assert.equal(r.vars.People[0].Urgent, true)
  assert.deepEqual(r.vars.FakeSites.map((x: any) => [x.Site, x.New, x.Sign.slice(0, 6)]), [['contoso.net', 'NEW', 'DANGER']])
  assert.deepEqual(r.vars.DarkWeb.map((x: any) => x.About), ['YOUR COMPANY', 'YOUR COMPANY', 'YOUR COMPANY']); assert.match(r.vars.DarkWeb[0].What, /Contoso Ltd/)
  assert.deepEqual(r.vars.Accounts.map((x: any) => x.Link), ['https://www.instagram.com/contoso_support/'])
  const mail = ops(r, 'SendEmailV2')[0]; for (const x of ['ann.lee@contoso.com', 'contoso.net', 'gang', 'contoso_support', 'blast=ann.lee%40contoso.com']) assert.ok(mail['emailMessage/Body'].includes(x), x)
  assert.deepEqual(ops(r, 'UpdateUser').map((p) => [p.id, p['body/accountEnabled']]), [['ann.lee@contoso.com', false], ['boss@contoso.com', false]])
})
test('flow run: only Approve locks, and people who get the alerts are never offered', () => {
  for (const a of [{ body: { outcome: 'Reject' } }, { status: 408 }]) { const r = simulate(flowDefinition(FULL), NOW, world({ StartAndWaitForAnApproval: a })); assert.equal(ops(r, 'UpdateUser').length, 0); assert.equal(ops(r, 'RefreshTokens').length, 0); assert.ok(!r.failed) }
  const r = simulate(flowDefinition({ ...FULL, alertTo: ['Ann.Lee@contoso.com'] }), NOW, world())
  assert.deepEqual(ops(r, 'RefreshTokens').map((p) => p.id), ['boss@contoso.com'])
  const b = simulate(flowDefinition(FULL), NOW, world({ UpdateUser: { status: 403 } })); assert.equal(ops(b, 'RefreshTokens').length, 2, 'sessions end even when the block fails'); assert.match(ops(b, 'SendEmailV2')[1]['emailMessage/Body'], /Block sign-in: <b>Failed/)
})
test('flow run: without custom connectors staff are checked one by one', () => {
  const r = simulate(flowDefinition({ ...FULL, domainApi: undefined, searchApi: undefined, brands: [] }), NOW, world())
  assert.deepEqual(r.errors, []); assert.deepEqual(r.vars.People.map((x: any) => x.Person), ['Ann@Contoso.com']); assert.equal(ops(r, 'SearchWeb').length, 0)
  const bad = simulate(flowDefinition({ ...FULL, domainApi: undefined }), NOW, world({ AllBreachesAccount: (p: any) => p.account.startsWith('account-exists') ? { body: [breach('Shop', '')] } : { status: 500 } }))
  assert.equal(bad.vars.Problems.length, 2, 'an unanswered check is reported, not counted as clean')
})
test('flow run: quiet when nothing is new, and nothing unclear counts as clean', () => {
  const calm = { AllBreaches: { body: [breach('Old', '2026-12-01T00:00:00Z')] }, 'dns.google': { body: { Status: 3 } }, 'ransomware.live': { body: [{ victim: 'Else', group: 'g', discovered: '2026-12-29 21:00:00' }] }, hudsonrock: { body: { employees: 0, last_employee_compromised: null } }, SearchWeb: { body: {} } }
  const r = simulate(flowDefinition(FULL), NOW, world(calm)); assert.deepEqual(r.errors, []); assert.equal(ops(r, 'SendEmailV2').length, 0)
  const noon = simulate(flowDefinition(FULL), '2026-12-30T12:10:00Z', world(calm)); assert.equal(noon.sent.filter((x) => String(x.params).includes('dns.google')).length, 0)
  const down = simulate(flowDefinition(FULL), NOW, world({ ...calm, 'ransomware.live': { body: { message: 'moved' } }, hudsonrock: { status: 500 }, SearchWeb: { status: 429 }, 'dns.google': { status: 500 } }))
  assert.ok(!down.failed); assert.ok(['Ransomware', 'Malware', 'Account', 'Lookalike'].every((w) => down.vars.FeedProblems.some((p: any) => p.Problem.startsWith(w))))
  const unver = simulate(flowDefinition(FULL), NOW, world({ ListMyDomains: { body: [] } })); assert.match(ops(unver, 'SendEmailV2')[0]['emailMessage/Body'], /NOT checked/)
  const dead = simulate(flowDefinition(FULL), NOW, world({ AllBreaches: { status: 401 } })); assert.match(ops(dead, 'SendEmailV2')[0]['emailMessage/Body'], /NOT checked. Look at the Have I Been Pwned/); assert.ok(dead.vars.DarkWeb.length, 'the other checks go on')
})
test('fake accounts: only real account pages with the brand, without our own', () => {
  assert.deepEqual(accountOf('https://www.linkedin.com/company/Contoso-Help/'), { network: 'LinkedIn', handle: 'contoso-help' }); assert.equal(accountOf('https://www.instagram.com/p/abc/'), null); assert.equal(accountOf('https://evilx.com/contoso'), null)
  const r = judgeAccounts('Contoso', ['https://x.com/contoso', 'https://x.com/Contoso_Support/status/1', 'https://www.tiktok.com/@contosofan', 'https://x.com/other'].map((url) => ({ url, title: 'Contoso' })), ['https://x.com/contoso'])
  assert.deepEqual(r.map((a) => [a.handle, a.level]), [['contoso_support', 'likely'], ['contosofan', 'check']])
})

// ---------- trace ----------
const si = (at: string, ip: string, country: string, o: any = {}) => ({ at, user: 'a@x.com', ip, location: country, country, app: '', ok: true, status: '', agent: 'Office laptop browser 100.0', requestId: '', ...o })
test('trace: a missing VPN flag is "not checked", never "no VPN"', () => {
  const doc = { is_datacenter: true, is_tor: false, is_proxy: false, is_vpn: true, vpn: { service: 'NordVPN' }, company: { name: 'PacketHub S.A.' }, abuse: { email: 'abuse@packethub.tech' }, location: { country: 'France', city: 'Marseille' } }
  const f = readFacts('8.8.8.8', doc); assert.equal(f.hidden, 'vpn'); assert.match(verdict(f), /NordVPN/); assert.equal(f.abuse, 'abuse@packethub.tech'); assert.equal(f.lat, undefined)
  assert.equal(readFacts('8.8.8.8', { company: { name: 'X' } }).hidden, 'unknown'); assert.equal(readFacts('8.8.8.8', { is_vpn: false, is_tor: false, is_proxy: false, is_datacenter: false }).hidden, 'no')
  assert.throws(() => readFacts('8.8.8.8', { error: 'bad key' })); assert.throws(() => readFacts('8.8.8.8', ''))
  assert.deepEqual(['10.0.0.1', '172.20.1.1', '100.64.0.1', '8.8.8.8', '2001:db8::1', 'fe80::1', '999.1.1.1', 'x'].map(isPublicIp), [false, false, false, true, true, false, false, false])
})
test('trace: finds the slip, and never points at the victim', () => {
  const odd = { agent: 'Odd browser on old tablet 9.0', session: 's9' }
  const log = [si('2026-05-01T08:00:00Z', '1.1.1.1', 'FR', { session: 'h' }), si('2026-05-12T08:00:00Z', '9.9.9.9', 'NO', odd), si('2026-05-12T07:00:00Z', '4.4.4.4', 'PT', { ...odd, ok: false }), si('2026-05-12T07:30:00Z', '5.5.5.5', 'PT', { agent: odd.agent, user: 'b@x.com' }), si('2026-05-13T08:00:00Z', '6.6.6.6', 'FR')]
  const l = findLeads(log, 'A@x.com', new Set(['9.9.9.9']), '2026-05-10')
  assert.deepEqual(l.map((x) => [x.ip, x.sure]), [['4.4.4.4', 'strong'], ['5.5.5.5', 'possible']])
  assert.deepEqual(findLeads(log, 'a@x.com', new Set(['9.9.9.9']), '2026-05-10', { '4.4.4.4': { ip: '4.4.4.4', hidden: 'vpn' } }).map((x) => x.ip), ['5.5.5.5'])
  const both = new Set(['9.9.9.9', '4.4.4.4']), no = { ip: '4.4.4.4', hidden: 'no' as const }, vpn = { ip: '9.9.9.9', hidden: 'vpn' as const }
  assert.deepEqual(findLeads(log, 'a@x.com', both, '2026-05-10', { '4.4.4.4': no, '9.9.9.9': vpn }).map((x) => x.ip), ['4.4.4.4', '5.5.5.5'], 'also when it is already ticked')
  assert.deepEqual(findLeads(log, 'a@x.com', both, '2026-05-10', { '4.4.4.4': no }).map((x) => x.ip), ['5.5.5.5'], 'no slip when nothing is known to be hidden')
  const stolen = [si('2026-05-01T08:00:00Z', '1.1.1.1', 'FR', { session: 'h' }), si('2026-05-12T08:00:00Z', '9.9.9.9', 'NO', { session: 'h' }), si('2026-05-12T09:00:00Z', '7.7.7.7', 'FR', { session: 'h' })]
  assert.deepEqual(findLeads(stolen, 'a@x.com', new Set(['9.9.9.9']), '2026-05-10'), [], 'a stolen session started at the victim')
  assert.deepEqual(findLeads(log.slice(1), 'a@x.com', new Set(['9.9.9.9']), '2026-05-10').map((x) => x.ip), ['4.4.4.4'], 'no normal device known, so no device clue')
})
test('trace: impossible trip, map and letter', () => {
  const t = impossibleTrips([si('2026-05-12T08:00:00Z', '1.1.1.1', 'US'), si('2026-05-12T09:00:00Z', '9.9.9.9', 'NO'), si('2026-05-14T09:00:00Z', '1.1.1.1', 'US')])
  assert.equal(t.length, 1); assert.ok(t[0]!.km > 5000)
  const svg = mapSvg([{ n: '1', ip: '<x>', lat: 60, lon: 10, exact: true, kind: 'hidden', label: '"' }], true); assert.ok(!svg.includes('<x>')); assert.match(svg, /cx="527/)
  assert.match(keepLogsLetter({ company: 'X', contact: '', demo: true }, { ip: '9.9.9.9', hidden: 'no', abuse: 'a@b.c' }, [si('2026-05-12T09:00:00Z', '9.9.9.9', 'NO')]), /^DEMO DATA/)
})
test('evidence: the JSON download is read too', () => {
  const r = parseSignIns(JSON.stringify([{ id: 'r1', createdDateTime: '2026-05-12T03:00:00Z', userPrincipalName: 'A@x.com', ipAddress: '9.9.9.9', location: { city: 'Oslo', state: 'Oslo', countryOrRegion: 'NO', geoCoordinates: { latitude: 59.9, longitude: 10.7 } }, status: { errorCode: 0 }, sessionId: 's', userAgent: 'U' }, { createdDateTime: '2026-05-12T04:00:00Z', userPrincipalName: 'a@x.com', ipAddress: '9.9.9.9', status: { errorCode: 50126, failureReason: 'Bad password' } }]))
  assert.deepEqual(r.map((x) => [x.ok, x.country, x.lat]), [[true, 'NO', 59.9], [false, '', undefined]]); assert.throws(() => parseSignIns('[]'))
})

// ---------- attack radar ----------
test('radar: decoy, spray and guessing, without blocking our own office', () => {
  const f = (i: number, user: string, ip: string, ok = false, day = 12) => si(`2026-05-${day}T08:${String(i).padStart(2, '0')}:00Z`, ip, 'NO', { user, ok })
  const log = [f(1, 'trap@x.com', '9.9.9.9'), f(2, 'a@x.com', '9.9.9.9', true), ...[1, 2, 3, 4, 5].map((i) => f(i, `u${i}@x.com`, '8.8.4.4')), ...[1, 2, 3, 4, 5].map((i) => f(i, `u${i}@x.com`, '1.1.1.1')), ...[1, 2, 3].map((i) => f(i + 10, `u${i}@x.com`, '1.1.1.1', true)),
    ...Array.from({ length: 10 }, (_, i) => f(i, 'b@x.com', '4.4.4.4')), ...[1, 2, 3, 4, 5].map((i) => f(1, `u${i}@x.com`, '5.5.5.5', false, 10 + i * 3)), f(1, 'c@x.com', '6.6.6.6')]
  const r = findAttackers(log, [' TRAP@x.com ', ''])
  assert.deepEqual(r.map((a) => [a.ip, a.level]).sort(), [['1.1.1.1', 'possible'], ['4.4.4.4', 'possible'], ['8.8.4.4', 'likely'], ['9.9.9.9', 'certain']])
  assert.deepEqual(r[0]!.gotIn, ['a@x.com']); assert.equal(blockList(r).split('\n').sort().join(), '8.8.4.4/32,9.9.9.9/32')
  assert.equal(findAttackers(log, [''])[0]!.level, 'likely'); assert.equal(findAttackers(sampleRadarLog(Date.now()), ['payroll.admin@contoso.com'])[0]!.level, 'certain')
})

// ---------- results list and classic agent ----------
const SITE = 'https://x.sharepoint.com/sites/Sec'
test('results list: made once, one row per kind, "check" last, and a failure never stops the alert', () => {
  const list = (p: any) => p['parameters/method'] === 'GET' ? { status: 404 } : { body: {} }
  const r = simulate(flowDefinition({ ...FULL, askToLock: false, resultsSite: SITE + '/' }), NOW, world({ HttpRequest: list }))
  assert.deepEqual(r.errors, []); const h = ops(r, 'HttpRequest'); assert.equal(h[0].dataset, SITE)
  assert.equal(h.filter((x) => x['parameters/uri'].endsWith('createfieldasxml')).length, 2)
  const rows = h.filter((x) => x['parameters/uri'].endsWith('/items')).map((x) => JSON.parse(x['parameters/body']))
  assert.deepEqual(rows.map((x) => x.Kind), ['leaks', 'darkweb', 'fakes', 'azure', 'ai', 'services', 'leaksites', 'check']); assert.match(rows[0].Detail, /ann\.lee@contoso\.com/); assert.match(rows[2].Detail, /contoso\[\.\]net/); assert.equal(rows.at(-1).Title, 'All checks finished')
  const again = simulate(flowDefinition({ ...FULL, askToLock: false, resultsSite: SITE }), NOW, world({ HttpRequest: { body: { Id: 1 } } })); assert.equal(ops(again, 'HttpRequest').length, 9)
  const broken = simulate(flowDefinition({ ...FULL, askToLock: false, resultsSite: SITE }), NOW, world({ HttpRequest: { status: 403 } })); assert.deepEqual(ops(broken, 'SendEmailV2').map((m) => /not saved/.test(m['emailMessage/Subject'])).sort(), [false, true])
  assert.ok(checkSettings({ ...FULL, resultsSite: 'https://evil.com/x' }).length)
})
test('answer flow: fresh, old, empty and broken results', () => {
  const ask = (kind: string, check: any, rows: any, now = NOW) => { const r = simulate(answerDefinition(SITE, 'https://a.b/x'), now, (_op, p) => p['parameters/uri'].includes("'check'") ? check : rows, { text: kind }); return { text: r.res.Respond_to_the_agent!.body.answer as string, r } }
  const good = { body: { value: [{ Title: 'All checks finished', Detail: null, Created: '2026-12-29T18:12:00Z' }] } }, row = { body: { value: [{ Title: '1 new', Detail: '- ann', Created: '2026-12-28T18:12:00Z' }] } }
  const a = ask('leaks', good, row); assert.match(a.text, /^Last check: 2026-12-29 18:12 UTC\. All checks finished/); assert.match(a.text, /- ann/); assert.match(a.text, /Open Blast Map: https:\/\/a\.b\/x$/); assert.deepEqual(a.r.errors, [])
  assert.match(ask('leaks', good, row, '2026-12-31T00:00:00Z').text, /^WARNING, OLD/); assert.match(ask('leaks', { body: { value: [] } }, { body: { value: [] } }).text, /^NOT CHECKED YET[\s\S]*does not prove/)
  assert.match(ask('leaks', { status: 404 }, row).text, /could not be read/); assert.match(ask('leaks', good, { status: 500 }).text, /does NOT mean/)
  assert.ok(ask("x' or 1 eq 1", good, row).r.sent[1]!.params['parameters/uri'].includes("Kind eq 'leaks' and"))
  const topic = readFileSync('copilot/classic-menu.topic.yaml', 'utf8'); assert.ok(topic.includes(`flowId: ${ANSWER_ID}`)); assert.ok(answerFiles(SITE, '')['solution.xml']!.includes('BlastMapAnswers'))
})

test('dashboard: flow rows become people, holes and news, and trouble stays visible', () => {
  const feed = (p: any) => ({ body: /AWS/.test(p.feedUrl) ? [{ title: 'AWS opens an office', primaryLink: 'https://n.example/b', publishDate: null }, { title: 'Keys | leaked', primaryLink: 'https://n.example/a', publishDate: '2026-12-28 10:00:00Z' }, { title: 'x breach', primaryLink: 'javascript:alert(1)', publishDate: null }] : [] })
  const go = (over: any) => { const r = simulate(flowDefinition({ ...FULL, askToLock: false, resultsSite: SITE }), NOW, world({ HttpRequest: { body: { Id: 1 } }, ListFeedItems: feed, ...over })); return { r, d: buildDash(ops(r, 'HttpRequest').filter((x) => x['parameters/body']).map((x) => JSON.parse(x['parameters/body'])).map((x) => ({ kind: x.Kind, title: x.Title, detail: x.Detail, created: NOW })), Date.parse(NOW) + 36e5) } }
  const { r, d } = go({}); assert.deepEqual(r.errors, []); assert.ok(!r.failed); assert.ok(!d.old); assert.deepEqual(d.unchecked, [])
  assert.deepEqual(d.people.map((x) => x.email), ['ann.lee@contoso.com', 'boss@contoso.com']); assert.equal(d.dark.length > 0 && d.fakes.length > 0, true)
  const [az, aws, ai] = d.topics; assert.deepEqual(az!.vulns.map((v) => [v.id, v.type, v.score]), [['CVE-2026-1', 'kev', 9.8], ['CVE-2026-7', 'vuln', 5], ['CVE-2026-8', 'vuln', null]], 'N-central is not Entra, old entries are gone')
  assert.equal(az!.vulns[0]!.text, 'Bad / thing happens'); assert.equal(az!.vulns[0]!.fix, 'Update it'); assert.deepEqual(ai!.vulns.map((v) => v.id), ['CVE-2026-3'])
  assert.deepEqual(aws!.news.map((n) => [n.title, n.link]), [['Keys / leaked', 'https://n.example/a'], ['x breach', '']]); assert.equal(d.services.length, 2); assert.ok(d.gangs.length > 0)
  const bad = go({ cisagov: { status: 500 }, 'nvd.nist.gov': { body: '<html>busy</html>' }, ListFeedItems: { status: 429 }, 'ransomware.live': { status: 500 } })
  assert.ok(!bad.r.failed); assert.deepEqual(bad.r.errors, []); assert.ok(bad.d.unchecked.some((x) => /CISA/.test(x)) && bad.d.unchecked.some((x) => /NVD/.test(x)) && bad.d.unchecked.some((x) => /AWS news/.test(x))); assert.equal(bad.d.topics[0]!.updated, null)
  const none = buildDash([]); assert.ok(none.old && none.lastCheck === null)
  assert.equal(safeLink('http://a.b'), ''); assert.match(advice('S3 bucket open'), /public access/); assert.match(advice('LiteLLM code execution'), /AI tool/)
})
