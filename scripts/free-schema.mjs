// Does the app know every function of the connector "Blast Map Free Checks"?
// "pac code add-data-source" writes what it got from Power Platform to .power/schemas. Right after an update of the
// connector that copy can be the old one, and then parts of the Dashboard stay off.
//
//   node scripts/free-schema.mjs check <app folder>   prints state=ok|missing|noentry|nofile|unreadable and missing=A,B
//   node scripts/free-schema.mjs fill  <app folder>   adds the missing functions from connector/free-checks.swagger.json,
//                                                     in the same form the generator writes, and prints filled=A,B
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OURS = /blast.{0,6}map.{0,6}free.{0,6}checks/i
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')

/** The functions of our connector, in the form the generator of pac writes into dataSourcesInfo.ts. */
export function wanted(swagger) {
  const out = {}
  for (const [p, item] of Object.entries(swagger.paths ?? {})) for (const [method, op] of Object.entries(isObj(item) ? item : {})) {
    if (!isObj(op) || typeof op.operationId !== 'string') continue
    const parameters = (Array.isArray(op.parameters) ? op.parameters : []).filter(isObj).map((x) => ({ name: x.name, in: x.in, required: x.required === true, type: x.type ?? 'object' }))
    const responseInfo = {}
    for (const [code, r] of Object.entries(isObj(op.responses) ? op.responses : {})) responseInfo[code] = isObj(r) && isObj(r.schema) ? { type: r.schema.type ?? 'object' } : { type: 'void' }
    if (!Object.keys(responseInfo).length) responseInfo.default = { type: 'void' }
    out[op.operationId] = { path: p, method: method.toUpperCase(), parameters, responseInfo, item: { path: p, method, op } }
  }
  return out
}

const HEAD = /export\s+const\s+dataSourcesInfo\s*=\s*/
/** Reads the generated file. It is JSON after "export const dataSourcesInfo =". */
export function readInfo(text) {
  const m = HEAD.exec(text)
  if (!m) return null
  const from = m.index + m[0].length, to = text.lastIndexOf('}')
  if (to < from) return null
  try { const info = JSON.parse(text.slice(from, to + 1)); return isObj(info) ? { info, before: text.slice(0, from), after: text.slice(to + 1) } : null } catch { return null }
}
/** The entries of our connector: by its name, or by a function only it has. */
export const ourKeys = (info, want) => Object.keys(info).filter((k) => isObj(info[k]) && isObj(info[k].apis) && (OURS.test(k) || Object.keys(info[k].apis).some((a) => Object.keys(want).some((w) => norm(w) === norm(a)))))
export function missingOps(info, want) {
  const keys = ourKeys(info, want)
  if (!keys.length) return null
  const have = new Set(keys.flatMap((k) => Object.keys(info[k].apis).map(norm)))
  return Object.keys(want).filter((w) => !have.has(norm(w)))
}

/** Adds the missing functions to the text of dataSourcesInfo.ts. Null when the file has another form than expected. */
export function fillInfo(text, want) {
  const r = readInfo(text)
  if (!r) return null
  const keys = ourKeys(r.info, want), miss = missingOps(r.info, want)
  if (!keys.length || !miss) return null
  for (const name of miss) { const { path: p, method, parameters, responseInfo } = want[name]; r.info[keys[0]].apis[name] = { path: p, method, parameters, responseInfo } }
  return { text: r.before + JSON.stringify(r.info, null, 2) + r.after, filled: miss }
}
/** The saved copy of the connector gets the missing paths too, so that a later "add-data-source" of another connector keeps them. */
export function fillSchema(doc, want) {
  const sw = isObj(doc) && isObj(doc.properties) && isObj(doc.properties.swagger) ? doc.properties.swagger : null
  if (!sw || !OURS.test(`${doc.name ?? ''} ${doc.properties.displayName ?? ''}`)) return false
  if (!isObj(sw.paths)) sw.paths = {}
  const have = new Set(Object.values(sw.paths).flatMap((i) => Object.values(isObj(i) ? i : {})).map((o) => norm(o?.operationId ?? '')))
  let changed = false
  for (const [name, w] of Object.entries(want)) {
    if (have.has(norm(name))) continue
    if (!isObj(sw.paths[w.item.path])) sw.paths[w.item.path] = {}
    sw.paths[w.item.path][w.item.method] = w.item.op; changed = true
  }
  return changed
}

function jsonFiles(dir) {
  const out = []
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'appschemas') out.push(...jsonFiles(f)) } else if (/\.json$/i.test(e.name)) out.push(f)
  }
  return out
}

export function run(mode, root, swaggerFile = path.join(root, 'connector', 'free-checks.swagger.json')) {
  const want = wanted(JSON.parse(fs.readFileSync(swaggerFile, 'utf8').replace(/^\uFEFF/, '')))
  const schemas = path.join(root, '.power', 'schemas'), file = path.join(schemas, 'appschemas', 'dataSourcesInfo.ts')
  if (!fs.existsSync(file)) return { state: 'nofile', missing: Object.keys(want), filled: [] }
  const text = fs.readFileSync(file, 'utf8'), r = readInfo(text)
  if (!r) return { state: 'unreadable', missing: Object.keys(want), filled: [] }
  const miss = missingOps(r.info, want)
  if (!miss) return { state: 'noentry', missing: Object.keys(want), filled: [] }
  if (!miss.length) return { state: 'ok', missing: [], filled: [] }
  if (mode !== 'fill') return { state: 'missing', missing: miss, filled: [] }
  const f = fillInfo(text, want)
  if (!f) return { state: 'unreadable', missing: miss, filled: [] }
  for (const j of jsonFiles(schemas)) {
    try { const doc = JSON.parse(fs.readFileSync(j, 'utf8').replace(/^\uFEFF/, '')); if (fillSchema(doc, want)) fs.writeFileSync(j, JSON.stringify(doc, null, 2)) } catch { /* not ours, or not JSON: left as it is */ }
  }
  fs.writeFileSync(file, f.text)
  return { state: 'ok', missing: [], filled: f.filled }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode = 'check', root = '.'] = process.argv.slice(2)
  try {
    const r = run(mode, path.resolve(root))
    console.log(`state=${r.state}`); console.log(`missing=${r.missing.join(',')}`); console.log(`filled=${r.filled.join(',')}`)
  } catch (e) { console.log('state=unreadable'); console.log('missing='); console.log('filled='); console.error(String(e?.message ?? e)); process.exitCode = 1 }
}
