/**
 * WRITE-ONCE GUARD for "Send an HTTP request to SharePoint".
 *
 * That connector action can call any SharePoint REST endpoint, so every call the app makes goes through
 * `checkRest()` first. It only lets through:
 *   - GET requests (reading)
 *   - POST _api/web/lists                         create the document library (wizard, one click)
 *   - POST _api/web/folders                       create a folder
 *   - POST .../Files/add(url='_name',overwrite=true)   HELPER files only - their name must start with "_"
 *                                                 (_index.json, _settings.json, _playlists.json, _camerarecorder.json).
 *                                                 Records (<id>.webm, <id>.json, notes, audit batches) never match.
 *   - POST .../SetComplianceTag                   apply a retention label
 *   - POST .../ShareLink                          create a sharing link
 * Everything else - DELETE, MERGE, PUT, PATCH, recycle, deleteObject, moveTo, an X-HTTP-Method override - is refused
 * before it leaves the app. There is no code path that deletes or changes a record. tests/unit.mjs checks this file.
 *
 * No imports on purpose (the unit tests load it directly).
 */
export interface RestCall { method: string; uri: string; headers?: Record<string, string> }

const HELPER_ADD = /^_api\/web\/GetFolderByServerRelative(?:Url|Path)\((?:decodedurl=)?'[^']*'\)\/Files\/add\(url='(_[^'\/\\]*)',overwrite=true\)$/i
const ALLOWED_POST: RegExp[] = [
  /^_api\/web\/lists$/i,
  /^_api\/web\/folders$/i,
  HELPER_ADD,
  /^_api\/web\/lists\/getbytitle\('[^']*'\)\/items\(\d+\)\/SetComplianceTag$/i,
  /^_api\/web\/lists\/getbytitle\('[^']*'\)\/items\(\d+\)\/ShareLink$/i,
]
const FORBIDDEN = /(recycle|deleteobject|\/delete\b|moveto|copyto|checkout|checkin|\/breakroleinheritance|undocheckout|validateupdatelistitem)/i

/** Returns null when the call is allowed, otherwise the reason it is refused. */
export function checkRest(c: RestCall): string | null {
  const method = String(c.method ?? '').toUpperCase()
  const uri = String(c.uri ?? '').replace(/^\/+/, '')
  const bare = uri.split('?')[0]
  if (!/^_api\//i.test(uri)) return 'only _api/ addresses of the chosen site are called'
  for (const k of Object.keys(c.headers ?? {})) if (/^(x-http-method|if-match)$/i.test(k)) return `the header ${k} is never sent (it would turn the call into an update or delete)`
  if (FORBIDDEN.test(bare)) return 'this address changes or removes existing content'
  // .../$value is the content of a file: reading it (GET) is how a recording is played; any other verb would overwrite it
  if (/\$value/i.test(bare) && method !== 'GET') return 'this address changes or removes existing content'
  if (method === 'GET') return null
  if (method !== 'POST') return `${method || 'this method'} is never used - the app only reads and adds`
  return ALLOWED_POST.some((r) => r.test(bare)) ? null : 'this POST address is not on the write-once allow-list'
}

/** Names the app may overwrite: helper files, never records. */
export const isHelperName = (name: string) => /^_[A-Za-z0-9._-]+$/.test(name)

/** Connector operations the app is able to call at all. Anything that updates or deletes is deliberately absent. */
export const FORBIDDEN_OPERATION = /(delete|update|patch|remove|move|copy|checkin|checkout|discard|setcontentapproval|grantaccess|unshare|stopsharing)/i
