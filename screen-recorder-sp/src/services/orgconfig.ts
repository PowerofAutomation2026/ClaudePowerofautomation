/**
 * ONE storage setting for the whole organisation, kept in Dataverse as environment variables - nothing is hard-coded:
 *   vr_ScreenRecorderSiteUrl          SharePoint site that holds the recordings
 *   vr_ScreenRecorderLibrary          document library (default "Screen Recordings")
 *   vr_ScreenRecorderRetentionLabel   optional Purview retention label
 * They travel with the solution: the import dialog of the Power Platform asks for the values, or an administrator
 * enters the site once in this app (Admin setup). Everybody else only reads them and is never asked.
 *
 * Read order: current value -> default value -> (location.ts: packaged storage.json, for development) -> not configured.
 *
 * This is the ONLY file that writes through the SDK's table API, and only to the two environment-variable tables.
 * It never touches a recording (tests/unit.mjs enforces both).
 */
import { fakeCloud, fakeDv } from '../lib/dev'
import { log } from '../lib/oplog'
import { cleanLibraryName, cleanSiteUrl } from '../lib/spUrl'
import { createStore } from '../lib/store'
import { schemaInfo, sdkClient } from './connector'

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ENV_VARS = { site: 'vr_ScreenRecorderSiteUrl', library: 'vr_ScreenRecorderLibrary', label: 'vr_ScreenRecorderRetentionLabel' } as const
const DISPLAY: Record<string, [string, string]> = {
  [ENV_VARS.site]: ['Screen Recorder - SharePoint site', 'Address of the SharePoint site where Screen Recorder saves recordings for everyone.'],
  [ENV_VARS.library]: ['Screen Recorder - library', 'Document library on that site. Default: Screen Recordings.'],
  [ENV_VARS.label]: ['Screen Recorder - retention label', 'Optional Purview retention label applied to each recording.'],
}
export const DEFAULT_LIBRARY = 'Screen Recordings'
export interface OrgConfig { site: string; library: string; label: string }
export interface OrgState {
  status: 'off' | 'checking' | 'configured' | 'unconfigured' | 'unavailable'   // off = no SharePoint in this app; unavailable = no central store -> everyone chooses for themselves
  cfg: OrgConfig | null
  source: string            // where the site came from, for Diagnostics
  admin: boolean | null     // may this user write the setting? null = not known (the write is simply attempted)
  definitions: string[]     // variable definitions that exist
  detail: string
}
export const orgStore = createStore<OrgState>({ status: 'off', cfg: null, source: '', admin: null, definitions: [], detail: '' })
const set = (p: Partial<OrgState>) => orgStore.set((s) => ({ ...s, ...p }))
const errText = (e: unknown) => String((e as Error)?.message ?? e)

type Table = 'def' | 'val' | 'role'
const TABLES: Record<Table, { pk: string; set: string; logical: string; names: RegExp }> = {
  def: { pk: 'environmentvariabledefinitionid', set: 'environmentvariabledefinitions', logical: 'environmentvariabledefinition', names: /environment\s*_?variable\s*_?definitions?/i },
  val: { pk: 'environmentvariablevalueid', set: 'environmentvariablevalues', logical: 'environmentvariablevalue', names: /environment\s*_?variable\s*_?values?/i },
  role: { pk: 'roleid', set: 'roles', logical: 'role', names: /^(security\s*_?)?roles?$/i },
}
/** pac names Dataverse data sources after the table's display name, so they are recognised by what they are. */
function tableKey(t: Table): string | null {
  const d = TABLES[t]
  const entries = Object.entries<any>(schemaInfo())
  const hit = entries.find(([, i]) => i?.primaryKey === d.pk) ?? entries.find(([, i]) => i?.entitySetName === d.set || i?.logicalName === d.logical) ?? entries.find(([k]) => d.names.test(k))
  return hit?.[0] ?? null
}
const fake = import.meta.env.DEV && fakeCloud && fakeDv ? fakeDv : null
export const dvTables = (): Record<Table, string | null> => (fake ? { def: 'environmentvariabledefinitions (dev fake)', val: 'environmentvariablevalues (dev fake)', role: fake === 'norole' ? null : 'roles (dev fake)' } : { def: tableKey('def'), val: tableKey('val'), role: tableKey('role') })
/** True when this app can read the organisation-wide setting at all. */
export const dvAvailable = (): boolean => { const t = dvTables(); return !!t.def && !!t.val }

export class OrgPermissionError extends Error {}
const denied = (m: string) => /\b403\b|privilege|permission|not authori[sz]ed|access is denied|forbidden|prv[A-Z]/i.test(m)
async function fakeCall(body: Record<string, unknown>): Promise<any> {
  const r = await (await fetch('/__fakecloud', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dvMode: fake, ...body }) })).json()
  if (!r.success) throw new Error(r.error?.message ?? 'Dataverse call failed')
  return r.data
}
async function list(t: Table, filter: string, select: string[]): Promise<any[]> {
  if (fake) return fakeCall({ dv: 'list', table: t, filter })
  const key = tableKey(t)
  if (!key) throw new Error(`The Dataverse table ${TABLES[t].logical} is not part of this app`)
  const r: any = await sdkClient().retrieveMultipleRecordsAsync<any>(key, { filter, select, top: 50 } as any)
  if (!r?.success) throw new Error(r?.error?.message ?? `Dataverse query failed (${TABLES[t].logical})`)
  return Array.isArray(r.data) ? r.data : (r.data?.value ?? [])
}
/** The two writes this app can make outside SharePoint: an environment-variable definition and its value. */
async function writeRow(t: 'def' | 'val', id: string | null, row: Record<string, unknown>): Promise<void> {
  try {
    if (fake) { await fakeCall({ dv: id ? 'update' : 'create', table: t, id, record: row }); return }
    const key = tableKey(t)
    if (!key) throw new Error(`The Dataverse table ${TABLES[t].logical} is not part of this app`)
    const r: any = id ? await sdkClient().updateRecordAsync<any, any>(key, id, row) : await sdkClient().createRecordAsync<any, any>(key, row)
    if (!r?.success) throw new Error(r?.error?.message ?? `Dataverse write failed (${TABLES[t].logical})`)
  } catch (e) {
    const m = errText(e)
    if (denied(m)) throw new OrgPermissionError(m)
    throw e
  }
}

interface Row { defId: string; schema: string; def: string; valId: string; value: string }
const NAMES = Object.values(ENV_VARS) as string[]
async function readRows(): Promise<Row[]> {
  const defs = (await list('def', NAMES.map((n) => `schemaname eq '${n}'`).join(' or '), ['environmentvariabledefinitionid', 'schemaname', 'defaultvalue']))
    .filter((d) => NAMES.some((n) => n.toLowerCase() === String(d.schemaname ?? '').toLowerCase()))
  if (!defs.length) return []
  const vals = await list('val', defs.map((d) => `_environmentvariabledefinitionid_value eq ${d.environmentvariabledefinitionid}`).join(' or '), ['environmentvariablevalueid', 'value', '_environmentvariabledefinitionid_value'])
  return defs.map((d) => {
    const v = vals.find((x) => String(x._environmentvariabledefinitionid_value ?? '').toLowerCase() === String(d.environmentvariabledefinitionid).toLowerCase())
    return { defId: String(d.environmentvariabledefinitionid), schema: NAMES.find((n) => n.toLowerCase() === String(d.schemaname).toLowerCase())!, def: String(d.defaultvalue ?? '').trim(), valId: v ? String(v.environmentvariablevalueid) : '', value: String(v?.value ?? '').trim() }
  })
}
/** System Administrator / System Customizer (directly assigned). null when it cannot be told - the write is then simply tried. */
async function isAdmin(aadId: string): Promise<boolean | null> {
  if (!dvTables().role || (!fake && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(aadId))) return null
  try {
    const roles = await list('role', `systemuserroles_association/any(u:u/azureactivedirectoryobjectid eq ${aadId})`, ['name'])
    return roles.some((r) => /^system (administrator|customizer)$/i.test(String(r.name ?? '').trim()))
  } catch (e) { log(`org setup: roles could not be read (${errText(e).slice(0, 120)}) - admin rights unknown`); return null }
}

let loading: Promise<OrgState> | null = null
/** Reads the organisation-wide setting. Once per app start (cached for the session); `force` re-reads. */
export function loadOrgConfig(cloud: boolean, aadId: string, force = false): Promise<OrgState> {
  if (loading && !force) return loading
  loading = (async () => {
    if (!cloud) { set({ status: 'off', cfg: null, source: '', detail: 'no SharePoint in this app' }); return orgStore.get() }
    if (!dvAvailable()) {
      set({ status: 'unavailable', cfg: null, source: '', admin: null, detail: 'the Dataverse environment-variable tables are not part of this app (deploy script: add-data-source -a dataverse)' })
      log(`org setup: ${orgStore.get().detail} - everyone chooses where to save`)
      return orgStore.get()
    }
    set({ status: 'checking' })
    try {
      const [rows, admin] = await Promise.all([readRows(), isAdmin(aadId)])
      const row = (n: string) => rows.find((r) => r.schema === n)
      const pick = (n: string): [string, string] => { const r = row(n); return r?.value ? [r.value, 'environment variable value'] : r?.def ? [r.def, 'environment variable default value'] : ['', ''] }
      const [siteRaw, src] = pick(ENV_VARS.site)
      const site = cleanSiteUrl(siteRaw)
      const cfg: OrgConfig = { site, library: cleanLibraryName(pick(ENV_VARS.library)[0]) || DEFAULT_LIBRARY, label: pick(ENV_VARS.label)[0].slice(0, 120) }
      const definitions = rows.map((r) => r.schema)
      if (site) set({ status: 'configured', cfg, source: `${src} (${ENV_VARS.site})`, admin, definitions, detail: `${site} > ${cfg.library}` })
      else set({ status: 'unconfigured', cfg, source: '', admin, definitions, detail: siteRaw ? `the value "${siteRaw.slice(0, 80)}" is not a SharePoint site address` : definitions.includes(ENV_VARS.site) ? 'the environment variable has no value yet' : 'the environment variables do not exist yet (the app was not imported with its solution) - the admin setup creates them' })
      log(`org setup: ${orgStore.get().status} - ${orgStore.get().detail}; admin: ${admin === null ? 'unknown' : admin}`)
    } catch (e) {
      set({ status: 'unavailable', cfg: null, source: '', detail: `the environment variables could not be read: ${errText(e).slice(0, 200)}` })
      log(`org setup: ${orgStore.get().detail} - everyone chooses where to save`)
    }
    return orgStore.get()
  })()
  return loading
}

/** Admin setup: writes the setting for everyone. Creates a missing definition, then creates or changes its value. */
export async function saveOrgConfig(next: OrgConfig): Promise<() => void> {
  const site = cleanSiteUrl(next.site)
  if (!site) throw new Error('That is not a SharePoint site address.')
  const want: [string, string][] = [[ENV_VARS.site, site], [ENV_VARS.library, cleanLibraryName(next.library) || DEFAULT_LIBRARY], [ENV_VARS.label, next.label.trim().slice(0, 120)]]
  let rows = await readRows()
  const missing = want.filter(([n, v]) => !rows.some((r) => r.schema === n) && (v || n !== ENV_VARS.label))
  for (const [n] of missing) {
    await writeRow('def', null, { schemaname: n, displayname: DISPLAY[n][0], description: DISPLAY[n][1], type: 100000000, ...(n === ENV_VARS.library ? { defaultvalue: DEFAULT_LIBRARY } : {}) })
    log(`org setup: created the environment variable ${n}`)
  }
  if (missing.length) rows = await readRows()
  for (const [n, v] of want) {
    const r = rows.find((x) => x.schema === n)
    if (!r) { if (v || n !== ENV_VARS.label) throw new Error(`The environment variable ${n} could not be created.`); continue }
    if (r.value === v || (!r.valId && !v)) continue
    if (r.valId) await writeRow('val', r.valId, { value: v })
    else await writeRow('val', null, { value: v, 'EnvironmentVariableDefinitionId@odata.bind': `/environmentvariabledefinitions(${r.defId})` })
    log(`org setup: ${n} = "${v}"`)
  }
  // The caller applies this together with the new location, so that the UI never sees a half-updated state.
  return () => {
    set({ status: 'configured', cfg: { site, library: want[1][1], label: want[2][1] }, source: `environment variable value (${ENV_VARS.site})`, admin: true, definitions: NAMES.filter((n) => rows.some((r) => r.schema === n)), detail: `${site} > ${want[1][1]}` })
    loading = Promise.resolve(orgStore.get())
  }
}
