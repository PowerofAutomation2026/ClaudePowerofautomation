/** Brand guard: websites and social accounts that pretend to be the company. Pure logic plus one DNS question. */
const SAME: [string, string][] = [['o', '0'], ['l', '1'], ['i', '1'], ['i', 'l'], ['l', 'i'], ['m', 'rn'], ['w', 'vv'], ['e', '3'], ['s', '5'], ['a', '4'], ['rn', 'm'], ['u', 'v']]
const TLDS = ['com', 'net', 'org', 'co', 'info', 'online', 'shop', 'app', 'site', 'io']
const WORDS = ['login', 'support', 'secure', 'pay', 'help', 'account', 'verify', 'hr']
const VALID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The addresses a faker is most likely to buy, most likely first. It is a fixed list of guesses, not every possible fake. */
export function lookalikes(domain: string, skip: string[] = [], max = 60): string[] {
  const d = domain.toLowerCase(), dot = d.indexOf('.')
  if (dot < 1) return []
  const name = d.slice(0, dot), end = d.slice(dot + 1), labels: string[] = []
  const typos = [
    ...SAME.flatMap(([a, b]) => { const r: string[] = []; for (let i = name.indexOf(a); i >= 0; i = name.indexOf(a, i + 1)) r.push(name.slice(0, i) + b + name.slice(i + a.length)); return r }),
    ...[...name].slice(1).map((_, i) => name.slice(0, i) + name[i + 1] + name[i] + name.slice(i + 2)),
    ...[...name].map((_, i) => name.slice(0, i) + name.slice(i + 1)),
    ...[...name].map((c, i) => name.slice(0, i) + c + name.slice(i)),
  ]
  labels.push(...WORDS.map((w) => `${name}-${w}`), ...typos)
  const all = [...TLDS.map((t) => `${name}.${t}`), ...labels.filter((l) => l.length > 2 && VALID.test(l)).map((l) => `${l}.${end}`)]
  const no = new Set([d, ...skip.map((x) => x.toLowerCase())])
  return [...new Set(all)].filter((x) => !no.has(x)).slice(0, max)
}
/** Official registry lookup with the registration date. Country domains often do not give one. */
export const rdapUrl = (name: string) => name.endsWith('.com') ? `https://rdap.verisign.com/com/v1/domain/${name}` : name.endsWith('.net') ? `https://rdap.verisign.com/net/v1/domain/${name}` : `https://rdap.org/domain/${name}`

export interface Site { name: string; state: 'free' | 'taken' | 'unknown'; mail: boolean }
type Dns = { Status?: number; Answer?: { type?: number; data?: string }[] }
/** Status 3 = the name does not exist. Anything unclear is "unknown", never "free". A single "." mail record means "no mail here". */
export function readDns(name: string, ns: Dns | null, mx: Dns | null): Site {
  const state = ns?.Status === 3 ? 'free' : ns?.Status === 0 ? (ns.Answer?.length ? 'taken' : 'unknown') : 'unknown'
  return { name, state, mail: state === 'taken' && !!mx?.Answer?.some((a) => a.type === 15 && !/^\d+\s+\.$/.test(a.data ?? '')) }
}
export async function checkSite(name: string): Promise<Site> {
  const ask = async (type: string): Promise<Dns> => { const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`); if (!r.ok) throw new Error(`HTTP ${r.status}`); return (await r.json()) as Dns }
  const ns = await ask('NS')
  return readDns(name, ns, ns.Status === 0 ? await ask('MX') : null)
}

export const SOCIAL: { name: string; host: string; search: (q: string) => string; report: string }[] = [
  { name: 'Facebook', host: 'facebook.com', search: (q) => `https://www.facebook.com/search/pages/?q=${q}`, report: 'https://www.facebook.com/help/174210519303259' },
  { name: 'Instagram', host: 'instagram.com', search: (q) => `https://www.instagram.com/explore/search/keyword/?q=${q}`, report: 'https://help.instagram.com/1291391774792379/' },
  { name: 'X', host: 'x.com', search: (q) => `https://x.com/search?q=${q}&f=user`, report: 'https://help.x.com/en/rules-and-policies/x-report-violation' },
  { name: 'LinkedIn', host: 'linkedin.com', search: (q) => `https://www.linkedin.com/search/results/companies/?keywords=${q}`, report: 'https://www.linkedin.com/help/linkedin' },
  { name: 'TikTok', host: 'tiktok.com', search: (q) => `https://www.tiktok.com/search/user?q=${q}`, report: 'https://support.tiktok.com/en/safety-hc/report-a-problem/report-an-impersonation-account' },
  { name: 'YouTube', host: 'youtube.com', search: (q) => `https://www.youtube.com/results?search_query=${q}`, report: 'https://support.google.com/youtube' },
]
/** A Google Alert over the public pages of the social networks. Its RSS address goes into the alert flow. */
export const socialAlert = (brand: string) => `https://www.google.com/alerts?q=${encodeURIComponent(`"${brand}" (site:facebook.com OR site:instagram.com OR site:x.com OR site:linkedin.com OR site:tiktok.com OR site:youtube.com)`)}`

/** Letters and digits only, the way a brand shows up inside an account address. */
export const brandWord = (b: string) => b.toLowerCase().replace(/[^a-z0-9]/g, '')
export const socialQuery = (brand: string, host: string) => `"${brand.replace(/"/g, '')}" site:${host}`

export interface Account { network: string; handle: string; url: string; title: string; level: 'likely' | 'check'; why: string }
const NOT_ACCOUNT = new Set(['p', 'reel', 'reels', 'explore', 'watch', 'results', 'hashtag', 'search', 'groups', 'events', 'posts', 'photo', 'photos', 'photo.php', 'story.php', 'permalink.php', 'share', 'sharer', 'login', 'i', 'home', 'intent', 'help', 'jobs', 'pulse', 'feed', 'tag', 'music', 'discover', 'marketplace', 'shorts', 'playlist', 'public', 'stories', 'legal', 'about', 'video', 'videos', 'media', 'people', 'directory'])
/** The account behind a search result, or null when it is not an account page. */
export function accountOf(url: string): { network: string; handle: string } | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  const net = SOCIAL.find((s) => u.hostname === s.host || u.hostname.endsWith('.' + s.host))
  if (!net) return null
  const part = u.pathname.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x) } catch { return x } })
  const h = ['company', 'in', 'school', 'showcase', 'c', 'user', 'channel', 'pages'].includes(part[0]?.toLowerCase() ?? '') ? part[1] : part[0]
  return !h || NOT_ACCOUNT.has(h.toLowerCase()) ? null : { network: net.name, handle: h.replace(/^@/, '').toLowerCase() }
}
const BAIT = /support|help|care|service|official|verify|verified|login|account|giveaway|prize|promo|refund|claim|bonus|crypto|invest|job|career|hiring/
/** Only accounts that carry the brand in their address. `official` are the company's own handles or links. */
export function judgeAccounts(brand: string, results: { title?: string; url?: string }[], official: string[]): Account[] {
  const word = brandWord(brand), own = new Set(official.map((o) => { const a = accountOf(o); return a ? `${a.network}:${a.handle}` : o.trim().replace(/^@/, '').toLowerCase() }))
  const out = new Map<string, Account>()
  for (const r of results) {
    const a = accountOf(r.url ?? '')
    if (!a || word.length < 3 || !brandWord(a.handle).includes(word) || own.has(a.handle) || own.has(`${a.network}:${a.handle}`)) continue
    const bait = BAIT.exec(brandWord(a.handle).replace(word, ''))?.[0]
    out.set(`${a.network}:${a.handle}`, { ...a, url: r.url!, title: r.title ?? '', level: bait ? 'likely' : 'check', why: bait ? `Your brand plus "${bait}", a common trick.` : 'Uses your brand name.' })
  }
  return [...out.values()].sort((a, b) => Number(b.level === 'likely') - Number(a.level === 'likely'))
}
