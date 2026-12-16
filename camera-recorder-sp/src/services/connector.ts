/**
 * Connector plumbing - NO Azure app registration.
 *
 * Inside Power Apps every call goes through the signed-in user's own connections via the code-apps SDK
 * (`getClient(...).executeAsync`). Operations are discovered at runtime from the generated
 * `.power/schemas/appschemas/dataSourcesInfo.ts` by REST path/method and by normalised operation id, so a
 * renamed or re-versioned operation still binds:
 *
 *   SharePoint         (shared_sharepointonline)  required  recordings, sidecars, index, audit batches
 *   Office 365 Users   (shared_office365users)    optional  display name / email (watermark, owner)
 *   Office 365 Outlook (shared_office365)         optional  e-mail from the share sheet, today's meetings
 *
 * WRITE-ONCE: the table below contains no update and no delete operation, and `call()` refuses any operation whose
 * name looks like one (lib/spguard.ts). The app therefore cannot change or remove a saved record.
 *
 * `dataset` (the SharePoint site URL) is passed as an ordinary parameter. Checked in @microsoft/power-apps 1.6.1
 * (connectorDataOperationExecutor.js, _buildStandardOperationUrl): an explicit `dataset` parameter overrides the
 * connection's default and is double-encoded for shared_sharepointonline, which is what the connector expects.
 *
 * SharePoint is a tabular connector and the CLI does not always write its ACTIONS into the generated schema. When the
 * connection is attached to the app but the actions are missing, the well-known definitions are added in memory
 * (BUILTIN_SP below) - the same idea as the binary-body fix. Diagnostics shows which came from where.
 *
 * Without any connector (plain `npm run dev`) nothing is bound and the app runs in Local mode.
 */
import { getClient } from '@microsoft/power-apps/data'
import { fakeCloud } from '../lib/dev'
import { log } from '../lib/oplog'
import { FORBIDDEN_OPERATION } from '../lib/spguard'
import { cloneRawOperation, describeFix, ensureBinaryBody, ensureRawResponse, type BinaryFix } from './binaryfix'
import { createStore, useStore } from '../lib/store'
import { fakeConnections, fakeExecute, fakeInfo } from './fakecloud'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Every place a Power Platform CLI has been seen to (or may) write the generated schema.
const infoModules = import.meta.glob(['../../.power/**/dataSourcesInfo.{ts,js}', '../generated/**/dataSourcesInfo.{ts,js}'], { eager: true }) as Record<string, any>
export const schemaFiles = Object.keys(infoModules).map((f) => f.replace(/^(\.\.\/)+/, ''))

function infoOf(mod: any): Record<string, any> {
  if (!mod) return {}
  if (mod.dataSourcesInfo && typeof mod.dataSourcesInfo === 'object') return mod.dataSourcesInfo
  if (mod.default && typeof mod.default === 'object') return mod.default.dataSourcesInfo ?? mod.default
  const firstObj = Object.values(mod).find((v) => v && typeof v === 'object')
  return (firstObj as any) ?? {}
}
function loadInfo(): Record<string, any> {
  const out: Record<string, any> = {}
  for (const mod of Object.values(infoModules)) {
    for (const [k, v] of Object.entries(infoOf(mod))) {
      const has = (x: any) => x && typeof x === 'object' && x.apis && Object.keys(x.apis).length > 0
      if (!(k in out) || (!has(out[k]) && has(v))) out[k] = v
    }
  }
  return out
}
const devFake = import.meta.env.DEV ? fakeCloud : null
const dataSourcesInfo: Record<string, any> = devFake ? fakeInfo(devFake) : loadInfo()
/** Connections listed in power.config.json at build time (vite.config.ts): which connector, which data source names. */
export const appConnections: { api: string; names: string[] }[] = devFake ? fakeConnections(devFake) : (typeof __CONNECTIONS__ !== 'undefined' && Array.isArray(__CONNECTIONS__) ? __CONNECTIONS__ : [])

/** What the generated schema looked like BEFORE this file touched it (Diagnostics, support). */
export const rawSchema: { key: string; fields: string[]; ops: string[] }[] = Object.entries(dataSourcesInfo).map(([key, v]) => ({
  key,
  fields: v && typeof v === 'object' ? Object.keys(v).map((f) => `${f}${f === 'apis' ? '' : typeof v[f] === 'string' || typeof v[f] === 'number' ? `=${String(v[f]).slice(0, 60)}` : ''}`) : [typeof v],
  ops: Object.entries<any>(v?.apis ?? {}).map(([op, d]) => `${op} [${String(d?.method ?? '?').toUpperCase()} ${String(d?.path ?? '?')}]`),
}))

/** True once a connector is part of the build (a deployed app). Without any, the app runs in Local mode. */
export const hasConnectors = Object.keys(dataSourcesInfo).length > 0 || appConnections.length > 0
export const dataSourceNames = Object.keys(dataSourcesInfo)

const SYNTHETIC = new Set(['connectionid'])

export interface Op {
  ds: string
  op: string
  method: string
  path: string
  norm: string // operation id, lower-case alphanumerics only
  params: { name: string; in: string; required: boolean; format?: string }[]
  pathNames: string[] // user-supplied path params, in path order (connectionId etc. removed)
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const bare = (p: string) => p.split('?')[0].replace(/\/+$/, '')
const pick = (...cands: (Op | undefined)[]) => cands.find(Boolean) ?? null

/** Name suffix of the copies of an operation that hand file bytes back unparsed (see binaryfix.ts). */
export const RAW_SUFFIX = '__bytes'
let opsCache: Op[] | null = null
function allOps(): Op[] {
  if (opsCache) return opsCache
  const out: Op[] = []
  for (const [ds, info] of Object.entries<any>(dataSourcesInfo)) {
    const apis = info?.apis
    // `apis` is normally an object keyed by operation id; an array of { name | operationId, path, method } is accepted too.
    const entries: [string, any][] = Array.isArray(apis) ? apis.map((d: any, i: number) => [String(d?.operationId ?? d?.name ?? d?.id ?? `op${i}`), d]) : Object.entries<any>(apis ?? {})
    for (const [op, def] of entries) {
      if (!def || typeof def !== 'object' || op.endsWith(RAW_SUFFIX)) continue
      const path = String(def.path ?? def.url ?? '')
      const params = (Array.isArray(def.parameters) ? def.parameters : []) as Op['params']
      let pathNames = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).filter((n) => !SYNTHETIC.has(n.toLowerCase()))
      if (!pathNames.length) pathNames = params.filter((p) => p.in === 'path' && !SYNTHETIC.has(p.name.toLowerCase())).map((p) => p.name)
      out.push({ ds, op, method: String(def.method ?? '').toUpperCase(), path, norm: norm(op), params, pathNames })
    }
  }
  return (opsCache = out)
}

// ------------------------------------------------------------------ which data source is SharePoint?
const isSpApi = (s: unknown) => /sharepointonline/i.test(String(s ?? ''))
const mentionsSp = (v: any): boolean => { try { return isSpApi(JSON.stringify(v, (k, x) => (k === 'apis' ? undefined : x))?.slice(0, 4000)) } catch { return false } }
const looksLikeSpOp = (x: Op) => /^(createfile|getfilecontentbypath|getdatasets|httprequest|getfilemetadatabypath|getalltables|listfolder)$/.test(x.norm) && !/onedrive/i.test(x.ds)
/**
 * Candidate data-source names for SharePoint, best first. A plain `add-data-source` names it after the connector
 * ("sharepointonline"); the tabular form names it after the list ("Documents"); power.config.json knows the real names.
 */
const spCandidates: string[] = (() => {
  const out: string[] = []
  const add = (k: string) => { if (k && !out.includes(k)) out.push(k) }
  const keys = Object.keys(dataSourcesInfo)
  const withOps = new Set(allOps().filter(looksLikeSpOp).filter((x) => x.norm === 'createfile' || x.norm === 'httprequest' || x.norm === 'getfilecontentbypath').map((x) => x.ds))
  const notOther = (k: string) => !/office365|onedrive|outlook|teams|dataverse/i.test(k)
  keys.filter((k) => withOps.has(k) && notOther(k)).forEach(add)                 // 1. a schema that already holds the actions
  keys.filter((k) => /sharepoint/i.test(k)).forEach(add)                             // 2. named after the connector
  appConnections.filter((c) => isSpApi(c.api)).forEach((c) => c.names.forEach(add))  // 3. names from power.config.json
  keys.filter((k) => notOther(k) && mentionsSp(dataSourcesInfo[k])).forEach(add)     // 4. an entry that mentions the connector
  if (!out.length && appConnections.some((c) => isSpApi(c.api))) add('sharepointonline')   // 5. the connection exists, its name is unknown
  return out
})()
let spActive = 0
const spSet = new Set(spCandidates)

/**
 * The SharePoint connector's ACTIONS, as published in its API definition. `pac code add-data-source` does not always
 * write them into the generated schema (SharePoint is a "tabular" connector: sometimes only the list is described).
 * The SDK reads operation definitions from the object this app hands it, so the missing ones are added here; the
 * connection itself - the user's own - is the one already attached to the app. Reading and adding only.
 */
const P_CONN = { name: 'connectionId', in: 'path', required: true, type: 'string' }
const P_DS = { name: 'dataset', in: 'path', required: true, type: 'string' }
const pp = (name: string) => ({ name, in: 'path', required: true, type: 'string' })
const qq = (name: string, required = false, type = 'string') => ({ name, in: 'query', required, type })
const D = '/{connectionId}/datasets/{dataset}'
const BUILTIN_SP: Record<string, { path: string; method: string; parameters: any[] }> = {
  GetDataSets: { path: '/{connectionId}/datasets', method: 'GET', parameters: [P_CONN] },
  GetAllTables: { path: `${D}/alltables`, method: 'GET', parameters: [P_CONN, P_DS] },
  CreateFile: { path: `${D}/files`, method: 'POST', parameters: [P_CONN, P_DS, qq('folderPath', true), qq('name', true), qq('queryParametersSingleEncoded', false, 'boolean'), { name: 'body', in: 'body', required: true, type: 'string', format: 'binary' }] },
  GetFileContentByPath: { path: `${D}/GetFileContentByPath`, method: 'GET', parameters: [P_CONN, P_DS, qq('path', true), qq('inferContentType', false, 'boolean'), qq('queryParametersSingleEncoded', false, 'boolean')] },
  GetFileContent: { path: `${D}/files/{id}/content`, method: 'GET', parameters: [P_CONN, P_DS, pp('id'), qq('inferContentType', false, 'boolean')] },
  GetFileMetadataByPath: { path: `${D}/GetFileByPath`, method: 'GET', parameters: [P_CONN, P_DS, qq('path', true), qq('queryParametersSingleEncoded', false, 'boolean')] },
  GetFolderMetadataByPath: { path: `${D}/GetFolderByPath`, method: 'GET', parameters: [P_CONN, P_DS, qq('path', true), qq('queryParametersSingleEncoded', false, 'boolean')] },
  ListFolder: { path: `${D}/folders/{id}`, method: 'GET', parameters: [P_CONN, P_DS, pp('id')] },
  CreateSharingLink: { path: `${D}/tables/{table}/items/{id}/sharinglink`, method: 'POST', parameters: [P_CONN, P_DS, pp('table'), pp('id'), { name: 'permission', in: 'body', required: true, type: 'object' }] },
  HttpRequest: { path: `${D}/httprequest`, method: 'POST', parameters: [P_CONN, P_DS, { name: 'parameters', in: 'body', required: true, type: 'object' }] },
}

const spDs = (x: Op) => spSet.has(x.ds)
/** SharePoint operations: those of the active data source first, then the other candidates. */
const spOps = () => { const all = allOps().filter(spDs); const act = spCandidates[spActive]; return [...all.filter((x) => x.ds === act), ...all.filter((x) => x.ds !== act)] }
const o365users = (x: Op) => /office365users/i.test(x.ds)
const outlook = (x: Op) => /office365(?!users|groups)/i.test(x.ds) || (/outlook/i.test(x.ds) && !/users/i.test(x.ds))
const hasQ = (x: Op, name: RegExp) => x.params.some((p) => p.in === 'query' && name.test(p.name))

/** Discovery rules: operation id first, REST shape second. The first hit wins. Reading and adding only. */
export const OPS = {
  sites: () => { const o = spOps(); return pick(
    o.find((x) => /^getdatasets(v\d+)?$/.test(x.norm)),
    o.find((x) => x.method === 'GET' && /\/datasets$/i.test(bare(x.path)))) },
  libraries: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'getalltables'),
    o.find((x) => x.method === 'GET' && /\/datasets\/\{[^}/]+\}\/alltables$/i.test(bare(x.path))),
    o.find((x) => x.norm === 'gettables'),
    o.find((x) => x.method === 'GET' && /\/datasets\/\{[^}/]+\}\/tables$/i.test(bare(x.path)))) },
  createFile: () => { const o = spOps(); return pick(
    o.find((x) => /^createfile(v\d+)?$/.test(x.norm)),
    o.find((x) => x.method === 'POST' && /\/files$/i.test(bare(x.path)) && hasQ(x, /^folderpath$/i)),
    o.find((x) => x.method === 'POST' && /\/files$/i.test(bare(x.path)))) },
  getContentByPath: () => { const o = spOps(); return pick(
    o.find((x) => /^getfilecontentbypath(v\d+)?$/.test(x.norm)),
    o.find((x) => x.method === 'GET' && /\/GetFileContentByPath$/i.test(bare(x.path)))) },
  getContent: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'getfilecontent'),
    o.find((x) => x.method === 'GET' && /\/files\/\{[^}/]+\}\/content$/i.test(bare(x.path)))) },
  metaByPath: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'getfilemetadatabypath'),
    o.find((x) => x.method === 'GET' && /\/GetFileByPath$/i.test(bare(x.path)))) },
  folderByPath: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'getfoldermetadatabypath'),
    o.find((x) => x.method === 'GET' && /\/GetFolderByPath$/i.test(bare(x.path)))) },
  listFolder: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'listfolder'),
    o.find((x) => x.method === 'GET' && /\/folders\/\{[^}/]+\}$/i.test(bare(x.path)))) },
  sharingLink: () => { const o = spOps(); return pick(
    o.find((x) => x.norm === 'createsharinglink'),
    o.find((x) => x.method === 'POST' && /sharinglink$/i.test(bare(x.path)))) },
  httpRequest: () => { const o = spOps(); return pick(
    o.find((x) => /^(send)?httprequest(v\d+)?$/.test(x.norm)),
    o.find((x) => x.method === 'POST' && /\/httprequest$/i.test(bare(x.path)))) },
  myProfile: () => { const o = allOps().filter(o365users); return pick(
    o.find((x) => x.norm === 'myprofilev2'),
    o.find((x) => x.norm === 'myprofile'),
    o.find((x) => x.method === 'GET' && /\/(users\/me|v1\.0\/me)$/i.test(bare(x.path)))) },
  userPhoto: () => { const o = allOps().filter(o365users); return pick(
    o.find((x) => x.norm === 'userphotov2'),
    o.find((x) => x.norm === 'userphoto'),
    o.find((x) => x.method === 'GET' && /photo\/(\$value|value)$/i.test(bare(x.path)))) },
  calendarView: () => { const o = allOps().filter(outlook); return pick(
    o.find((x) => x.norm === 'geteventscalendarviewv3'),
    o.find((x) => x.norm === 'geteventscalendarviewv2'),
    o.find((x) => /^geteventscalendarview/.test(x.norm)),
    o.find((x) => x.method === 'GET' && /calendarview$/i.test(bare(x.path)))) },
  calendars: () => { const o = allOps().filter(outlook); return pick(
    o.find((x) => x.norm === 'calendargettablesv2'),
    o.find((x) => x.norm === 'calendargettables'),
    o.find((x) => x.method === 'GET' && /\/datasets\/calendars(\/v\d)?\/tables$/i.test(bare(x.path)))) },
  sendMail: () => { const o = allOps().filter(outlook); return pick(
    o.find((x) => x.norm === 'sendemailv2'),
    o.find((x) => x.method === 'POST' && /\/v2\/Mail$/i.test(bare(x.path)))) },
} as const
export type OpKey = keyof typeof OPS

export const OP_INFO: Record<OpKey, { label: string; connector: string; required: boolean }> = {
  createFile: { label: 'Save a recording, its details, notes and audit batches (CreateFile)', connector: 'SharePoint', required: true },
  getContentByPath: { label: 'Read a file by path (GetFileContentByPath)', connector: 'SharePoint', required: true },
  httpRequest: { label: 'List folders, create the library, helper files, retention label (Send an HTTP request to SharePoint)', connector: 'SharePoint', required: false },
  sites: { label: 'Sites you can use (GetDataSets)', connector: 'SharePoint', required: false },
  libraries: { label: 'Document libraries of a site (GetAllTables / GetTables)', connector: 'SharePoint', required: false },
  getContent: { label: 'Read a file by id (GetFileContent) - fallback', connector: 'SharePoint', required: false },
  metaByPath: { label: 'File properties by path (GetFileMetadataByPath) - fallback', connector: 'SharePoint', required: false },
  folderByPath: { label: 'Folder properties by path (GetFolderMetadataByPath) - fallback', connector: 'SharePoint', required: false },
  listFolder: { label: 'List a folder (ListFolder) - fallback', connector: 'SharePoint', required: false },
  sharingLink: { label: 'Create a sharing link (CreateSharingLink)', connector: 'SharePoint', required: false },
  myProfile: { label: 'Your name and email (MyProfile)', connector: 'Office 365 Users', required: false },
  userPhoto: { label: 'Your photo (UserPhoto)', connector: 'Office 365 Users', required: false },
  sendMail: { label: 'Email a link (SendEmailV2)', connector: 'Office 365 Outlook', required: false },
  calendarView: { label: "Today's meetings (GetEventsCalendarView)", connector: 'Office 365 Outlook', required: false },
  calendars: { label: 'Find the default calendar (CalendarGetTables)', connector: 'Office 365 Outlook', required: false },
}

export const bound = (k: OpKey): Op | null => OPS[k]()

// ------------------------------------------------------------------ SharePoint: generated, built-in, or not there
const SP_NEEDS: [OpKey, string][] = [['sites', 'GetDataSets'], ['libraries', 'GetAllTables'], ['createFile', 'CreateFile'], ['getContentByPath', 'GetFileContentByPath'], ['getContent', 'GetFileContent'],
  ['metaByPath', 'GetFileMetadataByPath'], ['folderByPath', 'GetFolderMetadataByPath'], ['listFolder', 'ListFolder'], ['sharingLink', 'CreateSharingLink'], ['httpRequest', 'HttpRequest']]
/** Operations the generated schema already had / the ones this file had to add. */
export const spGenerated: string[] = SP_NEEDS.filter(([k]) => OPS[k]()).map(([, n]) => n)
export const spInjected: string[] = []
const skipInject = import.meta.env.DEV && (devFake === 'nohttp' || /[?&]noinject=1/.test(location.search))
if (hasConnectors && spCandidates.length && !skipInject) {
  const missing = SP_NEEDS.filter(([k]) => !OPS[k]()).map(([, n]) => n)
  for (const key of spCandidates) {
    const cur = dataSourcesInfo[key]
    const entry: any = cur && typeof cur === 'object' ? cur : (dataSourcesInfo[key] = { tableId: '', apis: {} })
    if (!entry.apis || typeof entry.apis !== 'object' || Array.isArray(entry.apis)) entry.apis = {}
    // every candidate gets the full action set, so the app can move to another name if the host does not know the first
    for (const n of key === spCandidates[0] ? missing : Object.keys(BUILTIN_SP)) if (!entry.apis[n]) entry.apis[n] = JSON.parse(JSON.stringify(BUILTIN_SP[n]))
  }
  spInjected.push(...missing)
  opsCache = null
}
/**
 *  local     no connector in this build (npm run dev)                          -> Local mode, no banner
 *  generated the SharePoint actions came with the generated schema
 *  builtin   SharePoint is attached to the app, its actions were added by this file
 *  missing   other connectors are there, SharePoint is not                      -> banner, recordings stay on the device
 */
export type SpState = 'local' | 'generated' | 'builtin' | 'missing'
export const spState: SpState = !hasConnectors ? 'local' : !OPS.createFile() ? 'missing' : spInjected.includes('CreateFile') ? 'builtin' : 'generated'
/** Set when the Power Apps host says it has no SharePoint connection under any of the names this build knows. */
export const connectorProblem = createStore<{ unusable: boolean; detail: string }>({ unusable: false, detail: '' })
/** True when SharePoint was meant to be part of this app but cannot be used ("missing" at load, or the host refused every data-source name). */
export const spBroken = () => spState === 'missing' || connectorProblem.get().unusable
export const useSpBroken = () => { useStore(connectorProblem); return spBroken() }
export const spSummary = () => ({ state: spState, candidates: [...spCandidates], active: spCandidates[spActive] ?? '', generated: spGenerated, added: spInjected, connections: appConnections, schemaFiles })
log(`connectors: data sources [${dataSourceNames.join(', ') || 'none'}]; power.config.json connections [${appConnections.map((c) => `${c.api}${c.names.length ? `=${c.names.join('|')}` : ''}`).join(', ') || 'none'}]; schema files [${schemaFiles.join(', ') || 'none'}]`)
log(`connectors: SharePoint ${spState}${spCandidates.length ? ` as "${spCandidates.join('" / "')}"` : ''}; from the schema [${spGenerated.join(', ') || 'none'}]; added by the app [${spInjected.join(', ') || 'none'}]`)
for (const r of rawSchema) log(`connectors: schema "${r.key}" {${r.fields.join(', ')}} ops: ${r.ops.length ? r.ops.map((o) => o.split(' ')[0]).join(', ') : 'NONE'}`)
const NO_REFERENCE = /CONNECTION_REFERENCE_NOT_FOUND|CONNECTION_NOT_FOUND|connection reference not found|data source not found|unable to find data source/i

/**
 * File uploads: make sure the SDK sends raw bytes (see binaryfix.ts for the SDK lines this relies on).
 * Runs once at module load, i.e. before the first getClient() / executeAsync().
 * DEV ONLY: `?fakecloud=1&nobinfix=1` skips it, which stores the base64 text instead of the bytes.
 */
const skipBinaryFix = import.meta.env.DEV && /[?&]nobinfix=1/.test(location.search)
export const binaryFixes: BinaryFix[] = []
if (!skipBinaryFix) {
  for (const k of ['createFile'] as const) {
    const o = OPS[k]()
    const f = o ? ensureBinaryBody(dataSourcesInfo, o.ds, o.op) : null
    if (f) { binaryFixes.push(f); log(`upload: ${describeFix(f)}`) }
  }
  opsCache = null     // parameter lists may have been created
}
/**
 * File downloads: the content-reading operations must not declare a response type, or the SDK refuses a video that
 * comes back as video/mp4 / video/webm ("InvalidResponse") - see binaryfix.ts. "Send an HTTP request" gets a copy
 * without a response type that is only used to read file bytes.
 */
export const rawReads: string[] = []
for (const key of spCandidates) {
  const apis = dataSourcesInfo[key]?.apis
  if (!apis || typeof apis !== 'object' || Array.isArray(apis)) continue
  for (const [name, def] of Object.entries<any>(apis)) {
    if (name.endsWith(RAW_SUFFIX)) continue
    const p = bare(String(def?.path ?? '')), n = norm(name)
    if (/\/GetFileContentByPath$/i.test(p) || /\/files\/\{[^}]+\}\/content$/i.test(p) || /^getfilecontent(bypath)?(v\d+)?$/.test(n)) {
      if (ensureRawResponse(dataSourcesInfo, key, name)?.patched) rawReads.push(`${key}.${name}`)
    } else if (/httprequest$/.test(n) && String(def?.method ?? '').toUpperCase() === 'POST') cloneRawOperation(dataSourcesInfo, key, name, name + RAW_SUFFIX)
  }
}
if (rawReads.length) log(`download: removed the declared response type from ${rawReads.join(', ')} so that file bytes come back unparsed`)
/** The copy of `o` that returns bytes unparsed (the operation itself when there is no copy). */
export const rawOp = (o: Op): Op => (dataSourcesInfo[o.ds]?.apis?.[o.op + RAW_SUFFIX] ? { ...o, op: o.op + RAW_SUFFIX } : o)
/** One line for Diagnostics: how file content comes back from the connector. */
export const downloadMechanism = (): string => (!hasConnectors ? 'n/a (Local mode)'
  : `GetFileContentByPath, then GetFileContent by id, then "Send an HTTP request" ($value); every response shape is decoded (bytes, byte string, base64, {$content})${rawReads.length ? `; declared response type removed from ${rawReads.join(', ')}` : ''}`)
/** One line for Diagnostics: how file bodies reach the connector. */
export function uploadMechanism(): string {
  if (!hasConnectors) return 'n/a (Local mode)'
  if (skipBinaryFix) return 'DEV: binary fix disabled (?nobinfix=1) - bodies go out as JSON text'
  if (!binaryFixes.length) return 'CreateFile is not bound'
  return `raw bytes (application/octet-stream): base64 string + body parameter format "binary", decoded by the SDK. ${binaryFixes.map(describeFix).join('; ')}`
}
export const need = (k: OpKey): Op => {
  const o = OPS[k]()
  if (!o) throw new Error(`Connector operation "${k}" is not available - add ${OP_INFO[k].connector} by re-running Deploy.cmd (see Diagnostics).`)
  return o
}

/** HTTP status carried on errors so callers can react to 400 / 404 / 409. */
export class ConnectorError extends Error {
  status?: number
  constructor(message: string, status?: number) { super(message); this.status = status }
}

// One SDK client for the whole session.
let cachedClient: ReturnType<typeof getClient> | null = null
const sdk = () => (cachedClient ??= getClient(dataSourcesInfo as any))
/** For services/orgconfig.ts (Dataverse environment variables): the same client and the same schema. */
export const sdkClient = () => sdk()
export const schemaInfo = (): Record<string, any> => dataSourcesInfo

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new ConnectorError(`${what} timed out after ${Math.round(ms / 1000)} s - the Power Apps host did not answer. If you opened the app in its own window, cloud storage only works inside Power Apps.`)), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })

const preview = (v: unknown) => {
  if (typeof v === 'string') return v.length > 80 ? `${v.slice(0, 40)}… (${v.length} chars)` : v
  if (v && typeof v === 'object') { const s = JSON.stringify(v); return s.length > 160 ? `${s.slice(0, 120)}… (${s.length} chars)` : s }
  return String(v)
}

export interface CallArgs {
  params?: Record<string, unknown>      // path and query values, matched to the declared parameters by name (case-insensitive)
  body?: unknown
  timeoutMs?: number
}

/** Every connector operation the app has called in this session (Diagnostics + the write-once test). */
export const calledOps = new Set<string>()

export async function call(o: Op, args: CallArgs = {}): Promise<any> {
  const { params: given = {}, body, timeoutMs = 45_000 } = args
  // Write-once: an operation that updates or removes content is never sent, whatever asked for it.
  if (FORBIDDEN_OPERATION.test(o.op) || !['GET', 'POST'].includes(o.method)) throw new ConnectorError(`${o.op} (${o.method}) changes or removes content - this app only reads and adds.`)
  const params: Record<string, unknown> = {}
  const lower = Object.fromEntries(Object.entries(given).map(([k, v]) => [k.toLowerCase(), v]))
  const declared = o.params.filter((p) => p.in !== 'body' && !SYNTHETIC.has(p.name.toLowerCase()))
  if (declared.length) {
    for (const p of declared) { const v = lower[p.name.toLowerCase()]; if (v !== undefined) params[p.name] = v }
    if (lower.dataset !== undefined) params.dataset = lower.dataset       // handled by the SDK itself (see the header comment)
    // a schema that calls the site parameter something else (datasetName, site, siteAddress)
    if (lower.dataset !== undefined) for (const p of declared) if (p.in === 'path' && /^(datasetname|site|siteaddress|siteurl)$/i.test(p.name)) params[p.name] = lower.dataset
  } else Object.assign(params, given)   // schema without parameter metadata: send what we have
  const bodyParam = o.params.find((p) => p.in === 'body')
  if (body !== undefined) params[bodyParam?.name ?? 'body'] = body
  calledOps.add(`${o.ds}.${o.op}`)

  const t0 = Date.now()
  log(`→ ${o.ds}.${o.op} ${JSON.stringify(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, preview(v)])))}`)
  let res: any
  try {
    const exec = import.meta.env.DEV && fakeCloud
      ? fakeExecute(fakeCloud, o.op, params, o.params.find((p) => p.in === 'body'), o.ds, dataSourcesInfo[o.ds]?.apis?.[o.op]?.responseInfo)
      : (sdk().executeAsync({ connectorOperation: { tableName: o.ds, operationName: o.op, parameters: params } } as any) as Promise<any>)
    res = await withTimeout(exec, timeoutMs, o.op)
  } catch (e) {
    log(`← ${o.op} THREW in ${Date.now() - t0} ms – ${String((e as Error)?.message ?? e).slice(0, 220)}`)
    throw e instanceof ConnectorError ? e : new ConnectorError(String((e as Error)?.message ?? e))
  }
  log(`← ${o.op} ${res?.success ? 'OK' : 'FAILED'} in ${Date.now() - t0} ms${res?.success ? '' : ' – ' + String(res?.error?.message ?? res?.error ?? '').slice(0, 220)}`)
  // The host does not know a SharePoint connection under this data-source name: try the next name this build knows.
  if (!res?.success && spSet.has(o.ds) && NO_REFERENCE.test(`${res?.error?.code ?? ''} ${res?.error?.message ?? (typeof res?.error === 'string' ? res.error : JSON.stringify(res?.error ?? ''))}`)) {
    if (o.ds === spCandidates[spActive] && spActive < spCandidates.length - 1) {
      spActive++; opsCache = null
      log(`connectors: the host has no connection named "${o.ds}" - trying "${spCandidates[spActive]}"`)
    }
    const next = o.ds !== spCandidates[spActive] ? allOps().find((x) => x.ds === spCandidates[spActive] && x.op === o.op) : undefined
    if (next) return call(next, args)
    connectorProblem.set({ unusable: true, detail: `The Power Apps host has no SharePoint connection for this app under ${spCandidates.map((c) => `"${c}"`).join(' / ')}.` })
    log('connectors: SharePoint is not usable - no data source of this app is bound to a SharePoint connection')
  }
  if (!res?.success) {
    const e = res?.error
    const rawMsg: string = e?.message ?? (typeof e === 'string' ? e : JSON.stringify(e ?? 'Connector call failed'))
    let st: number | undefined = Number(e?.status ?? e?.statusCode ?? res?.status) || undefined
    if (!st) { const m = /\b(?:status(?:\s*code)?|HTTP)\D{0,4}(\d{3})\b/i.exec(rawMsg); if (m) st = Number(m[1]) }
    // The message is often a JSON document ({"error":{"message":..., "innerError": "<the real reason>"}}): surface both parts.
    let pretty = rawMsg
    try {
      const start = rawMsg.indexOf('{'); const end = rawMsg.lastIndexOf('}')
      if (start >= 0 && end > start) {
        const j = JSON.parse(rawMsg.slice(start, end + 1))
        const er = j?.error ?? j
        const inner = typeof er?.innerError === 'string' ? er.innerError : er?.innerError?.message
        pretty = [er?.message ?? j?.message, inner].filter(Boolean).join(' — ') || rawMsg
        if (!st && Number(j?.status ?? er?.status)) st = Number(j?.status ?? er?.status)
      }
    } catch { /* not JSON */ }
    console.warn('connector error', o.op, st, rawMsg.slice(0, 600))
    throw new ConnectorError(`${st ? `HTTP ${st}: ` : ''}${pretty}`.slice(0, 500), st)
  }
  return res.data
}

/** Per-operation binding summary for the Diagnostics page. */
export function opBindings(): { key: OpKey; label: string; connector: string; required: boolean; bound: string | null }[] {
  return (Object.keys(OPS) as OpKey[]).map((key) => {
    const o = OPS[key]()
    const builtin = !!o && spSet.has(o.ds) && spInjected.includes(o.op)
    return { key, ...OP_INFO[key], bound: o ? `${o.ds}.${o.op}  [${o.method} ${o.path}]${builtin ? '  (definition added by the app)' : ''}` : null }
  })
}
