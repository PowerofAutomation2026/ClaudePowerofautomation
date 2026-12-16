/**
 * Smart titles, tags and chapter names from a transcript - computed on the device with TF-IDF, no AI service.
 * The transcript is cut into time windows ("documents"); a term scores high when it is frequent in the recording
 * but not spread evenly over generic speech. Pure functions, unit-tested in tests/unit.mjs. No imports on purpose.
 */
export interface Line { t: number; text: string }
export interface Suggestions { titles: string[]; tags: string[]; chapters: { t: number; label: string }[] }

const STOP = new Set(`a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further get got had has have having he her here hers him his how i if in into is it its just let like ll me more most my no nor not now of off ok okay on once only or other our out over own really right same she should so some such than that the their them then there these they this those through to too under until up us very was we well were what when where which while who why will with would yeah yes you your going gonna want look see think know kind sort thing things bit little lot way today first second third next then also actually basically maybe one two three here's that's it's i'm we're don't can't let's there's um uh er hello hi thanks thank welcome everyone everybody guys questions question far`.split(/\s+/))

const words = (s: string) => (s.toLowerCase().match(/[a-z0-9][a-z0-9'’-]*[a-z0-9]|[a-z0-9]/g) ?? []).map((w) => w.replace(/[’']s$/, '').replace(/’/g, "'"))
const good = (w: string) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)
const cap = (s: string) => s.replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())

interface Doc { t: number; terms: string[]; text: string }
function termsOf(text: string): string[] {
  const w = words(text)
  const out: string[] = w.filter(good)
  for (let i = 0; i < w.length - 1; i++) if (good(w[i]) && good(w[i + 1])) out.push(`${w[i]} ${w[i + 1]}`)
  return out
}

/** TF-IDF scores of every term (words and two-word phrases) over the given documents. */
export function tfidf(docs: string[][]): Map<string, number> {
  const df = new Map<string, number>()
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1)
  const n = Math.max(1, docs.length)
  const score = new Map<string, number>()
  for (const d of docs) {
    const tf = new Map<string, number>()
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1)
    for (const [t, c] of tf) score.set(t, (score.get(t) ?? 0) + (c / Math.max(1, d.length)) * (Math.log((1 + n) / (1 + (df.get(t) ?? 0))) + 1))
  }
  // a phrase is more telling than a single word; long words more than short ones
  for (const [t, v] of score) score.set(t, v * (t.includes(' ') ? 1.6 : 1) * (1 + Math.min(t.length, 12) / 40))
  return score
}

function top(score: Map<string, number>, n: number, skip: (t: string) => boolean = () => false): string[] {
  const out: string[] = []
  for (const [t] of [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (skip(t)) continue
    // no "export" next to "excel export": keep the phrase, drop its parts (and the other way round)
    if (out.some((o) => o.split(' ').includes(t) || t.split(' ').includes(o) || t.split(' ').some((p) => o.split(' ').includes(p)))) continue
    out.push(t)
    if (out.length >= n) break
  }
  return out
}

export function suggest(lines: Line[], durationMs = 0, existingTags: string[] = []): Suggestions {
  const clean = (lines ?? []).filter((l) => l && typeof l.text === 'string' && l.text.trim()).slice().sort((a, b) => a.t - b.t)
  const empty: Suggestions = { titles: [], tags: [], chapters: [] }
  if (!clean.length) return empty
  const end = Math.max(durationMs, clean[clean.length - 1].t + 1)
  const wordCount = clean.reduce((n, l) => n + words(l.text).length, 0)
  if (wordCount < 6) return empty

  // documents = time windows; 3 to 5 of them, they double as chapters
  const parts = Math.max(1, Math.min(5, clean.length, Math.round(end / 45_000) || 1, Math.floor(wordCount / 8)))
  const k = Math.max(parts, Math.min(clean.length, 3))
  const docs: Doc[] = Array.from({ length: k }, (_, i) => ({ t: Math.round((end / k) * i), terms: [], text: '' }))
  for (const l of clean) { const d = docs[Math.min(k - 1, Math.floor((l.t / end) * k))]; d.terms.push(...termsOf(l.text)); d.text += ` ${l.text}` }
  const used = docs.filter((d) => d.terms.length)
  const all = tfidf(used.map((d) => d.terms))

  const have = new Set(existingTags.map((t) => t.toLowerCase()))
  const tags = top(all, 5, (t) => have.has(t) || t.length > 24)
  const key = top(all, 3)
  const titles: string[] = []
  if (key.length >= 2) titles.push(`${cap(key[0])} and ${cap(key[1])}`)
  if (key.length >= 1) titles.push(key.length >= 3 ? `${cap(key[0])}: ${key[1]}, ${key[2]}` : `${cap(key[0])} walkthrough`)
  // the sentence that carries the most weight, shortened
  let best = '', bestScore = 0
  for (const l of clean) {
    const ts = termsOf(l.text); if (!ts.length) continue
    const sc = ts.reduce((n, t) => n + (all.get(t) ?? 0), 0) / Math.sqrt(ts.length)
    if (sc > bestScore) { bestScore = sc; best = l.text.trim() }
  }
  if (best) { const s = best.replace(/\s+/g, ' ').replace(/[.!?,;:]+$/, ''); const cut = s.length > 60 ? s.slice(0, 60).replace(/\s+\S*$/, '') + '…' : s; titles.push(cut.charAt(0).toUpperCase() + cut.slice(1)) }

  // chapters: what sets each window apart from the others
  const chapters: Suggestions['chapters'] = []
  if (used.length >= 2) {
    const seen = new Set<string>()
    for (const d of used) {
      const own = tfidf([d.terms])
      const pick = top(new Map([...own].map(([t, v]) => [t, v * (all.get(t) ?? 0) / (1 + used.filter((o) => o !== d && o.terms.includes(t)).length)])), 1, (t) => seen.has(t))[0]
      if (!pick) continue
      seen.add(pick)
      const first = clean.find((l) => l.t >= d.t && termsOf(l.text).includes(pick))
      chapters.push({ t: Math.max(0, first?.t ?? d.t), label: cap(pick) })
    }
  }
  return { titles: [...new Set(titles)].slice(0, 3), tags: tags.slice(0, 5), chapters: chapters.length >= 2 ? chapters.slice(0, 5) : [] }
}
