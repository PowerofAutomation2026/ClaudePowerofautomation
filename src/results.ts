/** Dashboard logic, free of React: reads the rows that the alert flow saved in the SharePoint list "Blast Map Results". */
export interface ResultRow { kind: string; title: string; detail: string; created: string }
export interface News { type: 'news'; date: string; title: string; link: string }
export interface Vuln { type: 'vuln' | 'kev'; id: string; name: string; score: number | null; date: string; text: string; fix: string; link: string }
export interface Finding { when: string; text: string; link?: string }
export interface PersonFinding { email: string; when: string; text: string }
export interface Topic { kind: TopicKind; updated: string | null; news: News[]; vulns: Vuln[] }
export type TopicKind = 'azure' | 'aws' | 'ai'
export interface Service { date: string; name: string; text: string; link: string }
export interface Dash {
  lastCheck: string | null; old: boolean; unchecked: string[]
  people: PersonFinding[]; sites: Finding[]; dark: Finding[]; fakes: Finding[]; mentions: Finding[]
  topics: Topic[]; services: Service[]; gangs: Service[]; worldUpdated: string | null
}
export const FINDING_KINDS = ['leaks', 'darkweb', 'fakes'] as const
/** Each of these rows is a full list of its own, so only the newest one counts. */
export const SNAPSHOT_KINDS = ['check', 'azure', 'aws', 'ai', 'services', 'leaksites'] as const
export const TOPIC_NAMES: Record<TopicKind, string> = { azure: 'Azure and Microsoft', aws: 'AWS', ai: 'AI' }

/** Addresses from feeds are opened only when they are plain https links. */
export const safeLink = (x: string) => { try { const u = new URL(x.trim()); return u.protocol === 'https:' && !u.username ? u.href : '' } catch { return '' } }
const lines = (r?: ResultRow) => (r?.detail ?? '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x.startsWith('- ')).map((x) => x.slice(2))
const cells = (x: string) => x.split(/\s\|(?:\s|$)/).map((c) => c.trim())
const stamp = (x: string) => { const t = Date.parse(x); return Number.isNaN(t) ? 0 : t }

export function buildDash(rows: ResultRow[], now = Date.now()): Dash {
  const sorted = [...rows].sort((a, b) => stamp(b.created) - stamp(a.created)), newest = (k: string) => sorted.find((r) => r.kind === k)
  const recent = (k: string) => sorted.filter((r) => r.kind === k && now - stamp(r.created) < 30 * 864e5).flatMap((r) => lines(r).map((x): Finding => { const m = / \| (https:\/\/\S+)$/.exec(x); return m ? { when: r.created, text: x.slice(0, m.index), link: safeLink(m[1]!) || undefined } : { when: r.created, text: x } }))
  const once = <T extends { text: string }>(list: T[], key = (x: T) => x.text) => { const seen = new Set<string>(); return list.filter((x) => !seen.has(key(x)) && !!seen.add(key(x))) }
  const check = newest('check'), leaks = once(recent('leaks')), fakes = once(recent('fakes'))
  const people: PersonFinding[] = [], sites: Finding[] = []
  for (const l of leaks) { const m = /^([^\s:]+@[^\s:]+): (.*)$/.exec(l.text); if (m) people.push({ email: m[1]!.toLowerCase(), when: l.when, text: m[2]! }); else sites.push(l) }
  const topic = (kind: TopicKind): Topic => {
    const r = newest(kind), news: News[] = [], vulns = new Map<string, Vuln>()
    for (const c of lines(r).map(cells)) {
      if (c[0] === 'news') news.push({ type: 'news', date: c[1] ?? '', title: c[2] ?? '', link: safeLink(c[5] ?? '') })
      else if (c[0] === 'vuln' || c[0] === 'kev') {
        const id = /^CVE-\d+-\d+/.exec(c[2] ?? '')?.[0]; if (!id) continue
        const old = vulns.get(id), score = c[0] === 'vuln' && Number(c[1]) > 0 ? Number(c[1]) : null
        const v: Vuln = { type: c[0], id, name: (c[2] ?? '').slice(id.length).replace(/^[:\s]+/, ''), score, date: c[0] === 'kev' ? c[1] ?? '' : '', text: c[3] ?? '', fix: c[4] ?? '', link: `https://nvd.nist.gov/vuln/detail/${id}` }
        // The same hole can be in both lists: keep the "used by attackers" entry and add the score.
        vulns.set(id, old ? { ...(old.type === 'kev' ? old : v), score: old.score ?? score } : v)
      }
    }
    return { kind, updated: r?.created ?? null, news, vulns: [...vulns.values()].sort((a, b) => Number(b.type === 'kev') - Number(a.type === 'kev') || (b.score ?? 0) - (a.score ?? 0) || b.date.localeCompare(a.date)) }
  }
  const service = (k: string): Service[] => lines(newest(k)).map(cells).map((c) => ({ date: c[1] ?? '', name: c[2] ?? '', text: c[3] ?? '', link: safeLink(c[5] ?? '') }))
  const world = [newest('services'), newest('leaksites')].filter(Boolean).map((r) => r!.created).sort()
  return {
    lastCheck: check?.created ?? null, old: !check || now - stamp(check.created) > 13 * 36e5, unchecked: lines(check),
    people, sites, dark: once(recent('darkweb')), fakes: fakes.filter((x) => !x.text.startsWith('Mention of ')), mentions: fakes.filter((x) => x.text.startsWith('Mention of ')),
    topics: (['azure', 'aws', 'ai'] as const).map(topic), services: service('services'), gangs: service('leaksites'), worldUpdated: world[0] ?? null,
  }
}

const RULES: [RegExp, string][] = [
  [/prompt injection|jailbreak|indirect prompt/i, 'Limit what the AI agent may do. Let a person approve sending, deleting and paying. Do not let it read untrusted mail or websites with high rights.'],
  [/langflow|litellm|ollama|n8n|langchain|comfyui|open ?webui|self-hosted/i, 'Check if anyone in your company runs this AI tool. Update it now, and never leave it open to the internet.'],
  [/\bs3\b|bucket|blob storage|storage account|publicly (?:exposed|accessible)|misconfigur/i, 'Turn off public access to cloud storage and list who can read it. In AWS use Block Public Access; in Azure turn off anonymous blob access.'],
  [/access keys?|api keys?|credential|secret|token|hardcoded|password/i, 'Replace keys that could be affected, remove old ones, and use short-lived sign-in in place of fixed keys.'],
  [/supply chain|npm|pypi|github action|malicious package|extension/i, 'Check if you use this package. Go back to a clean version, then replace every secret that the build could read.'],
  [/ransomware/i, 'Check that backups work and are offline, and that admins use a second sign-in check.'],
  [/remote code|code execution|code injection|command injection|deseriali/i, 'Update now. If you cannot, take it off the internet until you can.'],
  [/authenti|authoriz|bypass|privilege|spoof/i, 'Install the update, then look through the sign-in and admin logs for actions you do not know.'],
]
/** General advice by fixed rules, not by AI. The supplier's own page always wins. */
export const advice = (title: string, text = '') => RULES.find(([re]) => re.test(title))?.[1] ?? RULES.find(([re]) => re.test(text))?.[1] ?? 'Check if you use this product. If yes, read the page of the supplier and install the update.'

/** Advice for a headline about a breached service or company. */
export const newsAdvice = (title: string) => RULES.find(([re]) => re.test(title))?.[1] ?? 'Check if your company uses this service. If yes, change the passwords and keys you gave it, and ask the supplier what was taken.'

export const score = (v: Vuln) => (v.score === null ? 'no score' : v.score >= 9 ? `${v.score} critical` : v.score >= 7 ? `${v.score} high` : v.score >= 4 ? `${v.score} medium` : `${v.score} low`)
