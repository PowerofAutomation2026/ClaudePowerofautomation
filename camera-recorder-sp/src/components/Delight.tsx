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

const COLORS = ['#ef7622', '#ffb066', '#1f2b3d', '#4f6a94', '#ffd166', '#ffffff']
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
  { icon: 'sparkle', title: 'New in 1.1: Testimonial mode', text: 'A branded studio look: the person on a brand background (or in the Studio frame), an animated name bar, question cards that become chapters, intro and outro.' },
  { icon: 'bolt', title: 'New in 1.1: Social media mode', text: 'Vertical 9:16, square or 4:5 clips with big word-by-word captions, a hook title, a progress bar, an end card with a QR code - then "Download for social" and "Copy caption text".' },
  { icon: 'film', title: 'Pick the mode on the Record page', text: 'Three cards - Standard, Testimonial, Social media. Standard is the camera exactly as before. The library shows the mode as a badge and can filter by it.' },
  { icon: 'settings', title: 'Set up once, for everyone', text: 'An administrator chooses the SharePoint site one time. After that every user saves there - nobody is asked again.' },
  { icon: 'record', title: 'Recording always starts', text: 'Press Start and the camera records. Filters, presets and other extras are under More options.' },
  { icon: 'site', title: 'Saved to SharePoint', text: 'Recordings go to a SharePoint library - each person in their own folder. One big button, a progress ring, then "Open in SharePoint" and "Copy link".' },
  { icon: 'lock', title: 'Permanent records', text: "A saved recording can't be changed or deleted from the app. Decide the title, trim and thumbnail before you save." },
  { icon: 'shield', title: 'Verified with SHA-256', text: 'Every recording is sealed with a fingerprint. The player re-checks it and shows "Verified" - or warns about a mismatch.' },
  { icon: 'camera', title: 'Camera recording, also on phones', text: 'Pick the camera and the microphone, switch between the front and the back camera, hold the phone upright or sideways.' },
  { icon: 'check', title: 'Stop, then save', text: 'After Stop you go straight to the save screen: a title and one Save to SharePoint button.' },
  { icon: 'bolt', title: 'Presets', text: 'Quick message, Training and Interview set up the recorder in one click.' },
  { icon: 'gauge', title: 'Recording health', text: 'Frames per second, bitrate and dropped frames while you record - plus auto-pause on silence and a scheduled start.' },
  { icon: 'mail', title: 'Request a recording', text: 'Send a colleague a link that opens the recorder with the title and tags already filled in.' },
  { icon: 'cert', title: 'Record certificate', text: 'A printable page with the title, owner, time, duration, SHA-256, SharePoint path and retention label.' },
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
  { icon: 'record', title: 'Record a video in one click', text: 'Press Record (or R anywhere), look into the camera, and talk. P pauses, B drops a bookmark.', page: 'record' },
  { icon: 'camera', title: 'Works on computers and phones', text: 'Choose the camera, add a filter, captions or a teleprompter if you like. Presets set everything up for a quick message, a training or an interview.', page: 'record' },
  { icon: 'site', title: 'Save to SharePoint', text: 'One button saves the recording to your own folder in the SharePoint library and checks the saved file byte for byte.', page: 'record' },
  { icon: 'lock', title: 'Permanent and verifiable', text: "Saved recordings are records: they can't be changed or deleted from the app, and every playback re-checks the SHA-256 fingerprint.", page: 'library' },
  { icon: 'share', title: 'Share and prove', text: 'Copy a link, post to Teams, e-mail it, or print a record certificate for audits.', page: 'library' },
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
