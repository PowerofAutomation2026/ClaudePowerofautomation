import { lookalikes, readDns } from '../src/brand'
import { byAddress, domainHits } from '../src/domain'
import assert from 'node:assert/strict'
import { afterLock, closingHtml, findCauses, fixList, openPoints } from '../src/cause'
import { briefHtml, drillRow, drillTrend, rankDrill, rememberDrill, thiefChanges } from '../src/insight'
import { test } from 'node:test'
import { agentLabel, atRisk, changedSince, isClassic, judge, startsQuarantined, lockGate, parseLeaks, leaksToText } from '../src/blast'
import { checkSettings, cleanDomain, flowDefinition, solutionFiles, zip } from '../src/alertFlow'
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
  const def = flowDefinition({ ...S, askToLock, checkLookalikes: true }), names = new Set<string>(), exprs: string[] = []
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
    for (const m of e.matchAll(/variables\('([^']+)'\)/g)) assert.ok(['People', 'Mentions', 'Problems', 'FeedProblems', 'FakeSites', 'SiteDate', 'SiteText'].includes(m[1]!))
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
