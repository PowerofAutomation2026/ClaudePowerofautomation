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
 * Without the generated file (plain `npm run dev`) nothing is bound and the app runs in Local mode.
 */
import { getClient } from '@microsoft/power-apps/data'
import { fakeCloud } from '../lib/dev'
import { log } from '../lib/oplog'
import { FORBIDDEN_OPERATION } from '../lib/spguard'
import { describeFix, ensureBinaryBody, type BinaryFix } from './binaryfix'
import { fakeExecute, fakeInfo } from './fakecloud'

/* eslint-disable @typescript-eslint/no-explicit-any */
const infoModules = import.meta.glob('../../.power/schemas/appschemas/dataSourcesInfo.ts', { eager: true }) as Record<string, any>

function loadInfo(): Record<string, any> {
  const mod = Object.values(infoModules)[0]
  if (!mod) return {}
  if (mod.dataSourcesInfo) return mod.dataSourcesInfo
  if (mod.default && typeof mod.default === 'object') return mod.default.dataSourcesInfo ?? mod.default
  const firstObj = Object.values(mod).find((v) => v && typeof v === 'object')
  return (firstObj as any) ?? {}
}
const dataSourcesInfo = import.meta.env.DEV && fakeCloud ? fakeInfo(fakeCloud) : loadInfo()

/** True once `pac code add-data-source` has generated connector services (i.e. a deployed build). */
export const hasConnectors = Object.keys(dataSourcesInfo).length > 0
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

let opsCache: Op[] | null = null
function allOps(): Op[] {
  if (opsCache) return opsCache
  const out: Op[] = []
  for (const [ds, info] of Object.entries<any>(dataSourcesInfo)) {
    for (const [op, def] of Object.entries<any>(info?.apis ?? {})) {
      const path = String(def.path ?? '')
      const params = (def.parameters ?? []) as Op['params']
      let pathNames = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).filter((n) => !SYNTHETIC.has(n.toLowerCase()))
      if (!pathNames.length) pathNames = params.filter((p) => p.in === 'path' && !SYNTHETIC.has(p.name.toLowerCase())).map((p) => p.name)
      out.push({ ds, op, method: String(def.method ?? '').toUpperCase(), path, norm: norm(op), params, pathNames })
    }
  }
  return (opsCache = out)
}

const sp = (x: Op) => /sharepoint/i.test(x.ds)
const o365users = (x: Op) => /office365users/i.test(x.ds)
const outlook = (x: Op) => /office365(?!users|groups)/i.test(x.ds)
const hasQ = (x: Op, name: RegExp) => x.params.some((p) => p.in === 'query' && name.test(p.name))

/** Discovery rules: operation id first, REST shape second. The first hit wins. Reading and adding only. */
export const OPS = {
  sites: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getdatasets'),
    o.find((x) => x.method === 'GET' && /\/datasets$/i.test(bare(x.path)))) },
  libraries: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getalltables'),
    o.find((x) => x.method === 'GET' && /\/datasets\/\{[^}/]+\}\/alltables$/i.test(bare(x.path))),
    o.find((x) => x.norm === 'gettables'),
    o.find((x) => x.method === 'GET' && /\/datasets\/\{[^}/]+\}\/tables$/i.test(bare(x.path)))) },
  createFile: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'createfile'),
    o.find((x) => x.method === 'POST' && /\/files$/i.test(bare(x.path)) && hasQ(x, /^folderpath$/i)),
    o.find((x) => x.method === 'POST' && /\/files$/i.test(bare(x.path)))) },
  getContentByPath: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getfilecontentbypath'),
    o.find((x) => x.method === 'GET' && /\/GetFileContentByPath$/i.test(bare(x.path)))) },
  getContent: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getfilecontent'),
    o.find((x) => x.method === 'GET' && /\/files\/\{[^}/]+\}\/content$/i.test(bare(x.path)))) },
  metaByPath: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getfilemetadatabypath'),
    o.find((x) => x.method === 'GET' && /\/GetFileByPath$/i.test(bare(x.path)))) },
  folderByPath: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'getfoldermetadatabypath'),
    o.find((x) => x.method === 'GET' && /\/GetFolderByPath$/i.test(bare(x.path)))) },
  listFolder: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'listfolder'),
    o.find((x) => x.method === 'GET' && /\/folders\/\{[^}/]+\}$/i.test(bare(x.path)))) },
  sharingLink: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'createsharinglink'),
    o.find((x) => x.method === 'POST' && /sharinglink$/i.test(bare(x.path)))) },
  httpRequest: () => { const o = allOps().filter(sp); return pick(
    o.find((x) => x.norm === 'httprequest'),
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
  } else Object.assign(params, given)   // schema without parameter metadata: send what we have
  const bodyParam = o.params.find((p) => p.in === 'body')
  if (body !== undefined) params[bodyParam?.name ?? 'body'] = body
  calledOps.add(`${o.ds}.${o.op}`)

  const t0 = Date.now()
  log(`→ ${o.ds}.${o.op} ${JSON.stringify(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, preview(v)])))}`)
  let res: any
  try {
    const exec = import.meta.env.DEV && fakeCloud
      ? fakeExecute(fakeCloud, o.op, params, o.params.find((p) => p.in === 'body'))
      : (sdk().executeAsync({ connectorOperation: { tableName: o.ds, operationName: o.op, parameters: params } } as any) as Promise<any>)
    res = await withTimeout(exec, timeoutMs, o.op)
  } catch (e) {
    log(`← ${o.op} THREW in ${Date.now() - t0} ms – ${String((e as Error)?.message ?? e).slice(0, 220)}`)
    throw e instanceof ConnectorError ? e : new ConnectorError(String((e as Error)?.message ?? e))
  }
  log(`← ${o.op} ${res?.success ? 'OK' : 'FAILED'} in ${Date.now() - t0} ms${res?.success ? '' : ' – ' + String(res?.error?.message ?? res?.error ?? '').slice(0, 220)}`)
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
    return { key, ...OP_INFO[key], bound: o ? `${o.ds}.${o.op}  [${o.method} ${o.path}]` : null }
  })
}
