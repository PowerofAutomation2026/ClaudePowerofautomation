/**
 * OneDrive for Business web URLs, built without any API (no app registration): pure string functions, unit-tested
 * in tests/unit.mjs. No imports on purpose.
 *
 * What is solid and what is a best effort:
 *  - A user's OneDrive is the SharePoint site `https://<tenant>-my.sharepoint.com/personal/<segment>/`. The profile
 *    property `mySite` (Office 365 Users connector / Microsoft Graph) is exactly that URL -> best source.
 *  - A sharing link or an item web URL of the user's own file contains the same host and `/personal/<segment>/`.
 *  - `<segment>` is the UPN with every character other than letters, digits and "-" replaced by "_"
 *    (john.o'brien@contoso.co.uk -> john_o_brien_contoso_co_uk). The tenant host cannot be derived from a custom
 *    e-mail domain, so the UPN alone is only enough for *.onmicrosoft.com accounts. BEST EFFORT, last resort.
 *  - Files live in the document library "Documents": server-relative `/personal/<segment>/Documents/<folder>/<file>`.
 *  - `_layouts/15/onedrive.aspx?id=<server-relative path>&view=0` opens a folder; with `&parent=<folder>` and a file
 *    path in `id` the OneDrive web app opens that file in its viewer. These are the address-bar URLs OneDrive web
 *    itself produces. They could not be tested against a tenant from the build environment.
 */
export interface OneDriveBase { origin: string; segment: string }      // https://contoso-my.sharepoint.com + alice_contoso_com

const HOST = /^[a-z0-9-]+-my\.(sharepoint\.com|sharepoint\.us|sharepoint\.de|sharepoint\.cn|sharepoint-mil\.us|dps\.mil)$/i

/** `/personal/<segment>` of a UPN. */
export function personalSegment(upn: string): string {
  return String(upn ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '_')
}

/** Reads origin + personal segment out of mySite, a sharing link or an item web URL. Null when it is not a OneDrive URL. */
export function parseOneDriveUrl(url: string | undefined | null): OneDriveBase | null {
  if (!url || typeof url !== 'string') return null
  let u: URL
  try { u = new URL(url.trim()) } catch { return null }
  if (u.protocol !== 'https:' || !HOST.test(u.hostname)) return null
  // /personal/<seg>/...   or sharing links  /:v:/g/personal/<seg>/<token>
  const m = /\/personal\/([^/?#]+)/i.exec(decodeURIComponent(u.pathname))
  if (!m) return null
  return { origin: u.origin.toLowerCase(), segment: m[1].toLowerCase() }
}

/** Last resort: only possible when the UPN is a *.onmicrosoft.com address (the tenant name is in it). */
export function baseFromUpn(upn: string): OneDriveBase | null {
  const m = /^[^@\s]+@([a-z0-9-]+)\.onmicrosoft\.(com|us|de)$/i.exec(String(upn ?? '').trim())
  if (!m) return null
  const tld = m[2].toLowerCase()
  return { origin: `https://${m[1].toLowerCase()}-my.sharepoint.${tld}`, segment: personalSegment(upn) }
}

/** Host known from somewhere (e.g. another user's link), segment from the UPN. */
export function baseFromHostAndUpn(originOrUrl: string, upn: string): OneDriveBase | null {
  try {
    const u = new URL(originOrUrl)
    if (u.protocol !== 'https:' || !HOST.test(u.hostname) || !/@/.test(upn)) return null
    return { origin: u.origin.toLowerCase(), segment: personalSegment(upn) }
  } catch { return null }
}

const clean = (p: string) => '/' + String(p ?? '').split('/').map((s) => s.trim()).filter(Boolean).join('/')
const site = (b: OneDriveBase) => `${b.origin}/personal/${b.segment}`
/** RFC 3986 encoding as OneDrive writes it in `id=`: "/" becomes %2F, a space %20, "'" %27. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

/** `/personal/<segment>/Documents/<path inside the drive>` */
export const serverRelative = (b: OneDriveBase, drivePath: string) => `/personal/${b.segment}/Documents${clean(drivePath) === '/' ? '' : clean(drivePath)}`

/** The folder in OneDrive web. */
export function folderUrl(b: OneDriveBase, folderPath: string): string {
  return `${site(b)}/_layouts/15/onedrive.aspx?id=${enc(serverRelative(b, folderPath))}&view=0`
}
/** The file opened in the OneDrive web viewer (video files play there), with its folder as the place to go back to. */
export function fileUrl(b: OneDriveBase, filePath: string): string {
  const p = clean(filePath)
  const parent = p.slice(0, p.lastIndexOf('/')) || '/'
  return `${site(b)}/_layouts/15/onedrive.aspx?id=${enc(serverRelative(b, p))}&parent=${enc(serverRelative(b, parent))}`
}
/** OneDrive start page of this user (root of "My files"). */
export const rootUrl = (b: OneDriveBase) => `${site(b)}/_layouts/15/onedrive.aspx`

/** The item GUID from a SharePoint ETag such as `"{4F6B...-...},3"`; '' when the value has another shape. */
export function uniqueIdFromETag(etag: string | undefined | null): string {
  const m = /\{?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}?/i.exec(String(etag ?? ''))
  return m ? m[1].toLowerCase() : ''
}
/** BEST EFFORT: the embed player page SharePoint offers for a file whose GUID is known. */
export function embedUrl(b: OneDriveBase, uniqueId: string): string {
  return `${site(b)}/_layouts/15/embed.aspx?UniqueId=${encodeURIComponent(uniqueId)}`
}
export function embedCode(src: string, title: string): string {
  const t = title.replace(/[<>"&]/g, ' ').trim()
  return `<iframe src="${src.replace(/"/g, '%22')}" width="640" height="360" frameborder="0" scrolling="no" allowfullscreen title="${t}"></iframe>`
}

export const FALLBACK_URL = 'https://www.office.com/launch/onedrive'
export const teamsShareUrl = (url: string, text: string) => `https://teams.microsoft.com/share?href=${encodeURIComponent(url)}&msgText=${encodeURIComponent(text)}`
