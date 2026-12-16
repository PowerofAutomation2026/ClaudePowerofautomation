import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

import pkg from './package.json' with { type: 'json' }

/**
 * DEV ONLY: in-memory "fake OneDrive" behind POST /__fakecloud (used by `/?fakecloud=1`, see src/services/fakecloud.ts).
 * One file store per user; lives as long as the dev server, so it survives page reloads. Not part of any build.
 */
function fakeCloud(): Plugin {
  interface F { id: string; path: string; b64: string; modified: string }
  const stores = new Map<string, Map<string, F>>()     // user -> lower-case path -> file
  let seq = 1
  const mails: unknown[] = []
  const norm = (p: string) => '/' + String(p ?? '').split('/').filter(Boolean).join('/')
  const guid = (f: F) => `4f6b1c2d-0a1b-4c3d-9e8f-${f.id.replace(/\D/g, '').padStart(12, '0')}`
  const seg = (user: string) => `${user}_contoso_com`
  const host = 'https://contoso-my.sharepoint.com'
  const meta = (f: F) => ({ ETag: `"{${guid(f).toUpperCase()}},1"`, Id: f.id, Name: f.path.split('/').pop(), DisplayName: f.path.split('/').pop(), Path: f.path, Size: Buffer.from(f.b64, 'base64').length, LastModified: f.modified, IsFolder: false })
  const folderMeta = (p: string) => ({ Id: `dir:${p}`, Name: p.split('/').pop() ?? '', Path: p, Size: 0, LastModified: '', IsFolder: true })
  const fail = (status: number, message: string) => ({ success: false, error: { status, message: JSON.stringify({ status, message }) } })
  const children = (st: Map<string, F>, dir: string) => {
    const base = dir === '/' ? '/' : dir + '/'
    const out: unknown[] = []; const dirs = new Set<string>()
    for (const f of st.values()) {
      if (!f.path.toLowerCase().startsWith(base.toLowerCase())) continue
      const rest = f.path.slice(base.length)
      if (!rest.includes('/')) out.push(meta(f))
      else { const d = rest.split('/')[0]; if (!dirs.has(d.toLowerCase())) { dirs.add(d.toLowerCase()); out.push(folderMeta(base + d)) } }
    }
    return out
  }
  function run(user: string, variant: string, op: string, p: Record<string, any>): unknown {
    let st = stores.get(user); if (!st) stores.set(user, (st = new Map()))
    const byId = (i: string) => [...st!.values()].find((f) => f.id === i)
    const noList = variant === 'nolist'
    switch (op) {
      case 'CreateFile': {
        const path = norm(`${p.folderPath}/${p.name}`)
        if (st.has(path.toLowerCase())) return fail(400, 'A file with this name already exists (nameAlreadyExists)')
        if (typeof p.body !== 'string') return fail(400, 'Request body is missing')
        const f: F = { id: `fid-${seq++}`, path, b64: p.body, modified: new Date().toISOString() }
        st.set(path.toLowerCase(), f)
        return { success: true, data: meta(f) }
      }
      case 'UpdateFile': {
        const f = byId(p.id); if (!f) return fail(404, 'itemNotFound')
        if (typeof p.body !== 'string') return fail(400, 'Request body is missing')
        f.b64 = p.body; f.modified = new Date().toISOString()
        return { success: true, data: meta(f) }
      }
      case 'GetFileMetadataByPath': {
        const path = norm(p.path); const f = st.get(path.toLowerCase())
        if (f) return { success: true, data: meta(f) }
        if (!noList && [...st.values()].some((x) => x.path.toLowerCase().startsWith(path.toLowerCase() + '/'))) return { success: true, data: folderMeta(path) }
        return fail(404, 'itemNotFound')
      }
      case 'GetFileContentByPath': { const f = st.get(norm(p.path).toLowerCase()); return f ? { success: true, binary: true, data: f.b64 } : fail(404, 'itemNotFound') }
      case 'GetFileContent': { const f = byId(p.id); return f ? { success: true, binary: true, data: f.b64 } : fail(404, 'itemNotFound') }
      case 'DeleteFile': { const f = byId(p.id); if (!f) return fail(404, 'itemNotFound'); st.delete(f.path.toLowerCase()); return { success: true, data: undefined } }
      case 'ListRootFolderV2': return noList ? fail(502, 'BadGateway: listing is disabled in this fake (nolist)') : { success: true, data: { value: children(st, '/') } }
      case 'ListFolderV2': {
        if (noList) return fail(502, 'BadGateway: listing is disabled in this fake (nolist)')
        if (!String(p.id).startsWith('dir:')) return fail(404, 'itemNotFound')
        return { success: true, data: { value: children(st, String(p.id).slice(4)) } }
      }
      case 'CreateShareLinkV2': {       // Graph createLink: lower-case enum values in a JSON body, answer = a permission with link.webUrl
        const f = byId(p.id); if (!f) return fail(404, 'itemNotFound')
        const b = p.body ?? {}
        if (!['view', 'edit'].includes(b.type) || !['organization', 'anonymous'].includes(b.scope)) return fail(400, `invalidRequest: createLink expects type view|edit and scope organization|anonymous, got ${JSON.stringify(b)}`)
        if (variant === 'noanon' && b.scope === 'anonymous') return fail(403, 'accessDenied: sharing with anyone has been disabled by your administrator')
        return { success: true, data: { id: `perm-${f.id}`, roles: [b.type === 'edit' ? 'write' : 'read'], link: { type: b.type, scope: b.scope, webUrl: `${host}/:v:/g/personal/${seg(user)}/E${Buffer.from(guid(f)).toString('base64url').slice(0, 22)}?e=${b.type[0]}${b.scope[0]}` } } }
      }
      case 'MyProfile_V2': return { success: true, data: { id: user, displayName: user.charAt(0).toUpperCase() + user.slice(1) + ' Example', mail: `${user}@contoso.example`, userPrincipalName: `${user}@contoso.example`, ...(/mySite/i.test(String(p.$select ?? '')) && variant !== 'nosite' ? { mySite: `${host}/personal/${seg(user)}/` } : {}) } }
      case 'SendEmailV2': mails.push({ user, ...(p.emailMessage ?? {}) }); return { success: true, data: undefined }
      case 'CalendarGetTables_V2': return { success: true, data: { value: [{ name: 'cal-birthdays', displayName: 'Birthdays' }, { name: 'cal-default', displayName: 'Calendar' }] } }
      case 'GetEventsCalendarViewV3': {
        if (p.calendarId !== 'cal-default') return fail(404, `calendar ${p.calendarId} not found`)
        const at = (h: number, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString().replace(/Z$/, '0000') }
        return { success: true, data: { value: [
          { subject: 'Quarterly business review', start: at(14), end: at(15), requiredAttendees: 'bob@contoso.example;carol@contoso.example;', optionalAttendees: 'dave@contoso.example', organizer: `${user}@contoso.example` },
          { subject: 'Daily stand-up', start: at(9), end: at(9, 15), requiredAttendees: 'team@contoso.example', optionalAttendees: '', organizer: 'bob@contoso.example' },
        ] } }
      }
      default: return fail(404, `Unknown fake operation ${op}`)
    }
  }
  return {
    name: 'video-recorder-fake-cloud',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__fakecloud', (req, res) => {
        const send = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }
        if (req.method === 'DELETE') { stores.clear(); mails.length = 0; return send({ cleared: true }) }   // test helper: start from an empty fake OneDrive
        if (req.method === 'GET') {   // test helper: what is stored, per user
          if (/mails/.test(req.url ?? '')) return send(mails)
          return send(Object.fromEntries([...stores].map(([u, st]) => [u, [...st.values()].map((f) => ({ path: f.path, size: Buffer.from(f.b64, 'base64').length }))])))
        }
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', () => {
          try {
            const j = JSON.parse(body)
            // `wire` = what the SDK would put on the wire: raw bytes, or the JSON text of the value (stored verbatim, as OneDrive does).
            if (j.wire) (j.parameters ??= {}).body = j.wire.bytesB64 !== undefined ? String(j.wire.bytesB64) : Buffer.from(String(j.wire.text ?? ''), 'utf8').toString('base64')
            send(run(String(j.user || 'dev'), String(j.variant || '1'), String(j.op), j.parameters ?? {}))
          }
          catch (e) { send({ success: false, error: { status: 500, message: String(e) } }) }
        })
      })
    },
  }
}

/** Puts the bundled brand name into index.html, so the tab title is right before the script has run. */
function brandTitle(): Plugin {
  return {
    name: 'brand-title',
    transformIndexHtml(html) {
      try {
        const b = JSON.parse(readFileSync(new URL('./src/brand/brand.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')) as { orgName?: string; appName?: string }
        const name = [b.orgName, b.appName || 'Video Recorder'].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ').replace(/[<>&]/g, '')
        return html.replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
      } catch { return html }
    },
  }
}

export default defineConfig({
  define: { __VERSION__: JSON.stringify(pkg.version), __BUILD__: JSON.stringify(`v${pkg.version} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`) },
  base: './',
  plugins: [react(), fakeCloud(), brandTitle()],
  server: { host: '127.0.0.1', port: 3000 },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 }   // one script on purpose: simplest for pac code push,
})
