import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import pkg from './package.json' with { type: 'json' }

/**
 * DEV ONLY: in-memory "fake SharePoint" behind POST /__fakecloud (used by `/?fakecloud=1`, see src/services/fakecloud.ts).
 * Sites, libraries and files are shared by all dev users and live as long as the dev server. Not part of any build.
 * It REFUSES and RECORDS anything that would change or remove an existing file (`violations` in the GET dump),
 * except overwriting helper files whose name starts with "_" through Files/add.
 */
function fakeCloud(): Plugin {
  interface F { id: string; site: string; path: string; b64: string; modified: string; itemId: number; label?: string; by: string; versions: number }
  interface Lib { title: string; id: string; path: string }
  interface SiteT { url: string; title: string; owner: boolean; libs: Lib[] }
  const HOST = 'https://contoso.sharepoint.com'
  let sites: SiteT[] = []
  let files = new Map<string, F>()        // lower "site|path" -> file
  let folders = new Set<string>()         // lower "site|path"
  let seq = 1, libSeq = 1
  let failRead: RegExp | null = null
  let readMode = ''                       // '' | 'onlyhttp' | 'notype' (set with __readmode, after a file was saved)
  const mails: unknown[] = [], calls: string[] = [], violations: string[] = []
  // fake Dataverse: environment-variable definitions and values (`&dv=admin|user|norole`)
  let dvDefs: { environmentvariabledefinitionid: string; schemaname: string; defaultvalue: string }[] = []
  let dvVals: { environmentvariablevalueid: string; value: string; _environmentvariabledefinitionid_value: string }[] = []
  let dvSeq = 1
  const dvId = () => `00000000-0000-4000-8000-${String(dvSeq++).padStart(12, '0')}`
  const dvWrites: string[] = []
  function dvCall(j: { dv: string; dvMode?: string; table?: string; id?: string; record?: Record<string, unknown> }): unknown {
    const deny = () => fail(403, 'Principal user is missing prvCreateEnvironmentVariableValue privilege (403 Forbidden)')
    if (j.dv === 'list') {
      if (j.table === 'role') return j.dvMode === 'broken' ? fail(400, 'The navigation property systemuserroles_association is not supported') : ok(j.dvMode === 'admin' ? [{ name: 'Basic User' }, { name: 'System Administrator' }] : [{ name: 'Basic User' }])
      return ok(j.table === 'def' ? dvDefs : dvVals)
    }
    if (j.dvMode === 'user') return deny()        // 'norole' = rights unknown, but the write works (e.g. a role through a team)
    const r = j.record ?? {}
    if (j.dv === 'create' && j.table === 'def') { dvDefs.push({ environmentvariabledefinitionid: dvId(), schemaname: String(r.schemaname), defaultvalue: String(r.defaultvalue ?? '') }); dvWrites.push(`create definition ${r.schemaname}`); return ok({}) }
    if (j.dv === 'create' && j.table === 'val') {
      const def = /\(([^)]+)\)/.exec(String(r['EnvironmentVariableDefinitionId@odata.bind'] ?? ''))?.[1] ?? ''
      if (!dvDefs.some((d) => d.environmentvariabledefinitionid === def)) return fail(400, 'definition not found')
      if (dvVals.some((v) => v._environmentvariabledefinitionid_value === def)) return fail(400, 'a value already exists for this definition')
      dvVals.push({ environmentvariablevalueid: dvId(), value: String(r.value ?? ''), _environmentvariabledefinitionid_value: def }); dvWrites.push(`create value ${dvDefs.find((d) => d.environmentvariabledefinitionid === def)!.schemaname}=${r.value}`); return ok({})
    }
    if (j.dv === 'update' && j.table === 'val') { const v = dvVals.find((x) => x.environmentvariablevalueid === j.id); if (!v) return fail(404, 'value not found'); v.value = String(r.value ?? ''); dvWrites.push(`update value =${r.value}`); return ok({}) }
    return fail(400, `unsupported fake Dataverse call ${j.dv} ${j.table}`)
  }
  const norm = (p: string) => '/' + String(p ?? '').split('/').filter(Boolean).join('/')
  const key = (site: string, path: string) => `${site}|${norm(path)}`.toLowerCase()
  const addLib = (s: SiteT, title: string): Lib => { const l = { title, id: `0000${libSeq++}-aaaa-bbbb-cccc-00000000${String(libSeq).padStart(4, '0')}`, path: `/${title === 'Documents' ? 'Shared Documents' : title}` }; s.libs.push(l); folders.add(key(s.url, l.path)); return l }
  const reset = () => {
    files = new Map(); folders = new Set(); seq = 1; libSeq = 1; failRead = null; readMode = ''; mails.length = 0; calls.length = 0; violations.length = 0
    dvDefs = []; dvVals = []; dvSeq = 1; dvWrites.length = 0
    sites = [
      { url: `${HOST}/sites/Compliance`, title: 'Compliance Hub', owner: true, libs: [] },
      { url: `${HOST}/sites/Engineering`, title: 'Engineering', owner: false, libs: [] },
      { url: `${HOST}/sites/TeamAlpha`, title: 'Team Alpha', owner: true, libs: [] },
    ]
    for (const s of sites) addLib(s, 'Documents')
  }
  reset()
  const sitePath = (s: SiteT) => new URL(s.url).pathname
  const siteOf = (url: unknown) => sites.find((s) => s.url.toLowerCase() === String(url ?? '').replace(/\/+$/, '').toLowerCase())
  const libOfPath = (s: SiteT, path: string) => s.libs.find((l) => (norm(path) + '/').toLowerCase().startsWith(l.path.toLowerCase() + '/'))
  const size = (f: F) => Buffer.from(f.b64, 'base64').length
  const fileId = (f: F) => encodeURIComponent(f.path)
  const meta = (f: F) => ({ ItemId: f.itemId, Id: fileId(f), Name: f.path.split('/').pop(), DisplayName: f.path.split('/').pop(), Path: f.path, LastModified: f.modified, Size: size(f), MediaType: 'application/octet-stream', IsFolder: false, ETag: `"{${f.id}},${f.versions}"` })
  const fail = (status: number, message: string) => ({ success: false, error: { status, message: JSON.stringify({ status, message }) } })
  const ok = (data: unknown) => ({ success: true, data })
  const mkdirs = (s: SiteT, dir: string) => { const seg = norm(dir).split('/').filter(Boolean); for (let i = 1; i <= seg.length; i++) folders.add(key(s.url, '/' + seg.slice(0, i).join('/'))) }
  const children = (s: SiteT, dir: string) => {
    const base = norm(dir).toLowerCase() + '/', pre = `${s.url}|`.toLowerCase()
    const fs = [...files.values()].filter((f) => f.site === s.url && f.path.toLowerCase().startsWith(base) && !f.path.slice(base.length).includes('/'))
    const ds = [...folders].filter((k) => k.startsWith(pre + base) && !k.slice((pre + base).length).includes('/')).map((k) => k.slice((pre + base).length))
    return { fs, ds }
  }
  const put = (s: SiteT, path: string, b64: string, user: string): F => {
    const k = key(s.url, path), old = files.get(k)
    const f: F = old ? { ...old, b64, modified: new Date().toISOString(), versions: old.versions + 1 } : { id: `f${seq}`, site: s.url, path: norm(path), b64, modified: new Date().toISOString(), itemId: seq++, by: user, versions: 1 }
    files.set(k, f); return f
  }
  const unq = (x: string) => decodeURIComponent(x).replace(/''/g, "'")
  /**
   * File content as it leaves the connector: the bytes plus a Content-Type. inferContentType=false gives
   * application/octet-stream; `infer` / `respinfo` answer with the real type (video/mp4, video/webm) whatever was
   * asked. __readmode: `onlyhttp` lets only "Send an HTTP request" deliver; `notype` sends no Content-Type on the by-path read.
   * fakecloud.ts turns that into what the SDK's executeAsync would return for it.
   */
  const TYPES: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', json: 'application/json', png: 'image/png', jpg: 'image/jpeg' }
  const content = (f: F, variant: string, infer: unknown, way: 'path' | 'id' | 'http') => {
    if (failRead && failRead.test(f.path)) return fail(502, 'BadGateway: the fake SharePoint was told to fail this read')
    const video = /\.(mp4|webm)$/i.test(f.path)
    if (readMode === 'onlyhttp' && way !== 'http' && video) return fail(502, 'BadGateway')
    if (readMode === 'notype' && way === 'path' && video) return { success: true, binary: true, data: f.b64, ctype: '' }
    const real = TYPES[(f.path.split('.').pop() ?? '').toLowerCase()] ?? 'application/octet-stream'
    const asked = infer === true || String(infer) === 'true'
    const ctype = video && (variant === 'infer' || variant === 'respinfo') ? real : asked ? real : 'application/octet-stream'
    return { success: true, binary: true, data: f.b64, ctype }
  }

  function restCall(s: SiteT, variant: string, user: string, p: { method?: string; uri?: string; headers?: Record<string, string>; body?: string }): unknown {
    const method = String(p.method ?? '').toUpperCase(), uri = String(p.uri ?? ''), bare = uri.split('?')[0]
    calls.push(`REST ${method} ${bare}`)
    if (!['GET', 'POST'].includes(method) || Object.keys(p.headers ?? {}).some((h) => /^x-http-method$/i.test(h)) || /recycle|deleteobject|moveto/i.test(bare)) { violations.push(`REST ${method} ${uri}`); return fail(400, 'refused by the fake: destructive REST call') }
    const body = (() => { try { return JSON.parse(String(p.body ?? 'null')) } catch { return null } })()
    const sr = (rel: string) => sitePath(s) + rel
    const fromSr = (x: string) => { const v = unq(x); return v.toLowerCase().startsWith(sitePath(s).toLowerCase()) ? v.slice(sitePath(s).length) : v }
    const libJson = (l: Lib) => ({ Title: l.title, Id: l.id, BaseTemplate: 101, RootFolder: { ServerRelativeUrl: sr(l.path) } })
    let m: RegExpExecArray | null
    if (method === 'GET' && /^_api\/web$/i.test(bare)) return ok({ Title: s.title, Url: s.url })
    if (method === 'GET' && /^_api\/web\/lists$/i.test(bare)) return ok({ value: s.libs.map(libJson) })
    if (method === 'POST' && /^_api\/web\/lists$/i.test(bare)) {
      if (!s.owner || variant === 'noowner') return fail(403, 'Access denied. You do not have permission to perform this action or access this resource.')
      const title = String(body?.Title ?? '')
      if (!title || body?.BaseTemplate !== 101) return fail(400, 'Invalid list definition')
      if (s.libs.some((l) => l.title.toLowerCase() === title.toLowerCase())) return fail(500, 'A list, survey, discussion board, or document library with the specified title already exists in this Web site.')
      return ok(libJson(addLib(s, title)))
    }
    if ((m = /^_api\/web\/lists\/getbytitle\('([^']*)'\)$/i.exec(bare)) && method === 'GET') { const l = s.libs.find((x) => x.title.toLowerCase() === unq(m![1]).toLowerCase()); return l ? ok(libJson(l)) : fail(404, `List '${unq(m[1])}' does not exist at site with URL '${s.url}'.`) }
    if ((m = /^_api\/web\/lists\/getbytitle\('([^']*)'\)\/items\((\d+)\)\/(SetComplianceTag|ShareLink)$/i.exec(bare)) && method === 'POST') {
      const l = s.libs.find((x) => x.title.toLowerCase() === unq(m![1]).toLowerCase())
      const f = [...files.values()].find((x) => x.site === s.url && x.itemId === Number(m![2]))
      if (!l || !f) return fail(404, 'Item does not exist. It may have been deleted by another user.')
      if (/SetComplianceTag/i.test(m[3])) {
        if (variant === 'nolabel') return fail(400, `The label '${String(body?.complianceTag)}' is not published to this location.`)
        if (!body?.complianceTag) return fail(400, 'complianceTag is required')
        f.label = String(body.complianceTag); return ok({})
      }
      const kind = Number(body?.request?.settings?.linkKind)
      return ok({ sharingLinkInfo: { Url: `${HOST}/:v:/s${sitePath(s).replace('/sites', '')}/E${Buffer.from(f.id).toString('base64url')}?e=k${kind}` } })
    }
    if (method === 'POST' && /^_api\/web\/folders$/i.test(bare)) { const rel = fromSr(encodeURIComponent(String(body?.ServerRelativeUrl ?? ''))); if (!libOfPath(s, rel)) return fail(404, 'The library does not exist'); mkdirs(s, rel); return ok({ ServerRelativeUrl: sr(rel) }) }
    if ((m = /^_api\/web\/GetFolderByServerRelativePath\(decodedurl='([^']*)'\)(\/Files\/add\(url='([^']*)',overwrite=true\))?$/i.exec(bare))) {
      const rel = norm(fromSr(m[1]))
      if (!folders.has(key(s.url, rel))) return fail(404, 'File Not Found. The folder does not exist.')
      if (m[2]) {
        if (method !== 'POST') return fail(405, 'POST expected')
        const name = unq(m[3])
        if (!name.startsWith('_')) { violations.push(`REST overwrite of a non-helper file: ${rel}/${name}`); return fail(400, 'refused by the fake: only helper files may be overwritten') }
        const f = put(s, `${rel}/${name}`, Buffer.from(String(p.body ?? ''), 'utf8').toString('base64'), user)
        return ok({ Name: name, Length: String(size(f)), ServerRelativeUrl: sr(f.path) })
      }
      const { fs, ds } = children(s, rel)
      return ok({ Name: rel.split('/').pop(), Folders: ds.map((d) => ({ Name: d })), Files: fs.map((f) => ({ Name: f.path.split('/').pop(), Length: String(size(f)), TimeLastModified: f.modified })) })
    }
    if ((m = /^_api\/web\/GetFileByServerRelativePath\(decodedurl='([^']*)'\)\/\$value$/i.exec(bare)) && method === 'GET') {
      const f = files.get(key(s.url, fromSr(m[1])))
      return f ? content(f, variant, false, 'http') : fail(404, 'File Not Found.')
    }
    if ((m = /^_api\/web\/GetFileByServerRelativePath\(decodedurl='([^']*)'\)$/i.exec(bare)) && method === 'GET') {
      const f = files.get(key(s.url, fromSr(m[1])))
      return f ? ok({ Name: f.path.split('/').pop(), Length: String(size(f)), TimeLastModified: f.modified, ListItemAllFields: { Id: f.itemId } }) : fail(404, 'File Not Found.')
    }
    return fail(400, `The fake SharePoint does not know ${method} ${bare}`)
  }

  function run(user: string, variant: string, op: string, p: Record<string, any>): unknown {
    calls.push(op)
    if (/delete|update|patch|move|copy/i.test(op)) { violations.push(`${op} ${JSON.stringify(p).slice(0, 200)}`); return fail(400, `refused by the fake: ${op} must never be called`) }
    if (op === 'GetDataSets') return ok({ value: sites.map((s) => ({ Name: s.url, DisplayName: s.title })) })
    if (op === 'MyProfile_V2') return ok({ id: user, displayName: user.charAt(0).toUpperCase() + user.slice(1) + ' Example', mail: `${user}@contoso.example`, userPrincipalName: `${user}@contoso.example` })
    if (op === 'SendEmailV2') { mails.push({ user, ...(p.emailMessage ?? {}) }); return ok(undefined) }
    if (op === 'CalendarGetTables_V2') return ok({ value: [{ name: 'cal-birthdays', displayName: 'Birthdays' }, { name: 'cal-default', displayName: 'Calendar' }] })
    if (op === 'GetEventsCalendarViewV3') {
      if (p.calendarId !== 'cal-default') return fail(404, `calendar ${p.calendarId} not found`)
      const at = (h: number, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString().replace(/Z$/, '0000') }
      return ok({ value: [
        { subject: 'Quarterly business review', start: at(14), end: at(15), requiredAttendees: 'bob@contoso.example;carol@contoso.example;', optionalAttendees: 'dave@contoso.example', organizer: `${user}@contoso.example` },
        { subject: 'Daily stand-up', start: at(9), end: at(9, 15), requiredAttendees: 'team@contoso.example', optionalAttendees: '', organizer: 'bob@contoso.example' },
      ] })
    }
    const s = siteOf(p.dataset)
    if (!s) return fail(404, `The site '${String(p.dataset)}' was not found or you do not have access to it.`)
    switch (op) {
      case 'GetAllTables': return ok({ value: s.libs.map((l) => ({ Name: l.id, DisplayName: l.title })) })
      case 'CreateFile': {
        const dir = norm(p.folderPath), path = `${dir}/${p.name}`
        if (!libOfPath(s, path)) return fail(404, `The library for '${dir}' does not exist on this site.`)
        if (variant === 'strictfolders' && !folders.has(key(s.url, dir))) return fail(400, `The folder '${dir}' does not exist.`)
        if (files.has(key(s.url, path))) return fail(400, `A file with the name ${path} already exists. It was last modified by ${user}.`)
        if (typeof p.body !== 'string') return fail(400, 'Request body is missing')
        mkdirs(s, dir)
        return ok(meta(put(s, path, p.body, user)))
      }
      case 'GetFileContentByPath': { const f = files.get(key(s.url, p.path)); return f ? content(f, variant, p.inferContentType, 'path') : fail(404, 'File not found') }
      case 'GetFileContent': { const f = [...files.values()].find((x) => x.site === s.url && fileId(x) === String(p.id)); return f ? content(f, variant, p.inferContentType, 'id') : fail(404, 'File not found') }
      case 'GetFileMetadataByPath': { const f = files.get(key(s.url, p.path)); return f ? ok(meta(f)) : fail(404, 'File not found') }
      case 'GetFolderMetadataByPath': { const d = norm(p.path); return folders.has(key(s.url, d)) ? ok({ Id: encodeURIComponent(d), Name: d.split('/').pop(), Path: d, IsFolder: true }) : fail(404, 'Folder not found') }
      case 'ListFolder': {
        const d = norm(decodeURIComponent(String(p.id)))
        if (!folders.has(key(s.url, d))) return fail(404, 'Folder not found')
        const { fs, ds } = children(s, d)
        return ok([...ds.map((n) => ({ Id: encodeURIComponent(`${d}/${n}`), Name: n, Path: `${d}/${n}`, IsFolder: true })), ...fs.map(meta)])
      }
      case 'CreateSharingLink': {
        const f = [...files.values()].find((x) => x.site === s.url && x.itemId === Number(p.id))
        if (!f) return fail(404, 'Item not found')
        const b = p.permission ?? {}
        if (!['view', 'edit'].includes(b.type) || !['organization', 'anonymous'].includes(b.scope)) return fail(400, `invalidRequest: expected {type: view|edit, scope: organization|anonymous}, got ${JSON.stringify(b)}`)
        if (b.scope === 'anonymous') return fail(403, 'accessDenied: sharing with anyone has been disabled by your administrator')
        return ok({ link: { type: b.type, scope: b.scope, webUrl: `${HOST}/:v:/s${sitePath(s).replace('/sites', '')}/E${Buffer.from(f.id).toString('base64url')}?e=${b.type[0]}${b.scope[0]}` } })
      }
      case 'HttpRequest': return restCall(s, variant, user, p.parameters ?? {})
      default: return fail(404, `Unknown fake operation ${op}`)
    }
  }
  return {
    name: 'camera-recorder-fake-sharepoint',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__fakecloud', (req, res) => {
        const send = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }
        if (req.method === 'DELETE') { reset(); return send({ cleared: true }) }
        if (req.method === 'GET') return send({
          files: [...files.values()].map((f) => ({ site: f.site, path: f.path, size: size(f), label: f.label ?? '', by: f.by, versions: f.versions })),
          libraries: sites.flatMap((s) => s.libs.map((l) => ({ site: s.url, title: l.title, path: l.path }))), calls, violations, mails, dv: { defs: dvDefs, vals: dvVals, writes: dvWrites },
        })
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', () => {
          try {
            const j = JSON.parse(body)
            if (j.dv) return send(dvCall(j))
            if (j.op === '__dvseed') {    // as the solution import would leave it: definitions, optionally with values or a default
              for (const [n, v] of [['vr_CameraRecorderSiteUrl', j.site], ['vr_CameraRecorderLibrary', j.library], ['vr_CameraRecorderRetentionLabel', j.label]] as [string, string | undefined][]) {
                const id = dvId()
                dvDefs.push({ environmentvariabledefinitionid: id, schemaname: n, defaultvalue: j.asDefault && v ? String(v) : n === 'vr_CameraRecorderLibrary' ? 'Camera Recordings' : '' })
                if (v && !j.asDefault) dvVals.push({ environmentvariablevalueid: dvId(), value: String(v), _environmentvariabledefinitionid_value: id })
              }
              return send({ success: true })
            }
            // ---- test helpers (not connector operations) ----
            if (j.op === '__seed') {      // a library, optionally with the marker file, as an administrator would prepare it
              const s = siteOf(j.site)!; const l = s.libs.find((x) => x.title === j.title) ?? addLib(s, String(j.title))
              if (j.marker) put(s, `${l.path}/_camerarecorder.json`, Buffer.from(JSON.stringify({ schema: 'camera-recorder-library/1', library: l.title, createdBy: 'admin@contoso.example' })).toString('base64'), 'admin')
              return send({ success: true, data: l })
            }
            if (j.op === '__tamper') {    // flips one byte of a stored file (to test the integrity check)
              const f = files.get(key(String(j.site), String(j.path))); if (!f) return send({ success: false })
              const b = Buffer.from(f.b64, 'base64'); b[Math.min(b.length - 1, 64)] ^= 0xff; f.b64 = b.toString('base64')
              return send({ success: true })
            }
            if (j.op === '__readmode') { readMode = String(j.mode ?? ''); return send({ success: true }) }
            if (j.op === '__failread') { failRead = j.match ? new RegExp(String(j.match), 'i') : null; return send({ success: true }) }   // reads of matching files fail
            if (j.op === '__read') { const f = files.get(key(String(j.site), String(j.path))); return send(f ? { success: true, text: Buffer.from(f.b64, 'base64').toString('utf8') } : { success: false }) }
            // `wire` = what the SDK would put on the wire: raw bytes, or the JSON text of the value (stored verbatim).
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
/**
 * Background replacement (Testimonial mode): the MediaPipe WebAssembly files are served from the app itself -
 * dist/mediapipe/wasm - next to the model in public/mediapipe. Nothing is loaded from a CDN. Build with
 * CR_NO_MEDIAPIPE=1 to leave the files out (about 10 MB less); the mode then always uses its Studio frame layout.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url))
function mediapipeFiles(): Plugin {
  const dir = path.resolve(HERE, 'node_modules/@mediapipe/tasks-vision/wasm')
  const names = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']
  const off = process.env.CR_NO_MEDIAPIPE === '1'
  return {
    name: 'mediapipe-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/mediapipe\/wasm\/([\w.]+)(?:\?.*)?$/.exec(req.url ?? '')
        if (!m || !names.includes(m[1])) return next()
        const f = path.join(dir, m[1])
        if (off || !fs.existsSync(f)) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', m[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
        fs.createReadStream(f).pipe(res)
      })
    },
    generateBundle() {
      if (off) return
      for (const n of names) { const f = path.join(dir, n); if (fs.existsSync(f)) this.emitFile({ type: 'asset', fileName: `mediapipe/wasm/${n}`, source: fs.readFileSync(f) }) }
    },
    closeBundle() {
      if (off) { try { fs.rmSync(path.resolve(HERE, 'dist/mediapipe'), { recursive: true, force: true }) } catch { /* nothing to remove */ } }
    },
  }
}

function brandTitle(): Plugin {
  return {
    name: 'brand-title',
    transformIndexHtml(html) {
      try {
        const b = JSON.parse(readFileSync(new URL('./src/brand/brand.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')) as { orgName?: string; appName?: string }
        const name = [b.orgName, b.appName || 'Camera Recorder'].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ').replace(/[<>&]/g, '')
        return html.replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
      } catch { return html }
    },
  }
}

/**
 * Which connections does power.config.json attach to the app, and under which data-source names? Read at build time so
 * the app can tell "no connectors" (Local mode) from "SharePoint is attached but its actions were not generated".
 * Only connector ids and data-source names are taken - no ids of connections, environments or the app.
 */
function appConnections(): { api: string; names: string[] }[] {
  try {
    const text = readFileSync(new URL('./power.config.json', import.meta.url), 'utf8').replace(/^﻿/, '')
    const out = new Map<string, Set<string>>()
    const names = (v: unknown, into: Set<string>, depth = 0) => {
      if (depth > 4 || v == null) return
      if (typeof v === 'string') { if (v && v.length < 120 && !/^\/providers\//.test(v)) into.add(v) }
      else if (Array.isArray(v)) v.forEach((x) => names(typeof x === 'object' && x ? ((x as any).name ?? (x as any).dataSourceName ?? (x as any).displayName) : x, into, depth + 1))
      else if (typeof v === 'object') Object.keys(v as object).forEach((k) => into.add(k))
    }
    const walk = (v: unknown, depth = 0) => {
      if (!v || typeof v !== 'object' || depth > 8) return
      if (!Array.isArray(v)) {
        const o = v as Record<string, unknown>
        const api = Object.values(o).map((x) => (typeof x === 'string' ? /shared_[a-z0-9_]+/i.exec(x)?.[0] : undefined)).find(Boolean)
        if (api) {
          const set = out.get(api.toLowerCase()) ?? new Set<string>()
          for (const [k, x] of Object.entries(o)) if (/^(dataSources?|dataSourceNames?|tables?)$/i.test(k)) names(x, set)
          out.set(api.toLowerCase(), set)
        }
      }
      Object.values(v as object).forEach((x) => walk(x, depth + 1))
    }
    walk(JSON.parse(text))
    for (const m of text.matchAll(/shared_[a-z0-9_]+/gi)) if (!out.has(m[0].toLowerCase())) out.set(m[0].toLowerCase(), new Set())
    return [...out].map(([api, set]) => ({ api, names: [...set] }))
  } catch { return [] }     // no power.config.json: a plain dev build
}

/** Build-time manifest for Diagnostics: which generated files existed when the app was built (names and sizes only). */
function schemaManifest(): { files: string[]; config: string } {
  const files: string[] = []
  const walk = (dir: string, depth = 0) => {
    if (depth > 5 || files.length > 200) return
    let names: string[] = []
    try { names = readdirSync(new URL(dir, import.meta.url)) } catch { return }
    for (const n of names) {
      const rel = `${dir}${n}`
      try { const st = statSync(new URL(rel, import.meta.url)); if (st.isDirectory()) walk(`${rel}/`, depth + 1); else files.push(`${rel.replace(/^\.\//, '')} (${st.size} B)`) } catch { /* ignore */ }
    }
  }
  walk('./.power/'); walk('./src/generated/')
  let config = 'power.config.json: not present at build time'
  try {
    const j = JSON.parse(readFileSync(new URL('./power.config.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''))
    const refs = j.connectionReferences && typeof j.connectionReferences === 'object' ? Object.values(j.connectionReferences as Record<string, any>).map((r: any) => `${String(r?.id ?? r?.apiId ?? r?.api ?? '?').split('/').pop()} [${[].concat(r?.dataSources ?? r?.dataSourceNames ?? []).join(', ')}]`) : []
    const db = j.databaseReferences && typeof j.databaseReferences === 'object' ? Object.values(j.databaseReferences as Record<string, any>).flatMap((r: any) => Object.keys(r?.dataSources ?? {})) : []
    config = `power.config.json: keys [${Object.keys(j).join(', ')}]; connectionReferences: ${refs.join('; ') || 'none'}; Dataverse tables: ${db.join(', ') || 'none'}`
  } catch { /* keep the default text */ }
  return { files, config }
}

export default defineConfig({
  define: { __SCHEMA_MANIFEST__: JSON.stringify(schemaManifest()), __CONNECTIONS__: JSON.stringify(appConnections()), __VERSION__: JSON.stringify(pkg.version), __BUILD__: JSON.stringify(`v${pkg.version} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`) },
  base: './',
  plugins: [react(), fakeCloud(), brandTitle(), mediapipeFiles()],
  server: { host: '127.0.0.1', port: 3000 },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 }   // one script on purpose: simplest for pac code push,
})
