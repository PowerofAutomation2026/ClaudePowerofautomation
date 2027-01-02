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
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error a plain script of the deploy, without types
import { fillInfo, fillSchema, missingOps, readInfo, run as freeSchema, wanted } from '../scripts/free-schema.mjs'
import { GUIDE } from '../src/OwnershipGuide'
import { AT_ONCE, EVERY, guesses, HOLES_GAP, isDue, known, liveRows, notePerson, parts, readAttacked, readNews, readWatch, refresh, savedExtras, seenPeople, SOURCES, sourceStates } from '../src/live-dash'
import type { Round } from '../src/live-dash'
import { advice, buildDash, safeLink } from '../src/results'
import { TOPICS, ANSWER_ID, answerDefinition, answerFiles, brandFeeds, checkSettings, cleanDomain, flowDefinition, solutionFiles, zip } from '../src/alertFlow'
import { FREE_MAX, NotChecked, planFree, readFreeBreaches, readFreeDns, readFreeDomain, statsText, waitText } from '../src/free'
import { demoBackend } from '../src/services/demo'
import { NEEDS } from '../src/BlastMap'
import { ALIASES, customName, matchSupplier, readBreachList, shockHtml, siteLabel, supplierShock } from '../src/supplier'
import type { ListedBreach } from '../src/supplier'
import { CARD_REPORT, CARD_STEPS, buildRehearsal, cardCritical, cardHtml, cleanPhone, rehearsalGaps, rehearsalHtml, rehearsalScore } from '../src/rehearsal'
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
const FULL: AlertSettings = { alertTo: ['Boss@x.com'], domains: ['contoso.com'], suppliers: ['payroll.example'], brands: ['Contoso'], extraFeeds: [], checkPeople: true, notifyEmployee: false, askToLock: true, checkLookalikes: true, checkDarkWeb: true, gangTracker: true, perMinute: 60, appUrl: 'https://apps.powerapps.com/play/e/x', domainApi: 'shared_new-5fpwned', searchApi: 'shared_new-5fbrand' }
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
    if (p.includes('haveibeenpwned.com/api/v3/breaches')) return { body: [breach('Shop', '2026-12-29T20:00:00Z', { Domain: 'payroll.example' }), breach('Old', '2026-12-01T00:00:00Z')] }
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

// ---------- v1.20: no key anywhere ----------
const FREE: AlertSettings = { keyless: true, alertTo: ['boss@x.com'], domains: ['contoso.com'], suppliers: ['payroll.example'], brands: ['Contoso'], extraFeeds: [], checkPeople: true, notifyEmployee: true, askToLock: true, checkLookalikes: true, checkDarkWeb: true, perMinute: 10, appUrl: '', domainApi: 'shared_new-5fpwned', searchApi: undefined }
const KEYED = /haveibeenpwnedip|hibp-api-key|shared_blastmapdomain|pwned-20domain|new-5fpwned|api\.search\.brave|ipapi\.is|X-Subscription-Token|api_key/i
test('free breach check: only a clear answer counts, everything else is "not checked"', () => {
  const ok = { checked: true, source: 'XposedOrNot', email: 'ann@x.com', found: 2, breaches: [{ name: 'Shop', date: '2026-01-02', exposed: ['Email addresses', 'Passwords'], password_risk: 'plaintext' }, { name: 'Forum', date: null, exposed: null }] }
  const hits = readFreeBreaches('Ann@x.com', ok)
  assert.deepEqual(hits.map((h) => [h.email, h.source, h.date]), [['ann@x.com', 'Shop', '2026-01-02'], ['ann@x.com', 'Forum', undefined]])
  assert.notEqual(judge(hits[1]!).level, 'low', 'unknown kind of data is never "no password"')
  assert.deepEqual(readFreeBreaches('bob@x.com', { checked: true, email: 'bob@x.com', found: 0, breaches: [] }), [])
  for (const bad of [null, undefined, '', 'ok', [], {}, { checked: 'true', email: 'ann@x.com', found: 0, breaches: [] }, { checked: true, email: 'other@x.com', found: 0, breaches: [] }, { checked: true, email: 'ann@x.com', found: 0 }, { checked: true, email: 'ann@x.com', found: 1, breaches: [] }, { checked: true, email: 'ann@x.com', found: 1, breaches: [{}] }, { checked: false, reason: 'no_answer', message: 'x' }, { error: { code: 502 } }])
    assert.throws(() => readFreeBreaches('ann@x.com', bad), NotChecked, JSON.stringify(bad))
  try { readFreeBreaches('ann@x.com', { checked: false, reason: 'rate_limit', retry_after_seconds: 1800, message: 'limit' }); assert.fail() } catch (e) { assert.ok(e instanceof NotChecked && e.rate && e.waitSeconds === 1800); assert.equal(waitText(1800), 'about 30 minutes') }
  assert.deepEqual(planFree(3), { now: 3, later: 0 }); assert.deepEqual(planFree(FREE_MAX + 40), { now: FREE_MAX, later: 40 }); assert.ok(FREE_MAX <= 25, 'one run stays under the hourly limit of the free service')
})
test('free domain numbers and name lookup: counts are never a breach list, unclear is never "free"', () => {
  const s = readFreeDomain('Contoso.com', { checked: true, domain: 'contoso.com', employees: 3, users: 5, third_parties: null, last_employee: '2026-11-30' })
  assert.deepEqual(s, { domain: 'contoso.com', staff: 3, customers: 5, others: undefined, lastStaff: '2026-11-30', lastCustomer: undefined }); assert.match(statsText(s), /3 staff computer/); assert.doesNotMatch(statsText(s), /@|breach/i)
  for (const bad of [null, {}, { checked: true, domain: 'contoso.com' }, { checked: true, domain: 'contoso.com', employees: '3' }, { checked: true, domain: 'contoso.com', employees: -1 }, { checked: true, domain: 'evil.com', employees: 0 }, { checked: false }]) assert.throws(() => readFreeDomain('contoso.com', bad), NotChecked)
  const dns = readFreeDns(['a.com', 'b.com', 'c.com', 'd.com'], { checked: true, results: [{ name: 'a.com', ns: { Status: 0, Answer: [{ type: 2, data: 'ns.' }] }, mx: { Status: 0, Answer: [{ type: 15, data: '10 mx.a.com.' }] } }, { name: 'b.com', ns: { Status: 3, Answer: [] }, mx: null }, { name: 'c.com', ns: null, mx: null }] })
  assert.deepEqual(dns.map((x) => [x.name, x.state, x.mail]), [['a.com', 'taken', true], ['b.com', 'free', false], ['c.com', 'unknown', false], ['d.com', 'unknown', false]])
  assert.ok(readFreeDns(['a.com'], { checked: false }).every((x) => x.state === 'unknown')); assert.ok(readFreeDns(['a.com'], 'oops').every((x) => x.state === 'unknown'))
})
test('no key by default: the app, the connector and the flow ask for none', () => {
  const can = demoBackend.blastFeatures!()
  assert.deepEqual([can.breach, can.domain, can.ip, can.search], [false, false, false, false], 'extras with a key of their own are off in a fresh setup'); assert.ok(can.freeBreach && can.freeStats && can.dns)
  const needs = Object.values(NEEDS).join('\n')
  assert.doesNotMatch(needs.replaceAll('needs no key and costs nothing', ''), /\bkey\b|Have I Been Pwned|-DomainSearch|-IpCheck|-AccountSearch|Brave|ipapi/i, 'no help text sends the person to a paid key'); assert.match(needs, /needs no key and costs nothing/)
  assert.deepEqual(Object.keys(NEEDS).filter((k) => ['breach', 'domain', 'ip', 'search'].includes(k)), [], 'extras are not offered as missing parts')
  for (const f of ['src/BrandGuard.tsx', 'src/TraceMap.tsx', 'src/FireDrill.tsx']) assert.doesNotMatch(readFileSync(f, 'utf8'), /-AccountSearch|-IpCheck|-DomainSearch|API key/, f)
  const sw = JSON.parse(readFileSync('connector/free-checks.swagger.json', 'utf8')), pr = JSON.parse(readFileSync('connector/free-checks.properties.json', 'utf8'))
  assert.deepEqual([sw.security, sw.securityDefinitions, pr.properties.connectionParameters], [[], {}, {}]); assert.deepEqual(Object.values<any>(sw.paths).flatMap((x) => Object.keys(x)), Array(7).fill('get'))
  const files = solutionFiles(FREE), flow = Object.entries(files).find(([k]) => k.startsWith('Workflows/'))![1], refs = Object.keys(JSON.parse(flow).properties.connectionReferences)
  assert.doesNotMatch(Object.values(files).join('\n'), KEYED, 'no keyed connector anywhere in the solution'); assert.deepEqual(refs.sort(), ['shared_office365', 'shared_rss', 'shared_teams'])
  assert.doesNotMatch(flow, /ransomware\.live|reddit\.com|xposedornot|Check_person|AllBreachesAccount|SearchUserV2|StartAndWaitForAnApproval/, 'sources whose terms do not fit, and the per-person check, are left out')
  assert.ok(brandFeeds('Contoso').every((u) => u.startsWith('https://news.google.com/')))
  assert.match(readFileSync('scripts/build-alert-flow.mjs', 'utf8'), /keyless: !keyed/)
  const ps = readFileSync('scripts/Deploy-OwnershipCommandCenter.ps1', 'utf8'), rows = ps.split(/\r?\n/)
  assert.ok(ps.includes('\r\n') && !/[^\x00-\x7f]/.test(ps), 'the script stays CRLF and plain ASCII for Windows PowerShell 5.1')
  const keyedRows = rows.filter((l) => /^\s*@\{ Label = /.test(l) && /haveibeenpwned|pwned\*domain|brand\*web|ip\*address/.test(l)); assert.equal(keyedRows.length, 4); assert.ok(keyedRows.every((l) => /Keyed = \$true/.test(l) && /Optional = \(-not \$/.test(l)), 'a connection with a key is never waited for unless its switch is used')
  assert.match(ps, /\$wanted = @\(@\('occ_office365','shared_office365'\), @\('occ_teams','shared_teams'\)\)\r?\n\s*if \(\$keyed\) \{\r?\n\s*\$wanted \+= ,@\('occ_haveibeenpwned'/, 'the flow gets the keyed connection only with -WithKeys')
  assert.match(ps, /if \(-not \$NoFreeCheck\) \{ \$extra \+= @\{ Name = 'Blast Map Free Checks'/); assert.match(ps, /AcpDlpPolicyEvaluation/); assert.match(ps, /Apply changes/)
  // "pa" refuses -e when power.config.json is in its folder, so it is started in an empty folder and the answer is read as JSON.
  assert.match(ps, /Start-Process @shell -PassThru -WorkingDirectory \$Folder/); assert.match(ps, /Invoke-PaOnce "\$Arguments\$tail" \$Seconds \(Get-PaFolder\)/); assert.match(ps, /\$tail = "\$\(if \(\$InEnvironment\) \{ " -e \$EnvironmentId" \}\)/)
  assert.doesNotMatch(ps, /RedirectStandardOutput/); assert.match(ps, /\$script:paMade \+= \[pscustomobject\]@\{ Id = "\$\(\$r\.Json\.connectionId\)"/)
  for (const f of ['START-HERE.md', 'SECURITY.md']) assert.doesNotMatch(readFileSync(f, 'utf8').split('## Optional extras')[0]!, /you (also )?need your own|API key is required/i, f)
  assert.match(readFileSync('LICENSE', 'utf8'), /^MIT License\n\nCopyright \(c\) 2027 PowerofAutomation2026/); assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).license, 'MIT')
  assert.doesNotMatch(['README.md', 'START-HERE.md', 'SECURITY.md', 'THIRD-PARTY.md'].map((f) => readFileSync(f, 'utf8')).join(), /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'no real environment or tenant id in the docs')
})
test('flow run without a key: works, says that staff were not checked, and a broken breach list is never clean', () => {
  const site = 'https://contoso.sharepoint.com/sites/Sec', saved = (r: ReturnType<typeof simulate>) => ops(r, 'HttpRequest').filter((x) => x['parameters/body']).map((x) => JSON.parse(x['parameters/body'])).filter((x) => x.Kind)
  const r = simulate(flowDefinition({ ...FREE, resultsSite: site }), NOW, world({ HttpRequest: { body: { Id: 1 } } }))
  assert.deepEqual(r.errors, []); assert.ok(!r.failed); assert.deepEqual(r.vars.People, [])
  assert.equal(r.sent.filter((x) => ['AllBreaches', 'AllBreachesAccount', 'SearchUserV2', 'ListMyDomains', 'SearchWeb', 'UpdateUser'].includes(x.op) || String(x.params).includes('ransomware.live')).length, 0)
  assert.ok(r.sent.some((x) => x.op === 'GET' && x.params === 'https://haveibeenpwned.com/api/v3/breaches'))
  const mail = ops(r, 'SendEmailV2')[0]; assert.match(mail['emailMessage/Subject'], /staff emails not checked/); assert.doesNotMatch(mail['emailMessage/Subject'], /\d+ people/)
  assert.match(mail['emailMessage/Body'], /Staff email addresses were NOT checked/); assert.match(mail['emailMessage/Body'], /payroll\.example/); assert.match(mail['emailMessage/Body'], /Have I Been Pwned \(haveibeenpwned\.com, CC BY 4\.0\)/)
  const rows = saved(r), d = buildDash(rows.map((x) => ({ kind: x.Kind, title: x.Title, detail: x.Detail, created: NOW })), Date.parse(NOW) + 36e5)
  assert.ok(!rows.some((x) => x.Kind === 'leaksites')); assert.ok(d.unchecked.some((x) => /Staff email addresses were NOT checked/.test(x)), 'the dashboard shows it too'); assert.notEqual(rows.at(-1).Title, 'All checks finished')
  assert.ok(d.sites.length > 0 && d.dark.length > 0 && d.fakes.length > 0 && d.services.length > 0 && d.gangs.length === 0 && d.topics[0]!.vulns.length > 0, 'the dashboard still has its parts')
  for (const bad of [{ status: 401 }, { body: '<html>blocked</html>' }, { body: { message: 'moved' } }]) {
    const x = simulate(flowDefinition(FREE), NOW, world({ 'haveibeenpwned.com': bad }))
    assert.ok(x.vars.Problems.some((p: any) => /public list of breaches .* NOT checked/.test(p.Problem)), JSON.stringify(bad)); assert.match(ops(x, 'SendEmailV2')[0]['emailMessage/Body'], /NOT checked/)
  }
  const calm = simulate(flowDefinition(FREE), NOW, world({ 'haveibeenpwned.com': { body: [breach('Old', '2026-12-01T00:00:00Z')] }, 'dns.google': { body: { Status: 3 } }, hudsonrock: { body: { employees: 0, last_employee_compromised: null } } }))
  assert.deepEqual(calm.errors, []); assert.equal(ops(calm, 'SendEmailV2').length, 0, 'no mail four times a day only to repeat what is not checked')
})

// ---------- v1.20: supplier shock, breach rehearsal, emergency card ----------
const listed = (name: string, domain: string | undefined, o: Partial<ListedBreach> = {}): ListedBreach => ({ name, title: name, domain, breachDate: '2026-11-01', added: '2026-12-01', data: ['Passwords'], ...o })
const conn = (connector: string, name = connector) => ({ id: connector, envId: 'e1', envName: 'Prod', connector, name, broken: false })
test('supplier shock: only strict matches, and a name inside another name is never one', () => {
  const yes: [string, string][] = [['dropbox', 'dropbox.com'], ['shared_dropbox', 'www.dropbox.com'], ['box', 'box.com'], ['twitter', 'x.com'], ['jira', 'atlassian.com'], ['samplecrm', 'samplecrm.example'], ['samplecrm', 'samplecrm.co.uk']]
  for (const [c, d] of yes) assert.ok(matchSupplier(c, listed('X', d)), `${c} ~ ${d}`)
  const no: [string, string | undefined][] = [['box', 'dropbox.com'], ['dropbox', 'box.com'], ['teams', 'teams.com'], ['teams', 'teams.example'], ['planner', 'planner.com'], ['office365', 'office365.com'], ['sharepointonline', 'sharepointonline.com'], ['forms', 'forms.com'], ['sql', 'sql.com'],
    ['dropbox', 'dropbox.evil.example'], ['dropbox', 'mydropbox.com'], ['dropbox', 'dropbox-login.com'], ['dropbox', 'dropboxx.com'], ['slack', 'slack.fan.example'], ['slack', 'slackers.com'], ['zoom', 'zoom.com'], ['mail', 'mail.com'], ['dropbox', undefined], ['new-5fdropbox-5f1a2b3c', 'dropbox.com'], ['samplecrm', 'mysamplecrm.example'], ['x', 'x.com']]
  for (const [c, d] of no) assert.equal(matchSupplier(c, listed('X', d)), null, `${c} !~ ${d}`)
  assert.deepEqual([siteLabel('shop.dropbox.co.uk'), siteLabel('a.b.example.com'), siteLabel('localhost')], ['dropbox', 'example', '']); assert.equal(customName('new-5fpayroll-20api-5f1a2b3c'), 'payroll api')
  assert.ok(Object.entries(ALIASES).every(([k, v]) => /^[a-z0-9]+$/.test(k) && v.length > 0 && v.every((d) => /^[a-z0-9-]+\.[a-z]+$/.test(d))))
  const r = supplierShock([listed('Dropbox', 'dropbox.com', { added: '2026-11-20' }), listed('Sample CRM', 'samplecrm.example', { added: '2026-12-20' }), listed('Teams forum', 'teams.example')], [
    { email: 'ann@x.com', name: 'Ann', connections: [conn('dropbox', 'Ann files'), conn('dropbox', 'Ann files 2'), conn('teams'), conn('new-5fpayroll-20api-5f1a2b3c')], flows: ['Invoices'], partial: false },
    { email: 'bob@x.com', name: 'Bob', connections: [conn('samplecrm'), conn('sharepointonline')], flows: [], partial: true }, { email: 'eve@x.com', name: 'eve@x.com', connections: null, flows: [], partial: true }])
  assert.deepEqual(r.shocks.map((x) => [x.breach.name, x.connector, x.users.map((u) => `${u.name}:${u.connections.length}:${u.flows.length}`).join()]), [['Sample CRM', 'samplecrm', 'Bob:1:0'], ['Dropbox', 'dropbox', 'Ann:2:1']], 'newest first')
  assert.deepEqual([r.custom, r.unread, r.partial], [['payroll api'], ['eve@x.com'], ['bob@x.com']], 'what could not be read or matched is named')
  const evil = supplierShock([listed('Evil', 'dropbox.com', { title: '<img src=x onerror=alert(1)>', data: ['<b>x</b>'] })], [{ email: 'a@x.com', name: '<script>alert(2)</script>', connections: [conn('dropbox', '"><svg onload=1>')], flows: ['<i>f</i>'], partial: false }])
  const html = shockHtml(evil, true, NOW); assert.doesNotMatch(html, /<script|<img|<svg|<i>|<b>x/); assert.match(html, /DEMO DATA/); assert.match(html, /Possible match, not proof/); assert.match(html, /CC BY 4\.0/); assert.match(html, /cannot see|is not known to this tool/)
  assert.match(shockHtml(supplierShock([listed('A', 'a.example')], []), false, NOW), /does not prove that no supplier was breached/)
})
test('supplier shock: the list is read strictly, and the demo shows one match only', async () => {
  const ok = { checked: true, total: 900, breaches: [{ name: 'Shop', title: 'Shop', domain: 'Shop.Example', breach_date: '2026-11-01', added: '2026-12-01', data: ['Passwords', 5], malware_log: false }, { name: 'NoSite', domain: null, added: '2026-12-02' }] }
  assert.deepEqual(readBreachList(ok).map((b) => [b.name, b.domain, b.breachDate, b.data.length]), [['Shop', 'shop.example', '2026-11-01', 1], ['NoSite', undefined, undefined, 0]])
  for (const bad of [null, '', [], {}, { checked: true, breaches: [] }, { checked: true, total: 0, breaches: [] }, { checked: true, total: 5, breaches: [{ name: 'x' }] }, { checked: true, total: 5, breaches: [{ added: '2026-12-01' }] }, { checked: true, total: 5 }, { checked: false, reason: 'no_answer' }, '<html>']) assert.throws(() => readBreachList(bad), NotChecked, JSON.stringify(bad))
  const envs = await demoBackend.listEnvironments(), alex = await demoBackend.resolveUser('alex.morgan@contoso.com')
  const c = await demoBackend.listConnections!(alex, envs, () => {}), r = supplierShock(await demoBackend.recentBreaches!(), [{ email: alex.email, name: alex.name, connections: c.connections, flows: ['f'], partial: false }])
  assert.deepEqual(r.shocks.map((x) => x.breach.name), ['SampleCRM'], '"Teams fan forum" and "My Sample CRM blog" are other companies'); assert.deepEqual(r.custom, ['payroll api'])
})
test('breach rehearsal: five steps with the real items, a fixed right answer, and a page marked REHEARSAL', () => {
  const who = { id: '1', name: 'Ann <b>Lee</b>', email: 'ann@x.com' }, A: any = { key: 'flow:e1:7', id: '7', kind: 'flow', name: 'Other', envId: 'e1', envName: 'Prod', ownerId: '1', ownerName: 'Ann', ownerEmail: 'ann@x.com', state: 'Started' }, flowA = { ...A, key: 'flow:e1:9', name: '<img src=x onerror=1> Invoices' }
  const r = buildRehearsal(who, [flowA, { ...A, key: 'flow:e1:8', state: 'Stopped' }, { ...A, key: 'agent:e1:1', kind: 'agent', name: 'Helper' }], [conn('sql'), conn('teams')], false)
  assert.deepEqual(r.steps.map((s) => s.title), ['First alert', 'Unknown sign-in', 'A changed flow', 'A supplier calls', 'Back to work']); assert.deepEqual(r.steps.map((s) => s.right), [1, 0, 2, 1, 1])
  assert.ok(r.steps.every((s) => s.options.length === 3 && s.why.length > 40)); assert.match(r.steps[0]!.options[1]!, /1 running flow and 1 AI agent/); assert.match(r.steps[2]!.story, /Invoices/); assert.match(r.steps[4]!.options[1]!, /\(2\)/)
  const all = r.steps.map((s) => s.right); assert.equal(rehearsalScore(r, all), 5); assert.equal(rehearsalScore(r, [1, 2, 2]), 2); assert.equal(rehearsalScore(r, []), 0)
  assert.deepEqual(rehearsalGaps(r, all).length, 1, 'a running flow on one login stays a gap even with a full score'); assert.equal(rehearsalGaps(r, []).length, 6)
  const html = rehearsalHtml(r, [1, 2], false, NOW); assert.ok((html.match(/REHEARSAL/g) ?? []).length >= 3); assert.match(html, /Score: 1 of 5/); assert.match(html, /No decision/); assert.doesNotMatch(html, /<img|<b>Lee/); assert.doesNotMatch(html, /demo data/i)
  const bare = buildRehearsal({ id: '2', name: 'Bob', email: 'bob@x.com' }, [], null, true); assert.match(bare.steps[2]!.story, /a flow of this person/); assert.ok(rehearsalGaps(bare, bare.steps.map((s) => s.right)).some((g) => /could not be read/.test(g))); assert.match(rehearsalHtml(bare, [], true, NOW), /demo data/)
})
test('emergency card: phone fields take no secrets, every name is escaped, no phone number is invented', () => {
  assert.equal(cleanPhone('+47 (22) 12-34.56 x9'), '+47 (22) 12-34.56 x9'); assert.equal(cleanPhone('Pa$$w0rd!secret'), '0'); assert.equal(cleanPhone('1'.repeat(50)).length, 30)
  const rows = [{ email: 'a@x.com', name: 'Ann', flows: ['F1', 'F2', 'F3', 'F4'], agents: 0, apps: 0, conns: 1, partial: false }, { email: 'e@x.com', name: 'Eve', flows: [], agents: 0, apps: 0, conns: null, partial: true, error: 'x' }, { email: 'b@x.com', name: 'Bob', flows: [], agents: 1, apps: 0, conns: 0, partial: false }]
  assert.deepEqual(cardCritical(rows, { 'a@x.com': 'Cy' }), [{ name: 'Ann', flows: ['F1', 'F2', 'F3'], backup: 'Cy' }])
  const html = cardHtml({ company: '<script>x</script>', contacts: [{ role: 'Who decides', name: '"><img src=x>', phone: '+1 555 0100' }, { role: 'Bank', name: '', phone: '' }], office: '<b>o</b>', critical: [{ name: '<i>Ann</i>', flows: ['<u>f</u>'], backup: '' }], demo: true, now: NOW })
  assert.doesNotMatch(html, /<script|<img|<b>o|<i>|<u>/); assert.match(html, /DEMO DATA/); assert.match(html, /Never write a password/); assert.equal((html.match(/<li>/g) ?? []).length, CARD_STEPS.length + CARD_REPORT.length + 1)
  assert.equal(CARD_STEPS.length, 6); assert.ok(CARD_REPORT.every((r) => /^https:\/\/www\.[a-z0-9.]+\.(gov|gov\.uk|gov\.au|gc\.ca|europa\.eu)(\/[a-z-\/]*)?$/.test(r.url)), 'official sites only')
  assert.doesNotMatch(JSON.stringify([CARD_STEPS, CARD_REPORT]), /\d{3}[ -]\d{3,}|\+\d/, 'no phone number is printed that the person did not type')
  assert.match(cardHtml({ company: '', contacts: [], office: '', critical: [], demo: false, now: NOW }), /Run the fire drill/)
  const ui = readFileSync('src/Prepare.tsx', 'utf8') + readFileSync('README.md', 'utf8').split('## v1.20.0')[1]; assert.doesNotMatch(ui, /\b(first|only) (tool|app|product|of its kind)|never (been )?built|world.?s first|no other (tool|app|product)\b/i)
})

// ---------- v1.21: live dashboard without a flow ----------
test('live dashboard: asks by itself, keeps the last good answer, and never turns trouble into a zero', async () => {
  const w = { domains: ['contoso.com'], suppliers: ['payroll.example'], brands: ['Contoso'], ours: ['contoso.net'] }, waits: number[] = []; let at = Date.parse('2027-01-02T12:00:00Z')
  const opt = { now: () => at, wait: async (ms: number) => { waits.push(ms) } }
  let c = await refresh(demoBackend, w, {}, opt)
  assert.deepEqual(Object.keys(c).sort(), parts(w).map((p) => p.key).sort()); assert.ok(Object.values(c).every((e) => e.at && !e.error)); assert.deepEqual(waits, Array(5).fill(HOLES_GAP), 'NVD is asked slowly')
  const d = buildDash(liveRows(c, w), at)
  assert.ok(!d.old); assert.deepEqual(d.unchecked, []); assert.match(d.sites[0]!.text, /^Supplier payroll\.example: Sample Payroll/); assert.match(d.dark[0]!.text, /2 staff computer/)
  assert.deepEqual(d.fakes.map((x) => x.text.split(':')[0]), ['Website (do not open) cont0so[.]com', 'Website (do not open) contoso-login[.]com'], 'our own site is not listed, sites with mail come first')
  assert.deepEqual([d.mentions.length, d.mentions[0]!.link], [1, 'https://example.com/brand']); assert.doesNotMatch(d.mentions[0]!.text, /https/); assert.deepEqual(d.topics.map((t) => [t.vulns.length, t.news.length]), [[1, 1], [1, 1], [1, 1]]); assert.equal(d.services[0]!.name, 'Sample CRM')
  const k = known(c, w, false); assert.deepEqual(k, { people: false, sites: true, dark: true, fakes: true, mentions: true, holes: true })
  // Nothing is asked twice too early; five minutes later only the news is.
  const asked: string[] = []; await refresh(demoBackend, w, c, { ...opt, onPart: (x) => asked.push(x) }); assert.deepEqual(asked, [])
  at += 5 * 6e4; c = await refresh(demoBackend, w, c, { ...opt, onPart: (x) => asked.push(x) }); assert.deepEqual(asked, ['news:azure', 'news:aws', 'news:ai', 'brand:Contoso'])
  // Everything breaks: old findings stay, and every part says so.
  const down = async () => { throw new Error('down') }, dead = { ...demoBackend, securityNews: down, attackedHoles: down, recentBreaches: down, freeDomainStats: down, lookupSites: down, newHoles: down } as any
  at += 7 * 36e5; const bad = await refresh(dead, w, c, opt), b = buildDash(liveRows(bad, w), at); assert.equal(b.unchecked.length, parts(w).length); assert.match(b.unchecked[0]!, /last good answer/); assert.equal(b.dark.length, d.dark.length)
  const first = await refresh(dead, w, {}, opt); assert.deepEqual(known(first, w, false), { people: false, sites: false, dark: false, fakes: false, mentions: false, holes: false }); assert.equal(buildDash(liveRows(first, w), at).lastCheck, null)
  const p = parts(w)[0]!, e = { at, tried: at, error: 'x' }; assert.deepEqual([isDue(p, e, at + 6e4), isDue(p, e, at + 6e4, true), isDue(p, e, at + 3e5)], [false, true, true])
  let n = 0; await refresh(demoBackend, w, {}, { ...opt, stop: () => ++n > 1 }); assert.ok(n <= 4, 'stops when the page closes')
})
test('live dashboard: unclear answers, input, saved results and people', () => {
  for (const x of [null, [], {}, { checked: false, message: 'busy' }, { checked: true }, { checked: true, items: [1] }]) { assert.throws(() => readAttacked(x)); assert.throws(() => readNews(x)) }
  assert.deepEqual(readAttacked({ checked: true, items: [{ id: 'x' }] }), [])
  assert.deepEqual(readWatch({ domains: 'https://www.Contoso.com/x, contoso.com', suppliers: '', brands: 'Contoso' }, []).errors, []); assert.equal(readWatch({ domains: 'contoso', suppliers: '', brands: '"x" OR y' }, []).errors.length, 2)
  assert.ok(guesses('contoso.onmicrosoft.com', { domains: [], suppliers: [], brands: [], ours: [] }).every((x) => /^contoso\.[a-z]+$/.test(x)), 'no guesses inside a domain of Microsoft')
  const s = savedExtras([{ kind: 'leaks', title: '', created: '', detail: '- a@b.com: X\n- YOUR SITE b.com: Y' }, { kind: 'fakes', title: '', created: '', detail: '- Website (do not open) a[.]com: registered\n- Website (do not open) b[.]com: DANGER: x\n- Instagram: https://i\n- Mention of X: y' }, { kind: 'azure', title: '', created: '', detail: '' }])
  assert.deepEqual(s.map((x) => x.detail), ['- a@b.com: X', '- Website (do not open) b[.]com: DANGER: x\n- Instagram: https://i'])
  notePerson(false, 'Ann@b.com', [{ email: 'ann@b.com', source: 'Shop | x', date: '2026-01-02', exposed: [] }], () => 'Why.'); notePerson(false, 'bob@b.com', [], () => '')
  assert.equal(seenPeople(false).checked, 2); assert.equal(seenPeople(true).checked, 0); assert.deepEqual(buildDash(seenPeople(false).rows).people.map((x) => [x.email, x.text]), [['ann@b.com', 'Shop / x (2026-01-02). Why.']])
  const cs = readFileSync('connector/free-checks.csx', 'utf8').replaceAll('\\"', '"'); for (const t of TOPICS) { assert.ok(cs.includes(t.news), t.kind); for (const x of t.nvd) assert.ok(cs.includes(`"${x}"`), x) }
  const app = readFileSync('src/App.tsx', 'utf8'); for (const x of ['Transfer selected', 'Undo last batch', 'Schedules', 'Solutions', 'History', 'Scan report', 'Report']) { assert.ok(app.includes(x), x); assert.ok(GUIDE.some(([, r]) => r.some(([a]) => a === x)), x) }
})

// ---------- v1.21.1: refresh at a click, parts of an older connector, and the copy of the connector in the app ----------
test('refresh now: a click asks every source, slow ones too, but not twice within a moment', async () => {
  const w = { domains: ['contoso.com'], suppliers: [], brands: ['Contoso'], ours: [] }, waits: number[] = []; let at = Date.parse('2027-01-02T12:00:00Z')
  const opt = { now: () => at, wait: async (ms: number) => { waits.push(ms) } }, all = parts(w).map((p) => p.key)
  let c = await refresh(demoBackend, w, {}, opt), asked: string[] = [], r: Round | undefined
  const click = async (mode: 'click' | 'open' | 'auto') => { asked = []; waits.length = 0; c = await refresh(demoBackend, w, c, { ...opt, mode, onPart: (k) => asked.push(k), onDone: (x) => { r = x } }) }
  at += 30e3; await click('click'); assert.deepEqual(asked, [], 'half a minute later nothing is asked again'); assert.deepEqual(r, { asked: 0, answered: 0, failed: 0, fresh: all.length })
  at += 31e3; await click('click'); assert.deepEqual(asked, ['news:azure', 'news:aws', 'news:ai', 'brand:Contoso', 'attacked', 'list'], 'after a minute: the fast sources')
  at += 5 * 6e4; await click('click'); assert.deepEqual(asked.sort(), [...all].sort(), 'after five minutes a click asks everything: NVD, malware logs and lookalikes too')
  assert.deepEqual(waits, Array(5).fill(HOLES_GAP), 'the NVD limit holds on a click'); assert.deepEqual(r, { asked: all.length, answered: all.length, failed: 0, fresh: 0 })
  // Opening the page asks the fast sources at once and leaves the slow ones at their pace. By itself nothing is asked this early.
  at += 61e3; await click('auto'); assert.deepEqual(asked, []); await click('open'); assert.deepEqual(asked, ['news:azure', 'news:aws', 'news:ai', 'brand:Contoso', 'attacked', 'list'])
  assert.ok(SOURCES.every((s) => AT_ONCE[s] >= 6e4 && AT_ONCE[s] <= EVERY[s]), 'never more often than once a minute'); assert.ok(AT_ONCE.holes >= 2 * 6e4 && HOLES_GAP >= 6000)
  // The NVD pause also holds when a new round starts right after another one asked the NVD.
  const part = { at: at - 3000, tried: at - 3000, data: [] }, w2: number[] = []; await refresh(demoBackend, { domains: [], suppliers: [], brands: [], ours: [] }, { 'holes:Azure': part }, { now: () => at, wait: async (ms) => { w2.push(ms) }, on: { news: false, attacked: false, list: false } }); assert.deepEqual(w2, [HOLES_GAP - 3000, ...Array(4).fill(HOLES_GAP)])
  // Progress names each question with its number.
  const seen: string[] = []; at += 10 * 6e4; await refresh(demoBackend, w, c, { ...opt, mode: 'click', onStart: (n, i, m) => seen.push(`${i}/${m} ${n}`) }); assert.equal(seen[0], `1/${all.length} Azure and Microsoft news`); assert.equal(seen.length, all.length)
  // A failed click keeps the old answer and counts it as "no clear answer", never as zero.
  const dead = { ...demoBackend, attackedHoles: async () => { throw new Error('down') } } as any; at += 2 * 6e4
  c = await refresh(dead, w, c, { ...opt, mode: 'click', onDone: (x) => { r = x } }); assert.equal(r!.failed, 1); assert.ok(c.attacked!.error && c.attacked!.data && c.attacked!.at! < at)
  const st = sourceStates(w, c); assert.deepEqual(st.map((x) => x.src), SOURCES); assert.equal(st.find((x) => x.src === 'attacked')!.errors.length, 1); assert.ok(st.find((x) => x.src === 'news')!.oldest === at)
})
test('an older copy of the connector: the parts it has still work, the others are named and never asked', async () => {
  const w = { domains: ['contoso.com'], suppliers: ['payroll.example'], brands: ['Contoso'], ours: [] }, at = Date.parse('2027-01-02T12:00:00Z')
  // What v1.20.3 had: breach list, malware logs and name lookup. The three functions of v1.21.0 are missing.
  const on = { news: false, attacked: false, holes: false, list: true, malware: true, fakes: true }
  const { securityNews, attackedHoles, newHoles, ...old } = demoBackend; void securityNews; void attackedHoles; void newHoles
  assert.deepEqual(parts(w, on).map((p) => p.key), ['list', 'malware:contoso.com', 'fakes:contoso.com'])
  const c = await refresh(old as any, w, {}, { on, now: () => at, wait: async () => undefined }); assert.deepEqual(Object.keys(c).sort(), ['fakes:contoso.com', 'list', 'malware:contoso.com']); assert.ok(Object.values(c).every((e) => !e.error))
  const d = buildDash(liveRows(c, w, on), at); assert.deepEqual(d.unchecked, [], 'a part that is not connected is no failed check'); assert.ok(d.sites.length && d.dark.length)
  assert.deepEqual(known(c, w, false), { people: false, sites: true, dark: true, fakes: true, mentions: false, holes: false }, 'not connected shows a question mark, never a zero')
  assert.deepEqual(sourceStates(w, c, on).filter((x) => !x.on).map((x) => x.src), ['news', 'attacked', 'holes'])
  const ui = readFileSync('src/Dashboard.tsx', 'utf8'); assert.match(ui, /Some parts are not connected: \{names\(off\)\}/); assert.match(ui, /Refresh now/); assert.doesNotMatch(ui, /Check now/); assert.match(ui, /is not started by this button/)
  assert.match(readFileSync('src/services/live.ts', 'utf8'), /liveSources: \(\) => \(\{ news: !!OPS\.news\(\)/)
})
test('deploy: the copy of the connector in the app is compared with our file and completed in the form the generator writes', () => {
  const sw = JSON.parse(readFileSync('connector/free-checks.swagger.json', 'utf8')), want = wanted(sw), ops = Object.keys(want)
  assert.deepEqual(ops, ['CheckEmailBreaches', 'GetDomainInfostealers', 'LookupDns', 'ListRecentBreaches', 'ListAttackedHoles', 'ListNewHoles', 'ListSecurityNews'])
  // The form that pac 2.17.1 writes for the copy of v1.20.3 (four functions), taken from a run of its real generator.
  const api = (path: string, name?: string) => ({ path, method: 'GET', parameters: name ? [{ name, in: 'query', required: true, type: 'string' }] : [], responseInfo: { 200: { type: 'object' } } })
  const key = 'new_5fblast_20map_20free_20checks_5fe5', stale = { [key]: { tableId: '', version: '', primaryKey: '', dataSourceType: 'Connector', apis: { CheckEmailBreaches: api('/blastmap/email', 'email'), GetDomainInfostealers: api('/blastmap/domain', 'domain'), LookupDns: api('/blastmap/dns', 'names'), ListRecentBreaches: api('/blastmap/breaches') } }, office365users: { tableId: '', version: '', primaryKey: '', dataSourceType: 'Connector', apis: { MyProfile: api('/users/me') } } }
  const text = `/*!\n * auto-generated\n */\n\nexport const dataSourcesInfo = ${JSON.stringify(stale, null, 2)};\n`
  assert.deepEqual(missingOps(readInfo(text).info, want), ['ListAttackedHoles', 'ListNewHoles', 'ListSecurityNews'])
  const f = fillInfo(text, want), info = readInfo(f.text).info; assert.deepEqual(f.filled, ['ListAttackedHoles', 'ListNewHoles', 'ListSecurityNews']); assert.ok(f.text.startsWith('/*!\n * auto-generated') && f.text.endsWith('};\n'))
  assert.deepEqual(info[key].apis.ListAttackedHoles, api('/blastmap/attacked')); assert.deepEqual(info[key].apis.ListNewHoles, api('/blastmap/holes', 'word'))
  assert.deepEqual(info[key].apis.ListSecurityNews, { path: '/blastmap/news', method: 'GET', parameters: [{ name: 'topic', in: 'query', required: true, type: 'string' }, { name: 'brand', in: 'query', required: false, type: 'string' }], responseInfo: { 200: { type: 'object' } } })
  assert.deepEqual(info.office365users, stale.office365users, 'other connectors are not touched'); assert.deepEqual(info[key].apis.CheckEmailBreaches, stale[key].apis.CheckEmailBreaches)
  assert.deepEqual(missingOps(info, want), []); assert.equal(missingOps({ office365users: stale.office365users }, want), null, 'no entry of ours is not the same as complete'); assert.equal(readInfo('export const x = 1'), null); assert.equal(fillInfo('export const dataSourcesInfo = {oops', want), null)
  // On disk: check, fill, and the saved copy of the connector gets the paths too, so a later regeneration keeps them.
  const dir = mkdtempSync(join(tmpdir(), 'occ-')), sch = join(dir, '.power', 'schemas'); mkdirSync(join(sch, 'appschemas'), { recursive: true }); mkdirSync(join(sch, 'blast'), { recursive: true }); mkdirSync(join(dir, 'connector'))
  writeFileSync(join(dir, 'connector', 'free-checks.swagger.json'), JSON.stringify(sw)); assert.equal(freeSchema('check', dir).state, 'nofile')
  const oldSw = { ...sw, paths: Object.fromEntries(Object.entries(sw.paths).slice(0, 4)) }, copy = join(sch, 'blast', 'blast.Schema.json'), other = join(sch, 'blast', 'other.Schema.json')
  writeFileSync(copy, JSON.stringify({ name: 'shared_new-5fblast-20map-20free-20checks-5fe5', type: 'Microsoft.PowerApps/apis', properties: { displayName: 'Blast Map Free Checks', swagger: oldSw } })); writeFileSync(other, JSON.stringify({ name: 'shared_office365users', properties: { displayName: 'Office 365 Users', swagger: { paths: {} } } }))
  writeFileSync(join(sch, 'appschemas', 'dataSourcesInfo.ts'), text)
  assert.deepEqual(freeSchema('check', dir), { state: 'missing', missing: ['ListAttackedHoles', 'ListNewHoles', 'ListSecurityNews'], filled: [] }); assert.equal(readFileSync(join(sch, 'appschemas', 'dataSourcesInfo.ts'), 'utf8'), text, 'a check changes nothing')
  assert.deepEqual(freeSchema('fill', dir).filled, ['ListAttackedHoles', 'ListNewHoles', 'ListSecurityNews']); assert.equal(freeSchema('check', dir).state, 'ok'); assert.deepEqual(freeSchema('fill', dir).filled, [])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(copy, 'utf8')).properties.swagger.paths), Object.keys(sw.paths)); assert.deepEqual(JSON.parse(readFileSync(other, 'utf8')).properties.swagger.paths, {}); assert.equal(fillSchema({ name: 'x', properties: { swagger: {} } }, want), false)
  // The script uses it after the data source was added, waits a bounded time, and never asks a question.
  const ps = readFileSync('scripts/Deploy-OwnershipCommandCenter.ps1', 'utf8'), fn = ps.slice(ps.indexOf('function Confirm-FreeSchema'), ps.indexOf("if ($NoFreeCheck) {"))
  assert.match(ps, /if \(\$n\.Soft\) \{ Confirm-FreeSchema \$c \}/); assert.doesNotMatch(fn, /Read-Host/); assert.match(fn, /delete-data-source/); assert.match(fn, /Test-FreeSchema 'fill'/)
  const waits = /\$waits = @\(([\d, ]+)\)/.exec(fn)![1]!.split(',').map(Number); assert.ok(waits.length >= 3 && waits.reduce((a, b) => a + b, 0) <= 180, 'at most about 2 to 3 minutes of waiting')
  assert.ok(!/[^\x00-\x7f]/.test(ps), 'ASCII only'); assert.ok(!/[^\r]\n/.test(ps), 'CRLF line ends')
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).version, '1.21.1'); assert.match(readFileSync('README.md', 'utf8'), /## v1\.21\.1[\s\S]*## v1\.21\.0/)
})
