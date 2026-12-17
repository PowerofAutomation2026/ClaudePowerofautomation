/** Recording modes: the picker with animated cards, the setup panels, the live preview and the live controls. */
import { useEffect, useRef, useState } from 'react'
import { CAM_FILTERS, MODE_LABEL, SOCIAL_LENGTHS, SOCIAL_SIZE, THEME_LABEL, type CaptionStyle, type RecMode, type Recording, type SocialAspect, type TestimonialTheme } from '../types'
import { orgName } from '../lib/brand'
import { copyText, downloadBlob, safeFileName } from '../lib/format'
import { optionsStore } from '../lib/settings'
import { suggest } from '../lib/smart'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { getRecordingBlob } from '../services/library'
import { drawScene } from '../services/modes'
import { loadBrandLogo, makeScene, nextQuestion, recorderStore, showLowerThird, speechSupported } from '../services/recorder'
import { loadSegmenter, personMask, segStore } from '../services/segment'
import { Icon } from './Icon'
import { Switch } from './common'

const MODES: { id: RecMode; hint: string }[] = [
  { id: 'standard', hint: 'The camera, just as it is' },
  { id: 'testimonial', hint: 'Branded studio look with name and questions' },
  { id: 'social', hint: 'Vertical or square, with big captions' },
]
/** Three big cards; each one shows a small moving mock-up of its picture (CSS only). */
export function ModePicker() {
  const o = useStore(optionsStore)
  return (
    <div className="mode-row" role="radiogroup" aria-label="Recording mode" data-testid="mode-picker">
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={o.mode === m.id} className={`mode-card card${o.mode === m.id ? ' on' : ''}`} data-testid={`mode-${m.id}`} onClick={() => optionsStore.set((x) => ({ ...x, mode: m.id }))}>
          <span className={`mode-demo demo-${m.id}`} aria-hidden="true">
            {m.id === 'standard' && <><i className="d-person" /><i className="d-rec" /></>}
            {m.id === 'testimonial' && <><i className="d-streak" /><i className="d-frame"><i className="d-person" /></i><i className="d-logo" /><i className="d-lower"><b /><em /></i></>}
            {m.id === 'social' && <><i className="d-phone"><i className="d-person" /><i className="d-logo" /><i className="d-words"><b /><b /><b /></i><i className="d-progress" /></i><i className="d-phone ghost" /></>}
          </span>
          <span className="mode-text"><b>{MODE_LABEL[m.id]}</b><small>{m.hint}</small></span>
          {o.mode === m.id && <span className="mode-check"><Icon name="check" size={14} /></span>}
        </button>
      ))}
    </div>
  )
}

/** Size of the picture a mode records (the standard mode follows the camera). */
export const modeShape = (mode: RecMode, aspect: SocialAspect): { w: number; h: number } | null => (mode === 'social' ? SOCIAL_SIZE[aspect] : mode === 'testimonial' ? { w: 16, h: 9 } : null)

/** Safe-zone guides for social clips: where the apps put their own buttons and texts. Shown on screen only - never recorded. */
export function SafeGuides({ aspect }: { aspect: SocialAspect }) {
  const tall = aspect === '9:16'
  return (
    <div className={`safe-guides${tall ? ' tall' : ''}`} aria-hidden="true" data-testid="safe-guides">
      <i className="sg-top" /><i className="sg-bottom" />{tall && <i className="sg-right" />}
      <span className="sg-box"><em>Safe zone</em></span>
    </div>
  )
}

/** The picture of the Testimonial / Social mode before recording: the same drawing code as the recording itself. */
export function ModePreview({ stream }: { stream: MediaStream }) {
  const o = useStore(optionsStore)
  const ref = useRef<HTMLCanvasElement>(null)
  const size = o.mode === 'social' ? { w: SOCIAL_SIZE[o.social.aspect].w / 2, h: SOCIAL_SIZE[o.social.aspect].h / 2 } : { w: 960, h: 540 }
  const wantSeg = o.mode === 'testimonial' && o.testimonial.background === 'auto'
  useEffect(() => { if (wantSeg) void loadSegmenter() }, [wantSeg])
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.srcObject = stream
    void v.play().catch(() => undefined)
    let logo: HTMLImageElement | null = null
    let live = true
    void loadBrandLogo().then((l) => { logo = l })
    const scene = makeScene(optionsStore.get(), true, null)
    let raf = 0, last = 0
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (now - last < 30) return
      last = now
      const opt = optionsStore.get()
      if (opt.mode === 'standard') return
      const ctx = c.getContext('2d')
      if (!ctx) return
      const { bg, person, qr } = scene
      Object.assign(scene, makeScene(opt, true, logo), { bg, person, qr })
      const ready = v.videoWidth > 0 && v.readyState >= 2
      scene.mask = ready && opt.mode === 'testimonial' && opt.testimonial.background === 'auto' ? personMask(v, now) : null
      try { drawScene(ctx, c.width, c.height, scene, ready ? v : null, v.videoWidth, v.videoHeight, CAM_FILTERS[opt.camFilter] ?? 'none', 0, now) } catch { /* next frame */ }
      c.dataset.frames = String(Number(c.dataset.frames ?? 0) + 1)
    }
    if (live) raf = requestAnimationFrame(loop)
    return () => { live = false; cancelAnimationFrame(raf); v.pause(); v.srcObject = null }
  }, [stream])
  return <canvas ref={ref} width={size.w} height={size.h} className="mode-canvas" data-testid="mode-preview" role="img" aria-label={`${MODE_LABEL[o.mode]} preview`} />
}

const THEMES: TestimonialTheme[] = ['navy', 'orange', 'office']
export function TestimonialPanel() {
  const o = useStore(optionsStore)
  const seg = useStore(segStore)
  const t = o.testimonial
  const setT = (p: Partial<typeof t>) => optionsStore.set((x) => ({ ...x, testimonial: { ...x.testimonial, ...p } }))
  const setQ = (i: number, v: string | null) => setT({ questions: v === null ? t.questions.filter((_, j) => j !== i) : t.questions.map((q, j) => (j === i ? v : q)) })
  const auto = t.background === 'auto'
  return (
    <div className="mode-panel" data-testid="testimonial-panel">
      <h3><Icon name="sparkle" size={16} />Testimonial</h3>
      <div className="field">
        <span className="label" id="theme-l">Background</span>
        <div className="theme-row" role="radiogroup" aria-labelledby="theme-l">
          {THEMES.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={t.theme === k} className={`theme-chip th-${k}${t.theme === k ? ' on' : ''}`} onClick={() => setT({ theme: k })} data-testid={`theme-${k}`}><i aria-hidden="true" /><span>{THEME_LABEL[k]}</span></button>
          ))}
        </div>
      </div>
      <Switch label="Replace my background" hint="Cuts the person out and puts them on the brand background. Runs on this device only - no picture is sent anywhere." checked={auto} onChange={(v) => setT({ background: v ? 'auto' : 'frame' })} />
      <p className={`hint seg-state st-${auto ? seg.state : 'off'}`} data-testid="seg-state" data-state={auto ? seg.state : 'off'}>
        {!auto ? 'Studio frame: the camera in a rounded frame on the brand background.'
          : seg.state === 'ready' ? 'Background replacement is ready.'
            : seg.state === 'unavailable' ? 'Background replacement is not available here - the Studio frame is used instead.'
              : 'Getting background replacement ready…'}
      </p>
      <div className="field"><label htmlFor="t-name">Name</label><input id="t-name" className="input" value={t.name} maxLength={50} placeholder="e.g. Alex Morgan" onChange={(e) => setT({ name: e.target.value })} data-testid="t-name" /></div>
      <div className="field"><label htmlFor="t-title">Job title</label><input id="t-title" className="input" value={t.jobTitle} maxLength={60} placeholder="e.g. Branch Manager" onChange={(e) => setT({ jobTitle: e.target.value })} data-testid="t-title" /></div>
      <div className="field"><label htmlFor="t-loc">Location <small className="hint">(optional)</small></label><input id="t-loc" className="input" value={t.location} maxLength={40} placeholder="e.g. Pittsburgh" onChange={(e) => setT({ location: e.target.value })} data-testid="t-loc" /></div>
      <p className="hint">The name slides in after two seconds and stays for eight. "Show name again" brings it back while recording.</p>
      <div className="field">
        <div className="row between"><span className="label">Questions <small className="hint">(optional, up to 5)</small></span>
          {t.questions.length < 5 && <button type="button" className="btn sm" onClick={() => setT({ questions: [...t.questions, ''] })} data-testid="q-add"><Icon name="plus" size={14} />Add</button>}</div>
        {t.questions.length === 0 ? <p className="hint">Each question appears as a title card for two seconds when you press "Next question", and becomes a chapter.</p> : (
          <ol className="q-list">
            {t.questions.map((q, i) => (
              <li key={i}><input className="input sm" value={q} maxLength={120} placeholder={`Question ${i + 1}`} aria-label={`Question ${i + 1}`} onChange={(e) => setQ(i, e.target.value)} data-testid={`q-${i}`} />
                <button type="button" className="icon-btn sm" aria-label={`Remove question ${i + 1}`} onClick={() => setQ(i, null)}><Icon name="x" size={14} /></button></li>
            ))}
          </ol>
        )}
      </div>
      <Switch label="Branded intro card" hint="Three seconds with the title, your name and the date." checked={o.introCard} onChange={(v) => optionsStore.set((x) => ({ ...x, introCard: v }))} />
      <Switch label="Branded outro card" hint="A three-second closing card when you press Stop." checked={o.outroCard} onChange={(v) => optionsStore.set((x) => ({ ...x, outroCard: v }))} />
      {(o.introCard || o.outroCard) && <div className="field"><label htmlFor="t-card">Title on the card</label><input id="t-card" className="input" value={o.cardTitle} maxLength={80} placeholder="e.g. Customer story" onChange={(e) => optionsStore.set((x) => ({ ...x, cardTitle: e.target.value }))} /></div>}
      <p className="note consent-statement" data-testid="consent-statement"><Icon name="shield" size={15} /><span><b>Consent statement.</b> "I agree to be recorded for this testimonial and that {orgName() || 'the organisation'} may keep and use the recording for its communications." Read it to the person and tick the box next to Start - a testimonial cannot start without it.</span></p>
    </div>
  )
}

const STYLES: { id: CaptionStyle; label: string }[] = [{ id: 'bold', label: 'Bold' }, { id: 'minimal', label: 'Minimal' }, { id: 'boxed', label: 'Boxed' }]
export function SocialPanel() {
  const o = useStore(optionsStore)
  const s = o.social
  const setS = (p: Partial<typeof s>) => optionsStore.set((x) => ({ ...x, social: { ...x.social, ...p } }))
  return (
    <div className="mode-panel" data-testid="social-panel">
      <h3><Icon name="bolt" size={16} />Social media</h3>
      <div className="field">
        <span className="label" id="ar-l">Format</span>
        <div className="seg three aspect-seg" role="radiogroup" aria-labelledby="ar-l">
          {(Object.keys(SOCIAL_SIZE) as SocialAspect[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={s.aspect === k} className={s.aspect === k ? 'on' : ''} onClick={() => setS({ aspect: k })} data-testid={`aspect-${k.replace(':', 'x')}`}>
              <i className={`ar-ic ar-${k.replace(':', 'x')}`} aria-hidden="true" /><b>{SOCIAL_SIZE[k].label}</b><small>{SOCIAL_SIZE[k].w}×{SOCIAL_SIZE[k].h}</small>
            </button>
          ))}
        </div>
        <p className="hint">{SOCIAL_SIZE[s.aspect].hint}. The camera fills the frame and is cropped around the middle.</p>
      </div>
      <div className="field">
        <span className="label" id="len-l">Length</span>
        <div className="seg four" role="radiogroup" aria-labelledby="len-l">
          {SOCIAL_LENGTHS.map((n) => <button key={n} type="button" role="radio" aria-checked={s.maxSec === n} className={s.maxSec === n ? 'on' : ''} onClick={() => setS({ maxSec: n })} data-testid={`len-${n}`}><b>{n} s</b></button>)}
        </div>
      </div>
      {speechSupported && <Switch label="Big animated captions" hint="Your words are burned into the video as you speak, the newest word in the brand colour. Uses your browser's speech service." checked={s.captions} disabled={!o.micOn} onChange={(v) => setS({ captions: v })} />}
      {speechSupported && s.captions && (
        <div className="field" data-testid="caption-style">
          <span className="label" id="cs-l">Captions style</span>
          <div className="seg three" role="radiogroup" aria-labelledby="cs-l">
            {STYLES.map((k) => <button key={k.id} type="button" role="radio" aria-checked={s.captionStyle === k.id} className={s.captionStyle === k.id ? 'on' : ''} onClick={() => setS({ captionStyle: k.id })} data-testid={`cs-${k.id}`}><b>{k.label}</b></button>)}
          </div>
        </div>
      )}
      <div className="field"><label htmlFor="s-hook">Hook title <small className="hint">(optional, first 3 seconds)</small></label><input id="s-hook" className="input" value={s.hook} maxLength={60} placeholder="e.g. 3 tips in 30 seconds" onChange={(e) => setS({ hook: e.target.value })} data-testid="s-hook" /></div>
      <Switch label="Safe-zone guides" hint="Shows where the apps put their buttons. Never recorded." checked={s.guides} onChange={(v) => setS({ guides: v })} />
      <Switch label="End card" hint="Three seconds at the end with your call to action and a QR code. It is part of the length." checked={s.endCard} onChange={(v) => setS({ endCard: v })} />
      {s.endCard && <>
        <div className="field"><label htmlFor="s-cta">Call to action</label><input id="s-cta" className="input" value={s.cta} maxLength={50} placeholder="Follow us" onChange={(e) => setS({ cta: e.target.value })} data-testid="s-cta" /></div>
        <div className="field"><label htmlFor="s-link">Link for the QR code <small className="hint">(optional)</small></label><input id="s-link" className="input" type="url" value={s.link} maxLength={200} placeholder="https://…" onChange={(e) => setS({ link: e.target.value })} data-testid="s-link" /></div>
      </>}
    </div>
  )
}

/** Remaining time of a social clip as a ring on the live picture (on screen only). */
export function CountdownRing() {
  const rec = useStore(recorderStore)
  if (rec.mode !== 'social' || !rec.limitMs || (rec.phase !== 'recording' && rec.phase !== 'paused')) return null
  const left = Math.max(0, rec.limitMs - rec.elapsedMs), p = Math.min(1, rec.elapsedMs / rec.limitMs)
  const C = 2 * Math.PI * 26
  return (
    <div className={`count-ring${left <= 5000 ? ' last' : ''}`} role="timer" aria-label={`${Math.ceil(left / 1000)} seconds left`} data-testid="count-ring">
      <svg viewBox="0 0 60 60" width="64" height="64"><circle cx="30" cy="30" r="26" className="cr-bg" /><circle cx="30" cy="30" r="26" className="cr-fg" strokeDasharray={C} strokeDashoffset={C * p} /></svg>
      <b>{Math.ceil(left / 1000)}</b>
    </div>
  )
}

/** Testimonial controls while recording. */
export function LiveModeBar() {
  const rec = useStore(recorderStore)
  const o = useStore(optionsStore)
  if (rec.mode !== 'testimonial' || rec.phase !== 'recording') return null
  const hasName = !!(o.testimonial.name.trim() || o.testimonial.jobTitle.trim())
  const qs = o.testimonial.questions.map((x) => x.trim()).filter(Boolean).slice(0, 5)
  const next = qs[rec.question]
  if (!hasName && !rec.questions) return null
  return (
    <div className="live-tools card mode-bar" role="toolbar" aria-label="Testimonial controls" data-testid="mode-bar">
      {hasName && <button className="btn sm" onClick={showLowerThird} data-testid="lower-again"><Icon name="users" size={14} />Show name again</button>}
      {rec.questions > 0 && (
        <button className="btn sm primary" onClick={nextQuestion} disabled={!next} data-testid="next-question"><Icon name="skip" size={14} />{next ? `Next question (${rec.question + 1}/${rec.questions})` : 'All questions asked'}</button>
      )}
      {next && <span className="hint next-q" aria-live="polite">Next: “{next}”</span>}
    </div>
  )
}

const hashtag = (s: string) => { const w = s.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean); return w.length ? `#${w.map((x) => x[0].toUpperCase() + x.slice(1)).join('')}` : '' }
/** Post text for a social clip: what was said, then hashtags from the tags and the transcript. */
export function captionText(r: Pick<Recording, 'title' | 'transcript' | 'tags' | 'durationMs'>): string {
  const lines = r.transcript ?? []
  const said = lines.map((l) => l.text.trim()).filter(Boolean).join(' ')
  const smart = suggest(lines, r.durationMs, r.tags).tags
  const tags = [...new Set([hashtag(orgName()), ...r.tags.filter((t) => t !== 'social').map(hashtag), ...smart.map(hashtag)].filter((t) => t.length > 1))].slice(0, 8)
  return `${said || r.title}${tags.length ? `\n\n${tags.join(' ')}` : ''}`
}
/** After saving a social clip: the file with a good name, and the post text. */
export function SocialExtras({ r }: { r: Recording }) {
  const [busy, setBusy] = useState(false)
  if (r.mode !== 'social') return null
  const download = async () => {
    setBusy(true)
    try {
      const blob = await getRecordingBlob(r.id)
      const shape = r.width && r.height ? `${r.width}x${r.height}` : 'social'
      downloadBlob(blob, `${[orgName(), safeFileName(r.title)].filter(Boolean).join(' - ')} (${shape}).${r.ext}`)
    } catch (e) { toast(`The file could not be fetched (${String((e as Error)?.message ?? e)}).`, 'err') } finally { setBusy(false) }
  }
  const copy = async () => { if (await copyText(captionText(r))) toast('Caption text copied - paste it into your post.', 'ok'); else toast('The text could not be copied here.', 'err') }
  return (
    <div className="social-extras" data-testid="social-extras">
      <button className="btn" onClick={() => void download()} disabled={busy} data-testid="download-social"><Icon name="download" size={15} />{busy ? 'Getting the file…' : 'Download for social'}</button>
      <button className="btn" onClick={() => void copy()} data-testid="copy-caption"><Icon name="copy" size={15} />Copy caption text</button>
    </div>
  )
}
