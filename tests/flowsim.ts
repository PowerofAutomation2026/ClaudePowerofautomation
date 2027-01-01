/** A small stand-in for the Power Automate engine: runs the flow definition with pretend answers. It knows only what this flow uses. */
type Ctx = { now: string; vars: Record<string, any>; res: Record<string, { status: string; outputs?: any; body?: any }>; loops: Record<string, any>; item?: any; trigger?: any }
export type Answer = { status?: number; body?: any }
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z'), str = (x: any) => (x === null || x === undefined ? '' : typeof x === 'string' ? x : JSON.stringify(x))
const date = (x: any) => { const t = new Date(/Z$|[+-]\d\d:\d\d$/.test(x) ? x : `${String(x).replace(' ', 'T')}${String(x).length > 10 ? 'Z' : 'T00:00:00Z'}`); if (Number.isNaN(+t)) throw new Error(`bad date ${x}`); return t }
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b)
const F: Record<string, (c: Ctx, ...a: any[]) => any> = {
  and: (_c, ...a) => a.every((x) => { if (typeof x !== 'boolean') throw new Error('and() needs booleans'); return x }), or: (_c, ...a) => a.some(Boolean), not: (_c, a) => !a, equals: (_c, a, b) => same(a ?? null, b ?? null), if: (_c, a, b, d) => (a ? b : d),
  contains: (_c, a, b) => { if (a === null || a === undefined) throw new Error('contains(null)'); return Array.isArray(a) ? a.some((x) => same(x, b)) : typeof a === 'string' ? a.includes(b) : b in a }, empty: (_c, a) => a === null || a === undefined || a.length === 0 || (typeof a === 'object' && !Object.keys(a).length),
  length: (_c, a) => { if (!Array.isArray(a) && typeof a !== 'string') throw new Error('length() of nothing'); return a.length }, first: (_c, a) => a[0] ?? null, last: (_c, a) => a[a.length - 1] ?? null, split: (_c, a, b) => { if (typeof a !== 'string') throw new Error('split()'); return a.split(b) }, join: (_c, a, b) => { if (!Array.isArray(a)) throw new Error('join()'); return a.join(b) },
  toLower: (_c, a) => { if (typeof a !== 'string') throw new Error('toLower()'); return a.toLowerCase() }, replace: (_c, a, b, d) => { if (typeof a !== 'string') throw new Error('replace()'); return a.replaceAll(b, d) }, concat: (_c, ...a) => a.map(str).join(''), coalesce: (_c, ...a) => a.find((x) => x !== null && x !== undefined) ?? null, string: (_c, a) => str(a), json: (_c, a) => JSON.parse(a), int: (_c, a) => { const n = Number(a); if (!Number.isInteger(n)) throw new Error('int()'); return n },
  greater: (_c, a, b) => a > b, greaterOrEquals: (_c, a, b) => a >= b, less: (_c, a, b) => a < b, mul: (_c, a, b) => a * b, add: (_c, a, b) => a + b, union: (_c, ...l) => l.reduce((a, b) => [...a, ...b.filter((x: any) => !a.some((y: any) => same(x, y)))]), reverse: (_c, a) => [...a].reverse(), sort: (_c, a, k) => { if (!Array.isArray(a)) throw new Error('sort()'); return [...a].sort((x, y) => (x[k] > y[k] ? 1 : x[k] < y[k] ? -1 : 0)) }, createArray: (_c, ...a) => a,
  utcNow: (c) => c.now, ticks: (_c, a) => +date(a), addHours: (_c, a, n) => iso(new Date(+date(a) + n * 36e5)), addDays: (_c, a, n) => iso(new Date(+date(a) + n * 864e5)), dayOfWeek: (_c, a) => date(a).getUTCDay(),
  formatDateTime: (_c, a, f) => { const s = iso(date(a)); return f === 'HH' ? s.slice(11, 13) : f === 'yyyy-MM-dd' ? s.slice(0, 10) : f === 'yyyy-MM-dd HH:mm' ? s.slice(0, 16).replace('T', ' ') : f === 'yyyy-MM-ddTHH:00:00Z' ? `${s.slice(0, 13)}:00:00Z` : (() => { throw new Error(f) })() }, base64ToString: (_c, a) => Buffer.from(a, 'base64').toString(), encodeUriComponent: (_c, a) => encodeURIComponent(a), decodeUriComponent: (_c, a) => decodeURIComponent(a), take: (_c, a, n) => a.slice(0, n), min: (_c, ...a) => Math.min(...a), triggerBody: (c) => c.trigger ?? null,
  item: (c) => c.item, items: (c, n) => { if (!(n in c.loops)) throw new Error(`items(${n}) outside its loop`); return c.loops[n] }, variables: (c, n) => { if (!(n in c.vars)) throw new Error(`no variable ${n}`); return c.vars[n] },
  outputs: (c, n) => c.res[n]?.outputs ?? null, body: (c, n) => c.res[n]?.body ?? null, actions: (c, n) => c.res[n] ?? null,
}
/** Parses and runs one expression. Everything is evaluated, also the branch of if() that is not used, so hidden failures show up. */
function run(code: string, c: Ctx): any {
  let i = 0
  const ws = () => { while (/\s/.test(code[i] ?? '')) i++ }
  const need = (x: string) => { ws(); if (code[i] !== x) throw new Error(`expected ${x} at ${i} in ${code}`); i++ }
  const value = (): any => {
    ws(); let v: any
    if (code[i] === "'") { let s = ''; for (i++; ; i++) { if (i >= code.length) throw new Error('open text'); if (code[i] === "'") { if (code[i + 1] === "'") i++; else break } s += code[i] } i++; v = s }
    else if (/[-\d]/.test(code[i] ?? '')) { const m = /^-?\d+/.exec(code.slice(i))!; i += m[0].length; v = Number(m[0]) }
    else {
      const m = /^[A-Za-z0-9]+/.exec(code.slice(i)); if (!m) throw new Error(`cannot read ${code.slice(i, i + 20)}`); i += m[0].length
      if (code[i] !== '(') { if (m[0] === 'true') v = true; else if (m[0] === 'false') v = false; else if (m[0] === 'null') v = null; else throw new Error(m[0]) }
      else { const a: any[] = []; i++; ws(); if (code[i] !== ')') for (;;) { a.push(value()); ws(); if (code[i] === ',') { i++; continue } break } need(')'); const f = F[m[0]]; if (!f) throw new Error(`unknown function ${m[0]}`); v = f(c, ...a) }
    }
    for (;;) { const q = code.startsWith('?[', i); if (!q && code[i] !== '[') return v; i += q ? 2 : 1; const k = value(); need(']'); if (v === null || v === undefined) { if (!q) throw new Error('null member'); v = null } else v = v[k] ?? null }
  }
  const v = value(); ws(); if (i !== code.length) throw new Error(`left over: ${code.slice(i)}`); return v
}
function fill(x: any, c: Ctx): any {
  if (Array.isArray(x)) return x.map((y) => fill(y, c))
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fill(v, c)]))
  if (typeof x !== 'string') return x
  if (x.startsWith('@@')) return x.slice(1)
  if (x.startsWith('@') && x[1] !== '{') return run(x.slice(1), c)
  let out = ''
  for (let i = 0; i < x.length; i++) {
    if (x.startsWith('@@{', i)) { out += '@{'; i += 2; continue }
    if (!x.startsWith('@{', i)) { out += x[i]; continue }
    let j = i + 2, q = false; for (; q || x[j] !== '}'; j++) { if (j >= x.length) throw new Error(`open expression in ${x}`); if (x[j] === "'") q = !q }
    out += str(run(x.slice(i + 2, j), c)); i = j
  }
  return out
}
const test = (e: any, c: Ctx): boolean => { const [k, v] = Object.entries<any>(e)[0]!; return k === 'and' ? v.every((x: any) => test(x, c)) : k === 'or' ? v.some((x: any) => test(x, c)) : k === 'not' ? !test(v, c) : F[k]!(c, ...fill(v, c)) }
class Stop extends Error {}

export function simulate(def: any, now: string, answer: (op: string, params: any) => Answer, trigger?: any): { vars: Record<string, any>; sent: { op: string; params: any }[]; errors: string[]; failed: boolean; res: Ctx['res'] } {
  const c: Ctx = { now, vars: {}, res: {}, loops: {}, trigger }, sent: { op: string; params: any }[] = [], errors: string[] = []
  const web = (name: string, op: string, params: any) => { sent.push({ op, params }); const r = answer(op, params), code = r.status ?? 200; c.res[name] = { status: code < 400 ? 'Succeeded' : 'Failed', body: r.body ?? null, outputs: { statusCode: code, body: r.body ?? null, 'body/outcome': r.body?.outcome, 'body/value': r.body?.value, 'body/@odata.nextLink': r.body?.['@odata.nextLink'] } } }
  /** Like the real engine: a group fails when a last step in it failed, or was skipped because of a failure. */
  const group = (acts: any): boolean => {
    const state: Record<string, string> = {}, todo = new Set(Object.keys(acts))
    while (todo.size) {
      const n = [...todo].find((x) => Object.keys(acts[x].runAfter).every((d) => state[d])); if (!n) throw new Error(`stuck: ${[...todo]}`)
      todo.delete(n); const a = acts[n]
      if (!Object.entries<string[]>(a.runAfter).every(([d, s]) => s.includes(state[d]!))) { state[n] = 'Skipped'; c.res[n] = { status: 'Skipped' }; continue }
      try { one(n, a) } catch (e) { if (e instanceof Stop) throw e; c.res[n] = { status: 'Failed' }; errors.push(`${n}: ${(e as Error).message}`) }
      state[n] = c.res[n]!.status
    }
    const followed = new Set(Object.values<any>(acts).flatMap((a) => Object.keys(a.runAfter)))
    const bad = (n: string): boolean => state[n] === 'Failed' || (state[n] === 'Skipped' && Object.keys(acts[n].runAfter).some(bad))
    return !Object.keys(acts).some((n) => !followed.has(n) && bad(n))
  }
  const one = (n: string, a: any) => {
    const put = (body: any) => { c.res[n] = { status: 'Succeeded', body, outputs: body } }, end = (good: boolean) => { c.res[n] = { status: good ? 'Succeeded' : 'Failed' } }
    if (a.type === 'Compose') return put(n === 'Settings' ? fill(a.inputs, c) : fill(a.inputs, c))
    if (a.type === 'InitializeVariable') { const v = a.inputs.variables[0]; c.vars[v.name] = Array.isArray(v.value) ? [...v.value] : v.value; return put(null) }
    if (a.type === 'SetVariable') { const v = fill(a.inputs.value, c); if (typeof v !== 'string') throw new Error('not text'); c.vars[a.inputs.name] = v; return put(null) }
    if (a.type === 'AppendToArrayVariable') { c.vars[a.inputs.name].push(fill(a.inputs.value, c)); return put(null) }
    if (a.type === 'Query' || a.type === 'Select' || a.type === 'Table') {
      const from = fill(a.inputs.from, c); if (!Array.isArray(from)) throw new Error('not a list')
      const each = (x: any, e: any) => { const old = c.item; c.item = x; try { return fill(e, c) } finally { c.item = old } }
      return put(a.type === 'Query' ? from.filter((x) => each(x, a.inputs.where) === true) : a.type === 'Select' ? from.map((x) => each(x, a.inputs.select)) : from.map((x) => a.inputs.columns.map((k: any) => `${k.header}=${str(each(x, k.value))}`).join('; ')).join('\n'))
    }
    if (a.type === 'If') return end(group(test(a.expression, c) ? a.actions : a.else?.actions ?? {}))
    if (a.type === 'Scope') return end(group(a.actions))
    if (a.type === 'Foreach') { const list = fill(a.foreach, c); if (!Array.isArray(list)) throw new Error('loop over nothing'); let good = true; for (const x of list) { c.loops[n] = x; good = group(a.actions) && good } delete c.loops[n]; return end(good) }
    if (a.type === 'Response') return put(fill(a.inputs.body, c))
    if (a.type === 'Wait') return put(null)
    if (a.type === 'Terminate') { errors.push(`stopped by ${n}`); throw new Stop() }
    if (a.type === 'Http') return web(n, 'GET', fill(a.inputs, c).uri)
    if (a.type.startsWith('OpenApiConnection')) return web(n, a.inputs.host.operationId, fill({ ...a.inputs.parameters }, c))
    throw new Error(`unknown step ${a.type}`)
  }
  let good = false
  try { good = group(def.actions) } catch (e) { if (!(e instanceof Stop)) throw e }
  return { res: c.res, vars: c.vars, sent, errors, failed: !good }
}
