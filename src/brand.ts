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

export const SOCIAL: { name: string; search: (q: string) => string; report: string }[] = [
  { name: 'Facebook', search: (q) => `https://www.facebook.com/search/pages/?q=${q}`, report: 'https://www.facebook.com/help/174210519303259' },
  { name: 'Instagram', search: (q) => `https://www.instagram.com/explore/search/keyword/?q=${q}`, report: 'https://help.instagram.com/1291391774792379/' },
  { name: 'X', search: (q) => `https://x.com/search?q=${q}&f=user`, report: 'https://help.x.com/en/rules-and-policies/x-report-violation' },
  { name: 'LinkedIn', search: (q) => `https://www.linkedin.com/search/results/companies/?keywords=${q}`, report: 'https://www.linkedin.com/help/linkedin' },
  { name: 'TikTok', search: (q) => `https://www.tiktok.com/search/user?q=${q}`, report: 'https://support.tiktok.com/en/safety-hc/report-a-problem/report-an-impersonation-account' },
  { name: 'YouTube', search: (q) => `https://www.youtube.com/results?search_query=${q}`, report: 'https://support.google.com/youtube' },
]
/** A Google Alert over the public pages of the social networks. Its RSS address goes into the alert flow. */
export const socialAlert = (brand: string) => `https://www.google.com/alerts?q=${encodeURIComponent(`"${brand}" (site:facebook.com OR site:instagram.com OR site:x.com OR site:linkedin.com OR site:tiktok.com OR site:youtube.com)`)}`
