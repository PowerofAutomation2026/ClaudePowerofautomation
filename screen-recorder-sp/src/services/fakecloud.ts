/**
 * DEV ONLY - a "fake OneDrive" for testing without a tenant (`npm run dev`, then open `/?fakecloud=1`).
 * The schema below mimics what `pac code add-data-source` generates, so operation discovery, parameter building,
 * binary bodies and response decoding run through the same code as in production. The files live in the memory of
 * the Vite dev server (see vite.config.ts), one store per user, so they survive a page reload - exactly what the
 * real OneDrive does. Never reachable in a production build.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const q = (name: string, required = false) => ({ name, in: 'query', required, type: 'string' })
const id = { name: 'id', in: 'path', required: true, type: 'string' }
// Like the schema seen in the field, the body parameter carries NO `format: 'binary'`; connector.ts adds it.
const bin: { name: string; in: string; required: boolean; type: string; format?: string } = { name: 'body', in: 'body', required: true, type: 'string' }
const P = '/{connectionId}/datasets/default'

export const FAKE_INFO: Record<string, any> = {
  onedriveforbusiness: { apis: {
    CreateFile: { path: `${P}/files`, method: 'POST', parameters: [q('folderPath', true), q('name', true), bin] },
    UpdateFile: { path: `${P}/files/{id}`, method: 'PUT', parameters: [id, bin] },
    GetFileMetadataByPath: { path: `${P}/GetFileByPath`, method: 'GET', parameters: [q('path', true)] },
    GetFileContentByPath: { path: `${P}/GetFileContentByPath`, method: 'GET', parameters: [q('path', true), q('inferContentType')] },
    GetFileContent: { path: `${P}/files/{id}/content`, method: 'GET', parameters: [id, q('inferContentType')] },
    DeleteFile: { path: `${P}/files/{id}`, method: 'DELETE', parameters: [id] },
    ListFolderV2: { path: `${P}/foldersV2/{id}`, method: 'GET', parameters: [id, q('skipToken')] },
    ListRootFolderV2: { path: `${P}/foldersV2`, method: 'GET', parameters: [q('skipToken')] },
    // V2 = Graph createLink: JSON body with lower-case values
    CreateShareLinkV2: { path: '/{connectionId}/codeless/v1.0/me/drive/items/{id}/createLink', method: 'POST', parameters: [id, { name: 'body', in: 'body', required: true, type: 'object' }] },
  } },
  office365users: { apis: {
    MyProfile_V2: { path: '/{connectionId}/codeless/v1.0/me', method: 'GET', parameters: [q('$select')] },
  } },
  office365: { apis: {
    SendEmailV2: { path: '/{connectionId}/v2/Mail', method: 'POST', parameters: [{ name: 'emailMessage', in: 'body', required: true }] },
    CalendarGetTables_V2: { path: '/{connectionId}/codeless/v1.0/me/calendars', method: 'GET', parameters: [] },
    GetEventsCalendarViewV3: { path: '/{connectionId}/datasets/calendars/v3/tables/{calendarId}/calendarview', method: 'GET', parameters: [{ name: 'calendarId', in: 'path', required: true, type: 'string' }, q('startDateTimeUtc', true), q('endDateTimeUtc', true)] },
  } },
}

let fakeUser = 'dev'
export const setFakeUser = (u: string) => { fakeUser = u }

/**
 * Same result envelope as the SDK's executeAsync: { success, data } | { success:false, error }.
 * The body is put "on the wire" exactly like the SDK's connector executor does it: raw bytes only when the body
 * parameter says `format: 'binary'` and the value is a base64 string, otherwise JSON.stringify(value) as text.
 */
export async function fakeExecute(variant: string, op: string, parameters: Record<string, unknown>, bodyParam?: { name: string; format?: string }): Promise<any> {
  let wire: { bytesB64?: string; text?: string } | undefined
  if (bodyParam && parameters[bodyParam.name] != null && /^(CreateFile|UpdateFile)$/.test(op)) {
    const v = parameters[bodyParam.name]
    wire = bodyParam.format === 'binary' && typeof v === 'string' ? { bytesB64: v } : { text: JSON.stringify(v) }
    parameters = { ...parameters }; delete parameters[bodyParam.name]
  }
  const res = await fetch('/__fakecloud', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: fakeUser, variant, op, parameters, wire }) })
  const j = await res.json()
  if (j.success && j.binary) {     // the SDK hands application/octet-stream back as a Uint8Array
    const s = atob(j.data); const u = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i)
    return { success: true, data: u }
  }
  return j
}
