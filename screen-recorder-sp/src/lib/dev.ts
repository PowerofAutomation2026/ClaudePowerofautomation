/** Development-only switches. Everything here is compiled away in production builds (import.meta.env.DEV === false). */
const params = (() => { try { return new URLSearchParams(window.location.search) } catch { return new URLSearchParams() } })()

/** `?fakecloud=1` : an in-memory "fake OneDrive" served by the Vite dev server replaces the connectors. `?fakecloud=nolist` also breaks folder listing. */
export const fakeCloud: string | null = import.meta.env.DEV ? params.get('fakecloud') : null
/** `?user=alice` : pretend to be another signed-in user (dev only). */
export const devUser: string | null = import.meta.env.DEV ? params.get('user') : null

/** Capture pop-out: `#vrcapture=<base64url JSON>` makes the app render only the minimal recorder window. */
export interface CapturePayload {
  nonce: string
  mode: 'screen' | 'both'
  micOn: boolean; micId: string; cameraId: string
  systemAudio: boolean
  corner: 'tl' | 'tr' | 'bl' | 'br'
  quality: 'compact' | 'hd' | 'fhd'
  watermark: string | null
  countdown: boolean
  maxMinutes: number
  captions: boolean
  softFocus: boolean
  theme: 'dark' | 'light'
  camShape?: 'circle' | 'rounded' | 'side'; camBorder?: boolean; camFilter?: 'none' | 'warm' | 'bw' | 'contrast'
  noiseSuppression?: boolean; echoCancellation?: boolean
  introCard?: boolean; outroCard?: boolean; cardTitle?: string; presenter?: string
}
const b64u = {
  enc: (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))),
}
export const captureHash = (p: CapturePayload) => `#vrcapture=${b64u.enc(JSON.stringify(p))}`
export const capturePayload: CapturePayload | null = (() => {
  try {
    const m = /[#&]vrcapture=([A-Za-z0-9_-]+)/.exec(window.location.hash)
    if (!m) return null
    const p = JSON.parse(b64u.dec(m[1])) as CapturePayload
    return p && typeof p.nonce === 'string' && (p.mode === 'screen' || p.mode === 'both') ? p : null
  } catch { return null }
})()
