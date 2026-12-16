/** Development-only switches. Everything here is compiled away in production builds (import.meta.env.DEV === false). */
const params = (() => { try { return new URLSearchParams(window.location.search) } catch { return new URLSearchParams() } })()

/** `?fakecloud=1` : an in-memory "fake SharePoint" served by the Vite dev server replaces the connectors (variants: see README). */
export const fakeCloud: string | null = import.meta.env.DEV ? params.get('fakecloud') : null
/** `?user=alice` : pretend to be another signed-in user (dev only). */
/** DEV ONLY: `&dv=admin|user|norole` adds a fake Dataverse environment-variable store to the fake cloud. */
export const fakeDv: string | null = import.meta.env.DEV ? params.get('dv') : null
export const devUser: string | null = import.meta.env.DEV ? params.get('user') : null

/** Capture pop-out: `#srcapture=<base64url JSON>` makes the app render only the minimal recorder window. */
export interface CapturePayload {
  nonce: string
  micOn: boolean; micId: string
  systemAudio: boolean
  quality: 'compact' | 'hd' | 'fhd'
  watermark: string | null
  countdown: boolean
  maxMinutes: number
  captions: boolean
  autoPause: boolean
  region?: boolean
  theme: 'dark' | 'light'
  noiseSuppression?: boolean; echoCancellation?: boolean
  introCard?: boolean; outroCard?: boolean; cardTitle?: string; presenter?: string
  startAt?: number          // scheduled start (epoch ms)
}
const b64u = {
  enc: (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))),
}
export const captureHash = (p: CapturePayload) => `#srcapture=${b64u.enc(JSON.stringify(p))}`
export const capturePayload: CapturePayload | null = (() => {
  try {
    const m = /[#&]srcapture=([A-Za-z0-9_-]+)/.exec(window.location.hash)
    if (!m) return null
    const p = JSON.parse(b64u.dec(m[1])) as CapturePayload
    return p && typeof p.nonce === 'string' ? p : null
  } catch { return null }
})()

/** "Request a recording": `?request=<base64url JSON>` pre-fills the next recording. Works in production too. */
export interface RecordingRequest { title: string; tags: string[]; from: string; note?: string; category?: string }
export const encodeRequest = (r: RecordingRequest) => b64u.enc(JSON.stringify(r))
export function decodeRequest(raw: string | null): RecordingRequest | null {
  if (!raw || raw.length > 4000) return null
  try {
    const j = JSON.parse(b64u.dec(raw)) as Partial<RecordingRequest>
    if (!j || typeof j.title !== 'string') return null
    return { title: j.title.slice(0, 120), tags: Array.isArray(j.tags) ? j.tags.map(String).slice(0, 12).map((t) => t.slice(0, 30)) : [], from: String(j.from ?? '').slice(0, 120), note: j.note ? String(j.note).slice(0, 400) : undefined, category: j.category ? String(j.category).slice(0, 20) : undefined }
  } catch { return null }
}
export const incomingRequest: RecordingRequest | null = decodeRequest(params.get('request'))
/** A pasted request: the whole link or just the code after `request=`. */
export const parseRequestInput = (text: string): RecordingRequest | null => {
  const t = text.trim()
  const m = /[?&#]request=([A-Za-z0-9_-]+)/.exec(t)
  return decodeRequest(m ? m[1] : t)
}
