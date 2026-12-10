/** First-run tour and the confetti shown after the very first saved recording. */
import { useEffect, useState } from 'react'
import { settingsStore } from '../lib/settings'
import { createStore, useStore } from '../lib/store'
import { go } from '../lib/ui'
import type { Page } from '../types'
import { Icon, type IconName } from './Icon'
import { BrandLogo } from './Brand'
import { brandStore, fullName } from '../lib/brand'

const confettiStore = createStore(0)
/** Confetti - once per user, on their first save. */
export function celebrate() {
  if (settingsStore.get().celebrated) return
  settingsStore.set((s) => ({ ...s, celebrated: true }))
  confettiStore.set(Date.now())
}

const COLORS = ['#8b7bff', '#38bdf8', '#4ade80', '#ffd166', '#ff4d67', '#f472b6']
export function Confetti() {
  const at = useStore(confettiStore)
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!at) return
    setShow(true)
    const t = setTimeout(() => setShow(false), 3600)
    return () => clearTimeout(t)
  }, [at])
  if (!show) return null
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: 70 }, (_, i) => (
        <i key={i} style={{ left: `${(i * 37) % 100}%`, background: COLORS[i % COLORS.length], animationDelay: `${(i % 12) * 0.06}s`, animationDuration: `${2.2 + (i % 5) * 0.28}s`, transform: `rotate(${i * 47}deg)`, width: 7 + (i % 4) * 2, height: 10 + (i % 3) * 4 }} />
      ))}
      <div className="confetti-msg" role="status"><Icon name="sparkle" size={22} />First recording saved!</div>
    </div>
  )
}

const STEPS: { icon: IconName; title: string; text: string; page: Page }[] = [
  { icon: 'record', title: 'Record in one click', text: 'Record in one click: camera, screen, or screen with a camera bubble. Press R anywhere to start, P to pause, B to drop a bookmark.', page: 'record' },
  { icon: 'scissors', title: 'Polish before you save', text: 'Trim the start and end, draw on the picture while recording, and let live captions build a searchable transcript.', page: 'record' },
  { icon: 'library', title: 'Everything in your library', text: 'Recordings live in your own OneDrive, so they are there on every device. Star favourites, group them in collections, search what was said.', page: 'library' },
  { icon: 'shield', title: 'Private by default', text: 'Only you see your recordings. Share one with an organization link, to Teams or by email when you decide to.', page: 'settings' },
]
export function Tour() {
  const toured = useStore(settingsStore).toured
  const brand = useStore(brandStore)
  const [i, setI] = useState(0)
  if (toured) return null
  const done = () => { settingsStore.set((s) => ({ ...s, toured: true })); go('dashboard') }
  const st = STEPS[i]
  const last = i === STEPS.length - 1
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour card">
        {i === 0 && brand.logo ? <div className="tour-logo"><BrandLogo size={64} /></div> : <div className="tour-ic"><Icon name={st.icon} size={34} /></div>}
        <h2 id="tour-title">{i === 0 ? `Welcome to ${fullName()}` : st.title}</h2>
        <p>{st.text}</p>
        <div className="tour-dots" aria-label={`Step ${i + 1} of ${STEPS.length}`}>{STEPS.map((_, n) => <i key={n} className={n === i ? 'on' : ''} />)}</div>
        <div className="row between">
          <button className="btn" onClick={done}>Skip</button>
          <div className="row gap6">
            {i > 0 && <button className="btn" onClick={() => setI(i - 1)}>Back</button>}
            <button className="btn primary" autoFocus onClick={() => (last ? done() : setI(i + 1))}>{last ? 'Get started' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
