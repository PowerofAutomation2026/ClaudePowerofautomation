/**
 * Company branding. Nothing about a company is drawn or hard-coded here: the organisation supplies its own
 * brand-approved files in `src/brand/` (logo.svg | logo.png, logo-mark.svg | logo-mark.png, brand.json). They are
 * compiled INTO the app bundle, so the brand never depends on a request at run time.
 * A user can additionally upload a logo and pick colours in Settings > Branding (kept in their own OneDrive).
 */
import { capturePayload } from './dev'
import { lsDel, lsGet, lsSet, onScopeChange } from './scope'
import { settingsStore } from './settings'
import { createStore } from './store'

export interface BrandColors { primary: string; primaryDark: string; accent: string }
export interface Brand extends BrandColors { orgName: string; appName: string; footerText: string }
export interface BrandState { packaged: Brand; logo: string; mark: string; packagedLogo: string; packagedMark: string; uploaded: boolean; loaded: boolean; source: string }

/** Neutral look used when no brand.json is packaged (the original violet / cyan theme stays untouched). */
const NEUTRAL: Brand = { orgName: '', appName: 'Video Recorder', primary: '', primaryDark: '', accent: '', footerText: '' }
export const brandStore = createStore<BrandState>({ packaged: NEUTRAL, logo: '', mark: '', packagedLogo: '', packagedMark: '', uploaded: false, loaded: false, source: 'not loaded' })

// ---------------------------------------------------------------- colour maths (sRGB, WCAG 2.x)
type RGB = [number, number, number]
const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i
export const isHex = (s: unknown): s is string => typeof s === 'string' && HEX.test(s.trim())
const rgb = (hex: string): RGB => { let h = hex.trim().replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB }
const hex = (c: RGB) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB) }
const rgba = (c: string, a: number) => `rgba(${rgb(c).join(', ')}, ${a})`
const lum = (c: string) => { const [r, g, b] = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** WCAG contrast ratio of two colours (1..21). */
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
/** Moves `c` towards black or white until it reaches `min` contrast against `bg`. */
const readable = (c: string, bg: string, min: number) => {
  const to = lum(bg) > 0.4 ? '#000000' : '#ffffff'
  let out = c
  for (let t = 0.08; contrast(out, bg) < min && t <= 1; t += 0.08) out = mix(c, to, t)
  return out
}
/** Text colour for labels on the brand colour: white when it reaches 4.5:1 on both gradient ends, else near-black. */
export const onColor = (a: string, b = a) => {
  const dark = '#161a22'
  const white = Math.min(contrast('#ffffff', a), contrast('#ffffff', b)), black = Math.min(contrast(dark, a), contrast(dark, b))
  return white >= 4.5 || white >= black ? '#ffffff' : dark
}

// ---------------------------------------------------------------- effective brand
export const brandColors = (): BrandColors | null => {
  const u = settingsStore.get().brandColors, p = brandStore.get().packaged
  const c = u && isHex(u.primary) && isHex(u.primaryDark) && isHex(u.accent) ? u : p
  return isHex(c.primary) ? { primary: c.primary, primaryDark: isHex(c.primaryDark) ? c.primaryDark : mix(c.primary, '#000000', 0.18), accent: isHex(c.accent) ? c.accent : '#1f2b3d' } : null
}
export const orgName = () => brandStore.get().packaged.orgName.trim()
export const appName = () => brandStore.get().packaged.appName.trim() || 'Video Recorder'
/** "<orgName> Video Recorder" (or just the app name when no organisation is configured). */
export const fullName = () => [orgName(), appName()].filter(Boolean).join(' ')
export const initialsOf = (s: string) => (s.match(/[A-Z0-9]/g)?.join('') || s).slice(0, 3).toUpperCase()
/** What is burned into the video: optional "<orgName> internal" prefix, then the person's name. */
export const watermarkText = (person: string) => (settingsStore.get().watermarkOrg && orgName() ? `${orgName()} internal · ${person}` : person)

const VARS = ['--rail-bg', '--hero-a', '--hero-b', '--grad-start', '--accent', '--accent-2', '--accent-soft', '--on-accent', '--grad-mid', '--grad-end', '--focus', '--rec-a', '--rec-b', '--rec-text', '--rec-glow', '--bg', '--bg-2', '--surface-solid', '--blob-1', '--blob-2', '--blob-3', '--info-soft', '--brand-ink']
/** Turns the brand colours into the CSS variables the stylesheet uses - separately tuned for the dark and the light theme. */
export function applyBrand() {
  const root = document.documentElement
  const c = brandColors()
  document.title = fullName() + (capturePayload ? ' - screen capture' : '')
  if (!c) { VARS.forEach((v) => root.style.removeProperty(v)); delete root.dataset.brand; return }
  root.dataset.brand = '1'
  const dark = root.dataset.theme === 'dark'
  const set = (k: string, v: string) => root.style.setProperty(k, v)
  const on = onColor(c.primary, c.primaryDark)
  if (dark) {
    const bg = mix(c.accent, '#000000', 0.66), bg2 = mix(c.accent, '#000000', 0.46)
    set('--bg', bg); set('--bg-2', bg2); set('--surface-solid', mix(c.accent, '#000000', 0.3))
    set('--accent', readable(c.primary, bg2, 4.5))                       // icons, active states and text accents on dark surfaces
    set('--accent-2', readable(mix(c.primary, '#ffffff', 0.45), bg2, 7)) // links, secondary accents
    set('--focus', readable(mix(c.primary, '#ffffff', 0.5), bg2, 4.5))
    set('--accent-soft', rgba(c.primary, 0.17)); set('--info-soft', rgba(c.primary, 0.12))
    set('--blob-1', rgba(c.primary, 0.2)); set('--blob-2', rgba(mix(c.accent, '#ffffff', 0.3), 0.3)); set('--blob-3', rgba(c.primaryDark, 0.12))
    set('--brand-ink', '#ffffff')
    set('--rail-bg', mix(c.accent, '#000000', 0.42)); set('--hero-a', mix(c.accent, '#000000', 0.12)); set('--hero-b', mix(c.accent, '#000000', 0.38))
  } else {
    const bg = mix(c.accent, '#ffffff', 0.94), bg2 = mix(c.accent, '#ffffff', 0.89)
    set('--bg', bg); set('--bg-2', bg2); set('--surface-solid', '#ffffff')
    set('--accent', readable(c.primaryDark, '#ffffff', 4.5))             // orange as TEXT on white needs the darker shade
    set('--accent-2', readable(c.accent, '#ffffff', 7))                  // navy links
    set('--focus', readable(c.accent, bg, 4.5))
    set('--accent-soft', rgba(c.primary, 0.13)); set('--info-soft', rgba(c.accent, 0.08))
    set('--blob-1', rgba(c.primary, 0.2)); set('--blob-2', rgba(c.accent, 0.12)); set('--blob-3', rgba(c.primary, 0.1))
    set('--brand-ink', readable(c.accent, bg, 7))
    set('--rail-bg', c.accent); set('--hero-a', c.accent); set('--hero-b', mix(c.accent, '#000000', 0.3))
  }
  // Filled brand surfaces (primary buttons, the record button, the avatar) always use the true brand colours.
  set('--grad-start', c.primary); set('--grad-mid', c.primary); set('--grad-end', c.primaryDark); set('--on-accent', on)
  set('--rec-a', c.primary); set('--rec-b', c.primaryDark); set('--rec-text', on); set('--rec-glow', rgba(c.primary, 0.45))
}

// ---------------------------------------------------------------- loading
// The brand is part of the bundle (src/brand): no request has to succeed for the app to show the right name, colours and logo.
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const parseBrand = (j: Partial<Brand>, base: Brand): Brand => ({
  orgName: j.orgName === undefined ? base.orgName : str(j.orgName, 40), appName: str(j.appName, 40) || base.appName,
  primary: isHex(j.primary) ? j.primary.trim() : base.primary, primaryDark: isHex(j.primaryDark) ? j.primaryDark.trim() : base.primaryDark,
  accent: isHex(j.accent) ? j.accent.trim() : base.accent, footerText: j.footerText === undefined ? base.footerText : str(j.footerText, 120),
})
const bundledJson = Object.values(import.meta.glob('../brand/brand.json', { eager: true, import: 'default' }))[0] as Partial<Brand> | undefined
const bundledFiles = import.meta.glob('../brand/logo*.{svg,png,jpg,jpeg,webp}', { eager: true, query: '?inline', import: 'default' }) as Record<string, string>
const bundledImage = (name: string) => { for (const ext of ['svg', 'png', 'webp', 'jpg', 'jpeg']) { const v = bundledFiles[`../brand/${name}.${ext}`]; if (typeof v === 'string' && v.startsWith('data:')) return v } return '' }
const BUNDLED: Brand = bundledJson ? parseBrand(bundledJson, NEUTRAL) : NEUTRAL
const BUNDLED_LOGO = bundledImage('logo'), BUNDLED_MARK = bundledImage('logo-mark')
export const logoIsPlaceholder = () => { const l = brandStore.get().logo; try { return l.startsWith('data:image/svg') && /PLACEHOLDER/.test(l.includes(';base64,') ? atob(l.split(',')[1]) : decodeURIComponent(l)) } catch { return false } }
brandStore.set({ packaged: BUNDLED, logo: BUNDLED_LOGO, mark: BUNDLED_MARK || BUNDLED_LOGO, packagedLogo: BUNDLED_LOGO, packagedMark: BUNDLED_MARK, uploaded: false, loaded: true, source: bundledJson ? 'bundled' : 'none (neutral theme)' })

function refreshLogo() {
  const up = lsGet<string>('brandLogoData', '')
  const wanted = !!settingsStore.get().brandLogo && up.startsWith('data:image/')
  brandStore.set((b) => ({ ...b, uploaded: wanted, logo: wanted ? up : b.packagedLogo, mark: wanted ? up : b.packagedMark || b.packagedLogo }))
}
/** Where the brand shown right now comes from (Diagnostics). */
export const brandSource = () => { const b = brandStore.get(), s = settingsStore.get(); return `${b.source}${b.uploaded ? ' + logo from OneDrive (Settings > Branding)' : ''}${s.brandColors ? ' + colours from Settings' : ''}` }
const brandUrl = (file: string) => new URL(`brand/${file}`, document.baseURI).href
const asDataUrl = async (url: string): Promise<string> => {
  const r = await fetch(url, { cache: 'no-cache' })
  if (!r.ok) return ''
  const b = await r.blob()
  if (!/^image\//.test(b.type) || b.size > 600 * 1024) return ''
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => res(''); fr.readAsDataURL(b) })
}
/**
 * Applies the bundled brand at once, then looks for an OPTIONAL runtime override next to the app (brand/override.json:
 * any brand.json key, plus "logo" / "logoMark" file names in the same folder). The app never depends on that request.
 */
export async function loadBrand(): Promise<void> {
  refreshLogo()
  applyBrand()
  if (adopted) return
  try {
    const r = await fetch(brandUrl('override.json'), { cache: 'no-cache' })
    if (!r.ok) return
    const j = (await r.json()) as Partial<Brand> & { logo?: string; logoMark?: string }
    if (!j || typeof j !== 'object' || !Object.keys(j).length || adopted) return
    const safe = (n: unknown) => (typeof n === 'string' && /^[\w.-]+\.(svg|png|jpe?g|webp)$/i.test(n) ? n : '')
    const [logo, mark] = await Promise.all([safe(j.logo) ? asDataUrl(brandUrl(safe(j.logo))).catch(() => '') : '', safe(j.logoMark) ? asDataUrl(brandUrl(safe(j.logoMark))).catch(() => '') : ''])
    brandStore.set((b) => ({ ...b, packaged: parseBrand(j, b.packaged), packagedLogo: logo || b.packagedLogo, packagedMark: mark || (logo ? '' : b.packagedMark), source: 'runtime override (brand/override.json) over the bundled brand' }))
    refreshLogo()
    applyBrand()
  } catch { /* no override, offline, or blocked by the host's policy: the bundled brand stays */ }
}
/** Brand handed over to the capture pop-out by the main window. */
let adopted = false
export function adoptBrand(b: { packaged: Brand; logo: string; colors: BrandColors | null }) {
  adopted = true
  brandStore.set((s) => ({ ...s, packaged: { ...b.packaged, ...(b.colors ?? {}) }, logo: b.logo || s.logo, mark: b.logo || s.mark, loaded: true, source: 'handed over by the main window' }))
  applyBrand()
}
export const MAX_LOGO_BYTES = 400 * 1024
export const LOGO_TYPES: Record<string, string> = { 'image/svg+xml': 'svg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
/** Remembers an uploaded logo for this user on this device ('' removes it). The OneDrive copy is handled by services/brandcloud. */
export function setUploadedLogo(dataUrl: string) { if (dataUrl) lsSet('brandLogoData', dataUrl); else lsDel('brandLogoData'); refreshLogo() }
export const uploadedLogoData = () => lsGet<string>('brandLogoData', '')

let lastKey = ''
settingsStore.subscribe(() => {
  const s = settingsStore.get()
  const key = `${s.theme}|${JSON.stringify(s.brandColors)}|${s.brandLogo}`
  if (key === lastKey) return
  lastKey = key
  refreshLogo(); applyBrand()
})
onScopeChange(() => { lastKey = ''; refreshLogo(); applyBrand() })
