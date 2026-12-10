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

/** "1.2" of "1.2.0": the tour and the What's-new dialog are shown once per minor version. */
export const RELEASE = __VERSION__.split('.').slice(0, 2).join('.')
export const tourDue = () => settingsStore.get().tourVersion !== RELEASE
export const whatsNewDue = () => settingsStore.get().seenVersion !== RELEASE

const NEWS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'screen', title: 'Screen recording, fixed', text: 'Screen and Screen + Camera are now recorded through a fixed-size picture as WebM, so resizing a window can no longer break the file. A recording is never thrown away.' },
  { icon: 'script', title: 'Teleprompter', text: 'A scrolling script over the picture - only you see it. Speed, text size and mirror mode.' },
  { icon: 'wand', title: 'Branded title cards', text: 'Optional three-second intro and outro cards with your title, name and date.' },
  { icon: 'camera', title: 'Camera styles and filters', text: 'Circle, rounded or side panel, a brand-colour border, warm / black-and-white / vivid filters, noise suppression.' },
  { icon: 'laser', title: 'Laser pointer', text: 'Point at things while recording: a glowing trail that fades by itself.' },
  { icon: 'qr', title: 'QR code sharing', text: 'Show a QR code of the organization link - generated on your device.' },
  { icon: 'gif', title: 'GIF export', text: 'Save 5 to 15 seconds of a recording as an animated GIF for chat or email.' },
  { icon: 'note', title: 'Notes and reactions', text: 'Pin notes and reactions to moments of a video; they show as markers under the player.' },
  { icon: 'flame', title: 'Streak and weekly goal', text: 'The dashboard shows your recording streak and progress towards your weekly goal.' },
  { icon: 'sun', title: 'New look', text: 'A lighter, bolder brand theme is now the default. The dark theme is one click away (top right).' },
]
/** Shown once per user after an update (and any time from the version badge). */
export function WhatsNew({ onClose }: { onClose: (tour: boolean) => void }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="wn-title" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(false) }}>
      <div className="whatsnew card">
        <div className="wn-head">
          <BrandLogo size={44} />
          <div><span className="ver-chip">Version {__VERSION__}</span><h2 id="wn-title">What's new in v{RELEASE}</h2></div>
          <button className="icon-btn" onClick={() => onClose(false)} aria-label="Close"><Icon name="x" /></button>
        </div>
        <ul className="wn-list">
          {NEWS.map((n) => <li key={n.title}><span className="wn-ic"><Icon name={n.icon} size={18} /></span><span><b>{n.title}</b><small>{n.text}</small></span></li>)}
        </ul>
        <div className="row between wn-foot">
          <span className="hint">You can open this again from the version badge at the top.</span>
          <div className="row gap6">
            <button className="btn" onClick={() => onClose(true)}><Icon name="sparkle" size={15} />Take the tour</button>
            <button className="btn primary" autoFocus onClick={() => onClose(false)}>Got it</button>
          </div>
        </div>
      </div>
    </div>
  )
}

const STEPS: { icon: IconName; title: string; text: string; page: Page }[] = [
  { icon: 'record', title: 'Record in one click', text: 'Record in one click: camera, screen, or screen with your camera. Press R anywhere to start, P to pause, B to drop a bookmark.', page: 'record' },
  { icon: 'script', title: 'Look prepared', text: 'Turn on the teleprompter for a scrolling script only you can see, add a branded intro and outro card, and pick a camera style and filter.', page: 'record' },
  { icon: 'scissors', title: 'Point, draw, polish', text: 'Use the pen, highlighter and laser pointer while recording, let live captions build a searchable transcript, and trim before you save.', page: 'record' },
  { icon: 'library', title: 'Everything in your library', text: 'Recordings live in your own OneDrive, so they are there on every device. Add notes and reactions to moments, export a GIF, star favourites.', page: 'library' },
  { icon: 'shield', title: 'Private by default', text: 'Only you see your recordings. Share one with an organization link, a QR code, to Teams or by email when you decide to.', page: 'settings' },
]
export function Tour() {
  const due = useStore(settingsStore).tourVersion !== RELEASE
  const brand = useStore(brandStore)
  const [i, setI] = useState(0)
  if (!due) return null
  const done = () => { settingsStore.set((s) => ({ ...s, toured: true, tourVersion: RELEASE })); go('dashboard') }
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
