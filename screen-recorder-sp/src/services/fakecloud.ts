/**
 * DEV ONLY - a "fake SharePoint" for testing without a tenant (`npm run dev`, then open `/?fakecloud=1`).
 * The schema below mimics what `pac code add-data-source` generates for the SharePoint connector, so operation
 * discovery, parameter building, binary bodies and response decoding run through the same code as in production.
 * Sites, libraries and files live in the memory of the Vite dev server (see vite.config.ts) and are shared by all
 * dev users - exactly like a real site. Never reachable in a production build.
 *
 * Variants: `?fakecloud=1` (default), `nohttp` (no "Send an HTTP request to SharePoint"), `noowner` (nobody may
 * create a library), `strictfolders` (CreateFile does not create folders), `nolabel` (the retention label is refused).
 * The schema also lists the connector's update / delete actions: the app must never call them, and the fake server
 * records every attempt as a violation.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const q = (name: string, required = false) => ({ name, in: 'query', required, type: 'string' })
const pth = (name: string) => ({ name, in: 'path', required: true, type: 'string' })
const conn = pth('connectionId'), ds = pth('dataset'), id = pth('id')
// Like the schema seen in the field, the body parameter carries NO `format: 'binary'`; connector.ts adds it.
const bin = () => ({ name: 'body', in: 'body', required: true, type: 'string' })
const obj = (name: string) => ({ name, in: 'body', required: true, type: 'object' })
const P = '/{connectionId}/datasets/{dataset}'

export function fakeInfo(variant: string): Record<string, any> {
  const apis: Record<string, any> = {
    GetDataSets: { path: '/{connectionId}/datasets', method: 'GET', parameters: [conn] },
    GetAllTables: { path: `${P}/alltables`, method: 'GET', parameters: [conn, ds] },
    CreateFile: { path: `${P}/files`, method: 'POST', parameters: [conn, ds, q('folderPath', true), q('name', true), q('queryParametersSingleEncoded'), bin()] },
    GetFileContentByPath: { path: `${P}/GetFileContentByPath`, method: 'GET', parameters: [conn, ds, q('path', true), q('inferContentType'), q('queryParametersSingleEncoded')] },
    GetFileContent: { path: `${P}/files/{id}/content`, method: 'GET', parameters: [conn, ds, id, q('inferContentType')] },
    GetFileMetadataByPath: { path: `${P}/GetFileByPath`, method: 'GET', parameters: [conn, ds, q('path', true), q('queryParametersSingleEncoded')] },
    GetFolderMetadataByPath: { path: `${P}/GetFolderByPath`, method: 'GET', parameters: [conn, ds, q('path', true), q('queryParametersSingleEncoded')] },
    ListFolder: { path: `${P}/folders/{id}`, method: 'GET', parameters: [conn, ds, id] },
    CreateSharingLink: { path: `${P}/tables/{table}/items/{id}/sharinglink`, method: 'POST', parameters: [conn, ds, pth('table'), id, obj('permission')] },
    HttpRequest: { path: `${P}/httprequest`, method: 'POST', parameters: [conn, ds, obj('parameters')] },
    // Present in the real connector. The app must never call these.
    UpdateFile: { path: `${P}/files/{id}`, method: 'PUT', parameters: [conn, ds, id, bin()] },
    DeleteFile: { path: `${P}/files/{id}`, method: 'DELETE', parameters: [conn, ds, id] },
    MoveFileAsync: { path: `${P}/moveFileAsync`, method: 'POST', parameters: [conn, ds, obj('parameters')] },
    DeleteItem: { path: `${P}/tables/{table}/items/{id}`, method: 'DELETE', parameters: [conn, ds, pth('table'), id] },
    PatchFileItem: { path: `${P}/tables/{table}/items/{id}/patchfileitem`, method: 'PATCH', parameters: [conn, ds, pth('table'), id, obj('item')] },
  }
  if (variant === 'nohttp') delete apis.HttpRequest
  // `respinfo`: the generated schema declares response types - the SDK then refuses a video/mp4 answer (connector.ts removes them for reads)
  if (variant === 'respinfo') for (const n of ['GetFileContentByPath', 'GetFileContent', 'HttpRequest']) apis[n].responseInfo = { 200: { type: n === 'HttpRequest' ? 'object' : 'string', format: 'binary' }, default: { type: 'object' } }
  // ---- shapes a real `add-data-source` may produce (see connector.ts) ----
  let spEntry: Record<string, any> = { sharepointonline: { apis } }
  if (variant === 'noapis') spEntry = { sharepointonline: { tableId: '', version: '', apis: {} } }                      // connector entry without actions
  if (variant === 'tabular') spEntry = { Documents: { tableId: '5b2f1c1e-0000-4000-8000-000000000001', version: 'v2', primaryKey: 'ID', dataSourceType: 'Connector', apis: {} } }   // list only
  if (variant === 'tabularnocfg') spEntry = { Documents: { tableId: 'x', version: 'v2', primaryKey: 'ID', dataSourceType: 'Connector', apiId: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', apis: {} } }
  if (variant === 'unknownname' || variant === 'nosp') spEntry = {}                                                          // nothing generated for SharePoint
  if (variant === 'altshape') {                                                                                             // other ids, v2 paths, another name for the site parameter
    const ren = (o: any) => ({ ...o, path: String(o.path).replace('/{connectionId}/datasets/{dataset}', '/{connectionId}/v2/datasets/{datasetName}'), parameters: o.parameters.map((p: any) => (p.name === 'dataset' ? { ...p, name: 'datasetName' } : p)) })
    spEntry = { SharePoint: { apis: { GetDataSetsV2: apis.GetDataSets, GetAllTables: ren(apis.GetAllTables), CreateFile_V2: ren(apis.CreateFile), GetFileContentByPathV2: ren(apis.GetFileContentByPath), GetFileContent: ren(apis.GetFileContent),
      GetFileMetadataByPath: ren(apis.GetFileMetadataByPath), GetFolderMetadataByPath: ren(apis.GetFolderMetadataByPath), ListFolder: ren(apis.ListFolder), SendHttpRequest: ren(apis.HttpRequest), DeleteFile: ren(apis.DeleteFile) } } }
  }
  return {
    ...spEntry,
    office365users: { apis: { MyProfile_V2: { path: '/{connectionId}/codeless/v1.0/me', method: 'GET', parameters: [conn, q('$select')] } } },
    office365: { apis: {
      SendEmailV2: { path: '/{connectionId}/v2/Mail', method: 'POST', parameters: [conn, { name: 'emailMessage', in: 'body', required: true }] },
      CalendarGetTables_V2: { path: '/{connectionId}/codeless/v1.0/me/calendars', method: 'GET', parameters: [conn] },
      GetEventsCalendarViewV3: { path: '/{connectionId}/datasets/calendars/v3/tables/{calendarId}/calendarview', method: 'GET', parameters: [conn, pth('calendarId'), q('startDateTimeUtc', true), q('endDateTimeUtc', true)] },
    } },
  }
}

/** What power.config.json would list for the variant. */
export function fakeConnections(variant: string): { api: string; names: string[] }[] {
  const others = [{ api: 'shared_office365users', names: ['office365users'] }, { api: 'shared_office365', names: ['office365'] }]
  if (variant === 'nosp') return others
  if (variant === 'tabular') return [{ api: 'shared_sharepointonline', names: ['Documents'] }, ...others]
  if (variant === 'tabularnocfg') return []
  if (variant === 'unknownname') return [{ api: 'shared_sharepointonline', names: [] }, ...others]      // attached, but no data source of the app uses it
  if (variant === 'altshape') return [{ api: 'shared_sharepointonline', names: ['SharePoint'] }, ...others]
  return [{ api: 'shared_sharepointonline', names: ['sharepointonline'] }, ...others]
}
/** The data-source name the simulated Power Apps host has a SharePoint connection for ('' = none). */
export const fakeHostKey = (variant: string): string => (variant === 'tabular' || variant === 'tabularnocfg' ? 'Documents' : variant === 'altshape' ? 'SharePoint' : variant === 'unknownname' || variant === 'nosp' ? '' : 'sharepointonline')

let fakeUser = 'dev'
export const setFakeUser = (u: string) => { fakeUser = u }

/**
 * Same result envelope as the SDK's executeAsync: { success, data } | { success:false, error }.
 * The body is put "on the wire" exactly like the SDK's connector executor does it: raw bytes only when the body
 * parameter says `format: 'binary'` and the value is a base64 string, otherwise JSON.stringify(value) as text.
 */
export async function fakeExecute(variant: string, op: string, parameters: Record<string, unknown>, bodyParam?: { name: string; format?: string }, ds = '', responseInfo?: Record<string, { type?: string }>): Promise<any> {
  op = op.replace(/__bytes$/, '')
  // like the SDK: a data-source name the host has no connection for fails before anything is sent
  if (ds && !/office365/i.test(ds) && ds !== fakeHostKey(variant)) return { success: false, error: { code: 'CONNECTION_REFERENCE_NOT_FOUND', message: `Connection reference not found: ${ds}` } }
  // the 'altshape' schema uses other operation ids and calls the site parameter datasetName
  if (variant === 'altshape' && ds === 'SharePoint') op = op.replace(/^Send(?=HttpRequest)/, '').replace(/_?V\d+$/, '')
  if (parameters.datasetName !== undefined && parameters.dataset === undefined) parameters = { ...parameters, dataset: parameters.datasetName }
  let wire: { bytesB64?: string; text?: string } | undefined
  if (bodyParam && parameters[bodyParam.name] != null && /^(CreateFile|UpdateFile)$/.test(op)) {
    const v = parameters[bodyParam.name]
    wire = bodyParam.format === 'binary' && typeof v === 'string' ? { bytesB64: v } : { text: JSON.stringify(v) }
    parameters = { ...parameters }; delete parameters[bodyParam.name]
  }
  const res = await fetch('/__fakecloud', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: fakeUser, variant, op, parameters, wire }) })
  const j = await res.json()
  if (j.success && j.binary) {
    // What @microsoft/power-apps 1.6.1 (runtimeDataClient._executeRequest) returns for these bytes, by Content-Type:
    const bin = atob(j.data), ctype = String(j.ctype ?? 'application/octet-stream')
    if (!ctype) return { success: true, data: undefined }                                            // no Content-Type header
    if (ctype.includes('application/json')) { try { return { success: true, data: JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) } } catch { return { success: false, error: { message: 'InvalidResponse' } } } }
    if (ctype.includes('image/')) return { success: true, data: j.data }                              // base64 string
    if (ctype.includes('application/octet-stream')) return { success: true, data: Uint8Array.from(bin, (c) => c.charCodeAt(0)) }
    if (responseInfo?.[200]) { try { return { success: true, data: JSON.parse(bin) } } catch { return { success: false, data: undefined, error: { message: 'Invalid response' } } } }   // declared response type: JSON.parse of the bytes
    return { success: true, data: bin }                                                                 // any other type: one character per byte
  }
  return j
}
