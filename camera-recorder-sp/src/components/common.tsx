import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Recording, Status } from '../types'
import { fmtDuration } from '../lib/format'
import { blobToDataUrl, DATA_URL_MAX, mediaPolicy } from '../lib/media'
import { log } from '../lib/oplog'
import { useStore } from '../lib/store'
import { dismissToast, toastStore } from '../lib/toast'
import { confirmStore } from '../lib/ui'
import { Icon, type IconName } from './Icon'

export function Toasts() {
  const toasts = useStore(toastStore)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <Icon name={t.kind === 'ok' ? 'check' : t.kind === 'err' ? 'alert' : 'info'} />
          <span className="toast-text">{t.text}</span>
          {t.action && <button className="btn sm" onClick={() => { t.action!.run(); dismissToast(t.id) }}>{t.action.label}</button>}
          <button className="icon-btn sm" aria-label="Dismiss notification" onClick={() => dismissToast(t.id)}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  )
}

const modalStack: object[] = []

export function Modal({ title, onClose, children, wide, footer, labelId = 'modal-title' }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode; labelId?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const first = el?.querySelector<HTMLElement>('[data-autofocus], input, textarea, select, button:not(.modal-x)')
    ;(first ?? el)?.focus()
    const token = {}
    modalStack.push(token)
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return   // only the top-most dialog reacts
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return }
      if (e.key !== 'Tab' || !el) return
      const f = [...el.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, video[controls], [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null)
      if (!f.length) return
      const a = f[0], z = f[f.length - 1]
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); modalStack.splice(modalStack.indexOf(token), 1); prev?.focus?.() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelId} ref={ref} tabIndex={-1}>
        <header className="modal-head">
          <h2 id={labelId}>{title}</h2>
          <button className="icon-btn modal-x" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  )
}

export function ConfirmHost() {
  const req = useStore(confirmStore)
  if (!req) return null
  return (
    <Modal title={req.title} onClose={() => req.resolve(false)} labelId="confirm-title"
      footer={<>
        <button className="btn" onClick={() => req.resolve(false)}>Cancel</button>
        <button className={`btn ${req.danger ? 'danger' : 'primary'}`} data-autofocus onClick={() => req.resolve(true)}>{req.confirmLabel}</button>
      </>}>
      <p className="confirm-text">{req.message}</p>
    </Modal>
  )
}

export function TagInput({ value, onChange, id, suggestions = [] }: { value: string[]; onChange: (v: string[]) => void; id?: string; suggestions?: string[] }) {
  const [draft, setDraft] = useState('')
  const add = (raw: string) => {
    const parts = raw.split(/[,;]+/).map((s) => s.trim().replace(/^#/, '').slice(0, 30)).filter(Boolean)
    if (!parts.length) return
    const next = [...value]
    for (const p of parts) if (!next.some((t) => t.toLowerCase() === p.toLowerCase()) && next.length < 12) next.push(p)
    onChange(next)
    setDraft('')
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ';' || (e.key === 'Tab' && draft.trim())) { e.preventDefault(); add(draft) }
    else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
  }
  const hints = suggestions.filter((s) => !value.some((t) => t.toLowerCase() === s.toLowerCase())).slice(0, 5)
  return (
    <div>
      <div className="taginput" onClick={(e) => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
        {value.map((t) => (
          <span key={t} className="chip">
            {t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}><Icon name="x" size={11} /></button>
          </span>
        ))}
        <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={() => add(draft)} placeholder={value.length ? '' : 'Type a tag, press Enter'} aria-label="Add tag" />
      </div>
      {hints.length > 0 && (
        <div className="tag-hints">
          {hints.map((h) => <button type="button" key={h} className="chip ghost" onClick={() => add(h)}>+ {h}</button>)}
        </div>
      )}
    </div>
  )
}

const STATUS: Record<Status, { label: string; icon: IconName }> = {
  cloud: { label: 'SharePoint', icon: 'cloud' },
  local: { label: 'This device', icon: 'device' },
  uploading: { label: 'Saving', icon: 'cloudUp' },
  failed: { label: 'Not saved', icon: 'alert' },
}
export function StatusBadge({ r }: { r: Pick<Recording, 'status' | 'note' | 'progress'> }) {
  const s = STATUS[r.status]
  return <span className={`badge st-${r.status}`} title={r.note || (r.status === 'cloud' ? 'Saved in SharePoint - a permanent record' : s.label)}><Icon name={s.icon} size={13} />{s.label}{r.status === 'uploading' && r.progress ? ` ${Math.round(r.progress * 100)}%` : ''}</span>
}

export function Thumb({ r, big }: { r: Pick<Recording, 'thumb' | 'durationMs' | 'title'>; big?: boolean }) {
  return (
    <div className={`thumb${big ? ' big' : ''}`}>
      {r.thumb ? <img src={r.thumb} alt="" loading="lazy" /> : <div className="thumb-empty"><Icon name="film" size={big ? 34 : 22} /></div>}
      <span className="thumb-dur">{fmtDuration(r.durationMs)}</span>
      <span className="thumb-play" aria-hidden="true"><Icon name="play" size={big ? 22 : 16} /></span>
    </div>
  )
}

/** <video> for a Blob. MediaRecorder WebM files carry no duration; seeking far ahead once makes the browser compute it. */
/**
 * Plays a Blob. The video gets a blob: URL; when the element cannot load that (a page policy that blocks blob:
 * media), the same bytes are handed over as a data: URL. If that fails as well, `onFail` is told why.
 */
export function BlobPlayer({ blob, autoPlay, videoRef, onTime, onEnded, onFail }: { blob: Blob; autoPlay?: boolean; videoRef?: { current: HTMLVideoElement | null }; onTime?: (sec: number) => void; onEnded?: () => void; onFail?: (why: string) => void }) {
  const [src, setSrc] = useState<{ url: string; via: 'blob' | 'data' } | null>(null)
  useEffect(() => {
    let live = true, made = ''
    if (mediaPolicy.get().blobBlocked && blob.size <= DATA_URL_MAX) void blobToDataUrl(blob).then((u) => { if (live) setSrc({ url: u, via: 'data' }) }, () => { if (live) { made = URL.createObjectURL(blob); setSrc({ url: made, via: 'blob' }) } })
    else { made = URL.createObjectURL(blob); setSrc({ url: made, via: 'blob' }) }
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [blob])
  const ref = useRef<HTMLVideoElement | null>(null)
  const fixing = useRef(false)
  const fixDuration = () => {
    const v = ref.current
    if (!v || Number.isFinite(v.duration)) return
    fixing.current = true
    const back = () => { v.removeEventListener('timeupdate', back); v.currentTime = 0; fixing.current = false; if (autoPlay) void v.play().catch(() => undefined) }
    v.addEventListener('timeupdate', back)
    v.currentTime = 1e7
  }
  const failed = () => {
    const v = ref.current, code = v?.error?.code ?? 0
    const why = `${['unknown error', 'aborted', 'network error', 'the browser cannot decode this file', 'the source is not supported or was blocked by the page'][code] ?? 'error'}${v?.error?.message ? ` (${v.error.message})` : ''}`
    if (src?.via === 'blob' && blob.size <= DATA_URL_MAX) {
      log(`playback: the player could not load the blob: URL (${why}; ${blob.size} bytes, ${blob.type || 'no type'}) - retrying with a data: URL`)
      void blobToDataUrl(blob).then((u) => setSrc({ url: u, via: 'data' }), () => onFail?.(why))
      return
    }
    log(`playback: the player could not play the video (${src?.via}: URL, ${why}; ${blob.size} bytes, ${blob.type || 'no type'})`)
    onFail?.(why)
  }
  const loaded = () => {
    if (src?.via === 'data' && !mediaPolicy.get().blobBlocked) { mediaPolicy.set({ blobBlocked: true, detail: 'blob: media did not load but a data: URL did - videos are handed to the player as data: URLs' }); log('playback: playing from a data: URL (blob: media is blocked on this page)') }
    fixDuration()
  }
  if (!src) return <div className="player skeleton" />
  return <video key={src.via} ref={(v) => { ref.current = v; if (videoRef) videoRef.current = v }} className="player" src={src.url} controls playsInline autoPlay={autoPlay} onLoadedMetadata={loaded} onError={failed} data-via={src.via}
    onEnded={() => { if (!fixing.current) onEnded?.() }}
    onTimeUpdate={(e) => { if (!fixing.current) onTime?.(e.currentTarget.currentTime) }} aria-label="Recording playback" />
}

/** Shows a live MediaStream. */
export function StreamView({ stream, mirror, className }: { stream: MediaStream | null; mirror?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    if (stream) void v.play().catch(() => undefined)
    return () => { v.srcObject = null }
  }, [stream])
  return <video ref={ref} className={`${className ?? ''}${mirror ? ' mirror' : ''}`} muted playsInline autoPlay aria-label="Live preview" />
}

export function Empty({ icon, title, text, children }: { icon: IconName; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-ic"><Icon name={icon} size={30} /></div>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  )
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`switch-row${disabled ? ' disabled' : ''}`}>
      <span className="switch-text"><span className="switch-label">{label}</span>{hint && <span className="hint">{hint}</span>}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** Testimonial / Social media recordings carry a badge; the standard mode has none. */
export function ModeBadge({ r }: { r: { mode?: string } }) {
  if (r.mode !== 'testimonial' && r.mode !== 'social') return null
  return <span className={`badge mode-badge mb-${r.mode}`} data-testid="mode-badge" data-mode={r.mode}><Icon name={r.mode === 'social' ? 'bolt' : 'sparkle'} size={12} />{r.mode === 'social' ? 'Social media' : 'Testimonial'}</span>
}
