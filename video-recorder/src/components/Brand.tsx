import { brandStore, fullName } from '../lib/brand'
import { useStore } from '../lib/store'

/** The organisation's logo (packaged in public/brand or uploaded in Settings); the app's neutral mark when there is none. */
export function BrandLogo({ kind = 'logo', size = 34 }: { kind?: 'logo' | 'mark'; size?: number }) {
  const b = useStore(brandStore)
  const src = kind === 'mark' ? b.mark || b.logo : b.logo || b.mark
  if (!src) return <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true"><span /></span>
  return <img className={`brand-logo ${kind}`} src={src} alt={`${fullName()} logo`} style={{ height: size }} draggable={false} />
}
/** "<orgName> Video Recorder" with the organisation name emphasised. */
export function BrandName() {
  const b = useStore(brandStore).packaged
  return <span className="brand-name">{b.orgName && <b>{b.orgName} </b>}{b.appName || 'Video Recorder'}</span>
}
