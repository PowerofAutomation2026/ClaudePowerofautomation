/** Live dashboard: the app itself asks the public sources through the free-checks connector, without a flow or a list. Pure logic, free of React. */
import { cleanDomain, TOPICS } from './alertFlow'
import { lookalikes } from './brand'
import type { Site } from './brand'
import { NotChecked } from './free'
import type { DomainStats } from './free'
import type { ResultRow, TopicKind } from './results'
import type { ListedBreach } from './supplier'
import type { Backend, LeakHit } from './types'
import { errText } from './util'

export interface AttackedHole { id: string; date: string; vendor: string; product: string; name: string; text: string; fix: string }
export interface NewHole { id: string; date?: string; score: number | null; text: string }
export interface NewsItem { title: string; at: string | null; link: string }

const str = (x: unknown) => (typeof x === 'string' ? x : '')
const isCve = (x: unknown) => /^CVE-\d{4}-\d{1,10}$/.test(str(x))
/** The items of a clear answer. Anything else is "not checked", never "nothing found". */
function items(d: unknown, what: string): Record<string, unknown>[] {
  const a = d as Record<string, unknown> | null
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new NotChecked(`The ${what} sent an answer this app cannot read.`)
  if (a.checked !== true) throw new NotChecked(str(a.message).slice(0, 200) || `The ${what} gave no clear answer.`, a.reason === 'rate_limit')
  if (!Array.isArray(a.items) || a.items.some((x) => !x || typeof x !== 'object')) throw new NotChecked(`The ${what} sent an answer this app cannot read.`)
  return a.items
}
export const readAttacked = (d: unknown): AttackedHole[] => items(d, 'CISA list').filter((x) => isCve(x.id)).map((x) => ({ id: str(x.id), date: str(x.date), vendor: str(x.vendor), product: str(x.product), name: str(x.name), text: str(x.text), fix: str(x.fix) }))
export const readHoles = (d: unknown): NewHole[] => items(d, 'NVD database').filter((x) => isCve(x.id)).map((x) => ({ id: str(x.id), date: str(x.date) || undefined, score: typeof x.score === 'number' ? x.score : null, text: str(x.text) }))
export const readNews = (d: unknown): NewsItem[] => items(d, 'news search').filter((x) => str(x.title)).map((x) => ({ title: str(x.title), at: str(x.at) || null, link: str(x.link) }))

// ---------- what to watch ----------
export interface Watch { domains: string[]; suppliers: string[]; brands: string[]; ours: string[] }
export const MAX_WATCH = 5
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
const split = (x: string) => [...new Set(x.split(/[,;\n]+/).map((y) => y.trim()).filter(Boolean))]
export function readWatch(f: { domains: string; suppliers: string; brands: string }, ours: string[]): { watch: Watch; errors: string[] } {
  const domains = split(f.domains).map(cleanDomain), suppliers = split(f.suppliers).map(cleanDomain), brands = split(f.brands), errors: string[] = []
  const bad = [...domains, ...suppliers].filter((d) => !DOMAIN.test(d))
  if (bad.length) errors.push(`Not a domain like company.com: ${bad.join(', ')}.`)
  const names = brands.filter((b) => !/^[\p{L}\p{N}][\p{L}\p{N} .&'-]{1,48}$/u.test(b))
  if (names.length) errors.push(`Use letters, numbers and spaces in a brand name: ${names.join(', ')}.`)
  if (domains.length > MAX_WATCH || brands.length > MAX_WATCH) errors.push(`At most ${MAX_WATCH} domains and ${MAX_WATCH} brand names.`)
  if (suppliers.length > 50) errors.push('At most 50 suppliers.')
  return { watch: { domains, suppliers, brands, ours }, errors }
}
/** A company.onmicrosoft.com address belongs to Microsoft, so only the real website endings are guessed for it. */
export const guesses = (d: string, w: Watch) => lookalikes(d, [...w.domains, ...w.suppliers]).filter((n) => !n.endsWith('.onmicrosoft.com')).slice(0, 36)

// ---------- parts ----------
const MIN = 60e3
/** The public services behind the dashboard. Each needs its own function of the connector "Blast Map Free Checks". */
export type Source = 'news' | 'attacked' | 'list' | 'holes' | 'malware' | 'fakes'
export const SOURCES: Source[] = ['news', 'attacked', 'list', 'holes', 'malware', 'fakes']
export const SOURCE_NAMES: Record<Source, string> = { news: 'Security news (Google News)', attacked: 'Holes used by attackers (CISA list)', list: 'Public list of breaches (Have I Been Pwned)', holes: 'New holes (NVD database)', malware: 'Malware logs (Hudson Rock)', fakes: 'Lookalike websites (Google DNS)' }
export type SourcesOn = Partial<Record<Source, boolean>>
/** How often each source is asked again by itself. The news search changes all the time; the public lists change a few times a day at most. */
export const EVERY: Record<Source, number> = { news: 3 * MIN, attacked: 15 * MIN, list: 15 * MIN, holes: 60 * MIN, malware: 360 * MIN, fakes: 360 * MIN }
/** "Refresh now" asks every source again, but not more often than this, so that repeated clicks do not hammer a free service. */
export const AT_ONCE: Record<Source, number> = { news: MIN, attacked: MIN, list: MIN, holes: 2 * MIN, malware: 5 * MIN, fakes: 5 * MIN }
/** NVD allows 5 questions in 30 seconds without a key. */
export const HOLES_GAP = 7000
export interface Part { key: string; src: Source; name: string; every: number; min: number; gap?: number; run: (b: Backend) => Promise<unknown> }
export interface Entry { at: number | null; tried: number; data?: unknown; error?: string; note?: string }
export type Cache = Record<string, Entry>
interface Fakes { sites: Site[]; asked: number; unknown: number }

/** The parts to ask. A source that this build of the app cannot reach (on[source] === false) is left out. */
export function parts(w: Watch, on?: SourcesOn): Part[] {
  const part = (src: Source, key: string, name: string, run: Part['run'], gap?: number): Part => ({ key, src, name, every: EVERY[src], min: AT_ONCE[src], gap, run })
  return [
    ...TOPICS.map((t) => part('news', `news:${t.kind}`, `${t.name} news`, (b) => b.securityNews!(t.kind as TopicKind))),
    ...w.brands.map((x) => part('news', `brand:${x}`, `News about ${x}`, (b) => b.securityNews!('brand', x))),
    part('attacked', 'attacked', 'CISA list of holes used by attackers', (b) => b.attackedHoles!()),
    part('list', 'list', 'Public list of breaches', (b) => b.recentBreaches!()),
    ...w.domains.map((d) => part('malware', `malware:${d}`, `Malware logs for ${d}`, (b) => b.freeDomainStats!(d))),
    ...w.domains.map((d) => part('fakes', `fakes:${d}`, `Lookalike websites of ${d}`, async (b) => {
      const names = guesses(d, w), out: Site[] = []
      for (let i = 0; i < names.length; i += 6) {
        const some = names.slice(i, i + 6)
        out.push(...await b.lookupSites!(some).catch(() => some.map((name): Site => ({ name, state: 'unknown', mail: false }))))
        if (out.every((s) => s.state === 'unknown')) throw new NotChecked('The name lookup did not answer.')
      }
      return { sites: out.filter((s) => s.state === 'taken'), asked: names.length, unknown: out.filter((s) => s.state === 'unknown').length } satisfies Fakes
    })),
    ...TOPICS.flatMap((t) => t.nvd.map((word) => part('holes', `holes:${word}`, `New ${t.name} holes (${word}) in the NVD database`, (b) => b.newHoles!(word), HOLES_GAP))),
  ].filter((p) => on?.[p.src] !== false)
}
/** auto = the page asks by itself. open = the page was just opened or shown again. click = "Refresh now". */
export type Mode = 'auto' | 'open' | 'click'
/**
 * A part is asked when it is old enough. By itself: at the pace of its source. On a click: every source, unless it was asked a moment ago.
 * On opening the page: the fast sources at once, the slow ones at their pace.
 */
export function isDue(p: Part, e: Entry | undefined, now: number, mode: Mode | boolean = 'auto') {
  if (!e) return true
  const m: Mode = mode === true ? 'click' : mode === false ? 'auto' : mode, age = now - e.tried
  if (m === 'click' || (m === 'open' && p.every <= EVERY.list)) return age >= p.min
  return age >= (e.error ? Math.min(5 * MIN, p.every) : p.every)
}

export interface Round { asked: number; answered: number; failed: number; fresh: number }
/** One round. An error keeps the last good answer and says so. */
export async function refresh(b: Backend, w: Watch, cache: Cache, o: { force?: boolean; mode?: Mode; on?: SourcesOn; now?: () => number; wait?: (ms: number) => Promise<void>; stop?: () => boolean; onPart?: (key: string, e: Entry) => void; onStart?: (name: string, i: number, n: number) => void; onDone?: (r: Round) => void } = {}): Promise<Cache> {
  const now = o.now ?? Date.now, wait = o.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))), out: Cache = { ...cache }
  const mode: Mode = o.mode ?? (o.force ? 'click' : 'auto'), all = parts(w, o.on), start = now(), due = all.filter((p) => isDue(p, out[p.key], start, mode))
  const r: Round = { asked: 0, answered: 0, failed: 0, fresh: all.length - due.length }
  // The pause between two questions to the same slow source also holds across rounds: the time of the last question is in the cache.
  const lastAsked = (gap: number) => Math.max(0, ...all.filter((x) => x.gap === gap).map((x) => out[x.key]?.tried ?? 0))
  for (const [i, p] of due.entries()) {
    if (o.stop?.()) break
    o.onStart?.(p.name, i + 1, due.length)
    if (p.gap) { const left = p.gap - (now() - lastAsked(p.gap)); if (left > 0) await wait(Math.min(left, p.gap)) }
    if (o.stop?.()) break
    let e: Entry
    try { e = { at: now(), tried: now(), data: await p.run(b) } } catch (x) { e = { at: out[p.key]?.at ?? null, data: out[p.key]?.data, tried: now(), error: errText(x).slice(0, 160) } }
    if (o.stop?.()) break
    out[p.key] = e; o.onPart?.(p.key, e)
    r.asked++; if (e.error) r.failed++; else r.answered++
  }
  o.onDone?.(r)
  return out
}

export interface SourceState { src: Source; name: string; on: boolean; parts: number; answered: number; oldest: number | null; newest: number | null; tried: number | null; errors: string[]; every: number }
/** For each source: is it connected, when did it last answer, and what went wrong. The oldest answer counts, so nothing looks fresher than it is. */
export function sourceStates(w: Watch, c: Cache, on?: SourcesOn): SourceState[] {
  const all = parts(w)
  return SOURCES.map((src) => {
    const mine = all.filter((p) => p.src === src), e = mine.map((p) => c[p.key]), at = e.map((x) => x?.at).filter((x): x is number => !!x), tried = e.map((x) => x?.tried).filter((x): x is number => !!x)
    return { src, name: SOURCE_NAMES[src], on: on?.[src] !== false, parts: mine.length, answered: at.length, oldest: at.length ? Math.min(...at) : null, newest: at.length ? Math.max(...at) : null, tried: tried.length ? Math.max(...tried) : null, errors: [...new Set(e.map((x) => x?.error).filter((x): x is string => !!x))], every: EVERY[src] }
  })
}

// ---------- to the rows the dashboard already knows ----------
const NEWS = /breach|leak|hack|vulnerab|stolen|steal|exploit|attack|expos|injection|malware|flaw|ransom|phish/i
const BRAND_NEWS = /breach|leak|hack|stolen|steal|scam|phish|fake|fraud|impersonat|ransom|attack|malware/i
const cell = (x: string) => x.replace(/[|\r\n]+/g, '/').trim()
const day = (x?: string | null) => (x ?? '').slice(0, 10)
const iso = (x: number) => new Date(x).toISOString()
const under = (host: string | undefined, d: string) => !!host && (host === d || host.endsWith(`.${d}`))

export interface Known { people: boolean; sites: boolean; dark: boolean; fakes: boolean; mentions: boolean; holes: boolean }
/** What has really been checked. A zero is shown only for these; the others show a question mark. */
export function known(c: Cache, w: Watch, people: boolean): Known {
  const ok = (k: string) => !!c[k]?.at, all = (x: string[], f: string) => x.length > 0 && x.every((y) => ok(`${f}:${y}`))
  return { people, sites: ok('list') && w.domains.length + w.suppliers.length > 0, dark: all(w.domains, 'malware'), fakes: all(w.domains, 'fakes'), mentions: all(w.brands, 'brand'), holes: ok('attacked') }
}

export function liveRows(c: Cache, w: Watch, on?: SourcesOn): ResultRow[] {
  const rows: ResultRow[] = [], row = (kind: string, at: number | null | undefined, list: string[]) => { if (at) rows.push({ kind, title: '', detail: list.map((x) => `- ${x}`).join('\n'), created: iso(at) }) }
  const get = <T,>(k: string) => c[k]?.data as T | undefined
  const attacked = get<AttackedHole[]>('attacked')
  for (const t of TOPICS) {
    const from = ['attacked', `news:${t.kind}`, ...t.nvd.map((x) => `holes:${x}`)].map((k) => c[k]?.at).filter((x): x is number => !!x)
    const mine = (attacked ?? []).filter((v) => { const s = ` ${v.vendor} ${v.product} ${v.name} ${v.text} `.toLowerCase(); return t.words.some((x) => s.includes(x)) }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12)
    const holes = [...new Map(t.nvd.flatMap((x) => get<NewHole[]>(`holes:${x}`) ?? []).map((v) => [v.id, v])).values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 15)
    const news = (get<NewsItem[]>(`news:${t.kind}`) ?? []).filter((n) => NEWS.test(n.title)).slice(0, 15)
    row(t.kind, from.length ? Math.max(...from) : null, [
      ...mine.map((v) => `kev | ${v.date} | ${v.id} ${cell(v.product)}: ${cell(v.name)} | ${cell(v.text)} | ${cell(v.fix)} | `),
      ...holes.map((v) => `vuln | ${v.score ?? 0} | ${v.id} | ${cell(v.text)} |  | `),
      ...news.map((n) => `news | ${day(n.at)} | ${cell(n.title)} |  |  | ${n.link}`),
    ])
  }
  const list = get<ListedBreach[]>('list'), at = c.list?.at
  if (list && at) {
    const hit = (d: string, who: string) => list.filter((b) => under(b.domain, d)).map((b) => `${who} ${d}: ${cell(b.title)}, breached ${b.breachDate ?? 'on an unknown date'}, listed ${b.added}. Exposed: ${cell(b.data.join(', ')) || 'not known'}`)
    row('leaks', at, [...w.domains.flatMap((d) => hit(d, 'YOUR SITE')), ...w.suppliers.flatMap((d) => hit(d, 'Supplier'))])
    row('services', at, list.filter((b) => at - Date.parse(b.added) < 90 * 864e5).sort((a, b) => (b.accounts ?? 0) - (a.accounts ?? 0)).slice(0, 12).map((b) => `service | ${b.added} | ${cell(b.title)} | ${b.accounts ? `${b.accounts.toLocaleString('en-US')} accounts: ` : ''}${cell(b.data.join(', '))} |  | `))
  }
  for (const d of w.domains) {
    const s = get<DomainStats>(`malware:${d}`), f = get<Fakes>(`fakes:${d}`)
    if (s) row('darkweb', c[`malware:${d}`]!.at, [
      ...(s.staff ? [`Malware logs: ${s.staff} staff computer(s) with stolen logins for ${d}${s.lastStaff ? `, the latest on ${s.lastStaff}` : ''}`] : []),
      ...(s.customers ? [`Malware logs: ${s.customers} customer computer(s) with a saved login for sites of ${d}`] : [])])
    if (f) row('fakes', c[`fakes:${d}`]!.at, f.sites.filter((x) => !w.ours.includes(x.name)).sort((a, b) => Number(b.mail) - Number(a.mail)).map((x) => `Website (do not open) ${x.name.replaceAll('.', '[.]')}: registered${x.mail ? ' and set up for email, so it may send fake emails in your name' : ''}`))
  }
  for (const x of w.brands) { const n = get<NewsItem[]>(`brand:${x}`); if (n) row('fakes', c[`brand:${x}`]!.at, n.filter((i) => BRAND_NEWS.test(i.title)).slice(0, 15).map((i) => `Mention of ${cell(x)}: ${cell(i.title)}${i.at ? ` (${day(i.at)})` : ''} | ${i.link}`)) }
  const ps = parts(w, on), good = ps.map((p) => c[p.key]?.at).filter((x): x is number => !!x)
  row('check', good.length ? Math.max(...good) : null, ps.flatMap((p) => {
    const e = c[p.key], f = p.key.startsWith('fakes:') ? (e?.data as Fakes | undefined) : undefined
    return [...(e?.error ? [`${p.name}: ${cell(e.error)}${e.at ? ' The last good answer is shown.' : ''}`] : []), ...(f?.unknown ? [`${p.name}: ${f.unknown} of ${f.asked} names gave no answer`] : [])]
  }))
  return rows
}

/** From the optional list of the alert flow only what the app cannot find itself: people, social accounts and fake sites that ask for a password. */
export const savedExtras = (rows: ResultRow[]): ResultRow[] => rows.filter((r) => r.kind === 'leaks' || r.kind === 'fakes').map((r) => ({ ...r, detail: r.detail.split(/\r?\n/).filter((l) => (r.kind === 'leaks' ? /^- [^\s:]+@[^\s:]+: /.test(l) : !/^- Mention of /.test(l) && (!/^- Website/.test(l) || /DANGER/.test(l)))).join('\n') }))

// ---------- people checked in Blast Map, kept only while the app is open ----------
const seen: Record<'demo' | 'live', Map<string, { at: number; lines: string[] }>> = { demo: new Map(), live: new Map() }
export const notePerson = (demo: boolean, email: string, hits: LeakHit[], why: (h: LeakHit) => string) => { seen[demo ? 'demo' : 'live'].set(email.toLowerCase(), { at: Date.now(), lines: hits.slice(0, 10).map((h) => `${email.toLowerCase()}: ${cell(h.source)}${h.date ? ` (${h.date})` : ''}. ${why(h)}`) }) }
export const seenPeople = (demo: boolean) => { const all = [...seen[demo ? 'demo' : 'live'].values()]; return { checked: all.length, rows: all.filter((x) => x.lines.length).map((x): ResultRow => ({ kind: 'leaks', title: '', detail: x.lines.map((l) => `- ${l}`).join('\n'), created: iso(x.at) })) } }
