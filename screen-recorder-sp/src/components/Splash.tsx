/** Animated loading screen with the brand: shown while the user and the storage location are being resolved. */
import { useEffect, useState } from 'react'
import { brandStore, fullName } from '../lib/brand'
import { useStore } from '../lib/store'
import { BrandLogo } from './Brand'

export function Splash({ ready, status }: { ready: boolean; status: string }) {
  const b = useStore(brandStore).packaged
  const [minDone, setMinDone] = useState(false)
  const [gone, setGone] = useState(false)
  useEffect(() => { const t = setTimeout(() => setMinDone(true), 900); return () => clearTimeout(t) }, [])
  const leaving = ready && minDone
  useEffect(() => { if (!leaving) return; const t = setTimeout(() => setGone(true), 480); return () => clearTimeout(t) }, [leaving])
  if (gone) return null
  return (
    <div className={`splash${leaving ? ' out' : ''}`} role="status" aria-live="polite" aria-label={`${fullName()} is starting`} data-testid="splash">
      <div className="splash-rings" aria-hidden="true"><i /><i /><i /></div>
      <div className="splash-core">
        <div className="splash-logo"><BrandLogo size={72} /></div>
        <div className="splash-name">{b.orgName && <b>{b.orgName}</b>}<span>{b.appName}</span></div>
        <div className="splash-rec" aria-hidden="true"><i />REC</div>
        <div className="splash-bar" aria-hidden="true"><i /></div>
        <p>{status}</p>
      </div>
      {b.footerText && <small>{b.footerText}</small>}
    </div>
  )
}
