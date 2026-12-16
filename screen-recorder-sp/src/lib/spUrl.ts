/**
 * SharePoint paths and web addresses - pure functions (unit-tested in tests/unit.mjs).
 *
 *   site URL           https://contoso.sharepoint.com/sites/Compliance
 *   site-relative path /Screen Recordings/alice_contoso_com/2026/12/rec-....webm   (what the connector takes)
 *   server-relative    /sites/Compliance/Screen Recordings/...                     (what REST and the web UI take)
 *
 * SOLID: the direct file URL (origin + server-relative path) is how SharePoint addresses every file.
 * BEST EFFORT: the library view addresses (`Forms/AllItems.aspx?id=...&parent=...`) are the ones the SharePoint web
 * UI itself produces today; they are not a documented API.
 */
export const cleanSiteUrl = (raw: string): string => {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    if (u.protocol !== 'https:') return ''
    // Keep only the site part of a pasted page address: /sites/x, /teams/x, or the root site.
    const seg = decodeURIComponent(u.pathname).split('/').filter(Boolean)
    const site = seg.length >= 2 && /^(sites|teams|personal)$/i.test(seg[0]) ? `/${seg[0]}/${seg[1]}` : ''
    return `${u.origin}${site}`
  } catch { return '' }
}
export const sitePath = (site: string): string => { try { return decodeURIComponent(new URL(site).pathname).replace(/\/+$/, '') } catch { return '' } }
export const normPath = (p: string): string => '/' + String(p ?? '').replace(/\\/g, '/').split('/').map((x) => x.trim()).filter(Boolean).join('/')
export const serverRelative = (site: string, rel: string): string => `${sitePath(site)}${normPath(rel)}`
const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
/** Direct address of a file or folder. */
export const directUrl = (site: string, rel: string): string => { try { return `${new URL(site).origin}${encPath(serverRelative(site, rel))}` } catch { return '' } }
/** The library view opened at a folder. `libraryPath` is the site-relative path of the library root. */
export const folderViewUrl = (site: string, libraryPath: string, folderRel: string): string =>
  `${directUrl(site, libraryPath)}/Forms/AllItems.aspx?id=${encodeURIComponent(serverRelative(site, folderRel))}`
/** The library view with one file opened in the viewer. */
export const fileViewUrl = (site: string, libraryPath: string, fileRel: string): string => {
  const folder = normPath(fileRel).replace(/\/[^/]+$/, '')
  return `${directUrl(site, libraryPath)}/Forms/AllItems.aspx?id=${encodeURIComponent(serverRelative(site, fileRel))}&parent=${encodeURIComponent(serverRelative(site, folder))}`
}
/** Folder name of one user: the sign-in name with everything except letters and digits turned into "_". */
export const userFolder = (upn: string, id = ''): string => {
  const base = (upn || id || 'user').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  return base.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'user'
}
/** /<library>/<user>/<yyyy>/<MM> for a recording made at `iso`. */
export const recordFolder = (libraryPath: string, user: string, iso: string): string => {
  const d = new Date(iso)
  const ok = !isNaN(d.getTime())
  const y = ok ? d.getUTCFullYear() : new Date().getUTCFullYear()
  const m = String((ok ? d.getUTCMonth() : new Date().getUTCMonth()) + 1).padStart(2, '0')
  return `${normPath(libraryPath)}/${user}/${y}/${m}`
}
/** A string literal inside a REST address: URL-encoded, apostrophes doubled (and encoded). */
export const restQuote = (s: string): string => `'${encodeURIComponent(s).replace(/'/g, '%27%27')}'`
/** Library names SharePoint accepts as a title and as a URL segment. */
export const cleanLibraryName = (s: string): string => String(s ?? '').replace(/[~"#%&*:<>?/\\{|}]+/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 60)
export const teamsShareUrl = (url: string, title: string): string => `https://teams.microsoft.com/share?href=${encodeURIComponent(url)}&msgText=${encodeURIComponent(title)}`
/** "Open in SharePoint" for a saved file (site-relative path /<Library>/...): the library view with the file selected. */
export const openInSharePoint = (site: string, fileRel: string): string => fileViewUrl(site, '/' + normPath(fileRel).split('/')[1], fileRel)
export const openFolderInSharePoint = (site: string, fileRel: string): string => folderViewUrl(site, '/' + normPath(fileRel).split('/')[1], normPath(fileRel).replace(/\/[^/]+$/, ''))
