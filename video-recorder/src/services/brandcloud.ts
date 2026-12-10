/** Uploaded logo: kept in the user's own OneDrive (`<folder>/brand/logo.<ext>`) and cached on this device. */
import { audit } from '../lib/audit'
import { LOGO_TYPES, MAX_LOGO_BYTES, setUploadedLogo, uploadedLogoData } from '../lib/brand'
import { log } from '../lib/oplog'
import { cleanFolder, settingsStore } from '../lib/settings'
import * as cloud from './cloud'

const brandFolder = () => `${cleanFolder(settingsStore.get().folder)}/brand`
const toDataUrl = (blob: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob) })
const mimeOf = (name: string) => Object.entries(LOGO_TYPES).find(([, ext]) => name.toLowerCase().endsWith(`.${ext}`))?.[0] ?? 'image/png'

/** Returns where the logo was stored. Throws a readable message for unsuitable files. */
export async function uploadBrandLogo(file: File): Promise<string> {
  const ext = LOGO_TYPES[file.type] ?? (/\.svg$/i.test(file.name) ? 'svg' : '')
  if (!ext) throw new Error('Use an SVG, PNG, JPEG or WebP image.')
  if (file.size > MAX_LOGO_BYTES) throw new Error(`The logo is larger than ${Math.round(MAX_LOGO_BYTES / 1024)} KB. Use an SVG or a smaller PNG.`)
  const mime = ext === 'svg' ? 'image/svg+xml' : file.type
  const blob = new Blob([await file.arrayBuffer()], { type: mime })
  const name = `logo.${ext}`
  let where = 'this device'
  if (cloud.cloudAvailable) { await cloud.writeByPath(brandFolder(), name, blob); where = `your OneDrive (${brandFolder()}/${name})` }
  setUploadedLogo(await toDataUrl(blob))
  settingsStore.set((s) => ({ ...s, brandLogo: name }))
  audit('settings changed', 'Brand logo', `uploaded ${file.name}`)
  return where
}
export function removeBrandLogo() {
  if (!settingsStore.get().brandLogo) return
  settingsStore.set((s) => ({ ...s, brandLogo: '' }))
  setUploadedLogo('')
  audit('settings changed', 'Brand logo', 'back to the packaged logo')
}
/** After sign-in: fetch the uploaded logo from OneDrive when this device does not have it yet. */
export async function syncBrandLogo(): Promise<void> {
  const name = settingsStore.get().brandLogo
  if (!name || uploadedLogoData() || !cloud.cloudAvailable) return
  try {
    const raw = await cloud.readByPath(`${brandFolder()}/${name}`)
    if (raw == null) { log('brand: the uploaded logo is no longer in OneDrive - using the packaged logo'); return }
    setUploadedLogo(await toDataUrl(await cloud.toBlob(raw, mimeOf(name))))
    log(`brand: logo loaded from OneDrive (${name})`)
  } catch (e) { log(`brand: could not load the uploaded logo - ${String((e as Error)?.message ?? e)}`) }
}
