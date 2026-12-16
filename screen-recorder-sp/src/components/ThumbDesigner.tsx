import { useEffect, useRef, useState } from 'react'
import { brandColors, onColor, orgName } from '../lib/brand'
import { downloadBlob, fmtDuration, safeFileName } from '../lib/format'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { openThumbDesigner } from '../lib/ui'
import { getRecordingBlob, libraryStore, updateRecording } from '../services/library'
import { Icon } from './Icon'
import { Modal } from './common'

type Template = 'banner' | 'bold' | 'corner' | 'plain'
const TEMPLATES: { key: Template; label: string; hint: string }[] = [
  { key: 'banner', label: 'Banner', hint: 'Title on a brand bar' },
  { key: 'bold', label: 'Bold', hint: 'Big centred title' },
  { key: 'corner', label: 'Side', hint: 'Brand panel on the left' },
  { key: 'plain', label: 'Frame only', hint: 'No text' },
]
const W = 1280, H = 720

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (ctx.measureText(next).width <= maxW || !cur) cur = next
    else { lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '…' }
  return lines
}

/** Draws frame + overlay. Colours come from the brand (bundled brand.json or the user's override). */
export function drawThumb(ctx: CanvasRenderingContext2D, frame: CanvasImageSource | null, fw: number, fh: number, title: string, tpl: Template) {
  const css = getComputedStyle(document.documentElement)
  const b = brandColors()
  const primary = b?.primary ?? (css.getPropertyValue('--grad-start').trim() || '#8b6cff')
  const dark = b?.primaryDark ?? '#1b2333'
  const accent = b?.accent ?? (css.getPropertyValue('--accent-2').trim() || '#2fc9e8')
  const family = getComputedStyle(document.body).fontFamily || 'Segoe UI, system-ui, sans-serif'
  const font = (px: number, weight = 800) => `${weight} ${px}px ${family}`
  ctx.fillStyle = dark; ctx.fillRect(0, 0, W, H)
  if (frame && fw && fh) {                       // cover
    const s = Math.max(W / fw, H / fh)
    ctx.drawImage(frame, (W - fw * s) / 2, (H - fh * s) / 2, fw * s, fh * s)
  }
  const org = orgName()
  ctx.textBaseline = 'alphabetic'
  if (tpl === 'banner') {
    const g = ctx.createLinearGradient(0, H * 0.45, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.78)')
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.45, W, H * 0.55)
    ctx.font = font(64)
    const lines = wrap(ctx, title, W - 150, 2)
    const top = H - 56 - lines.length * 76
    ctx.fillStyle = primary; ctx.fillRect(56, top + 6, 12, lines.length * 76 - 8)
    ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 12
    lines.forEach((l, i) => ctx.fillText(l, 92, top + 64 + i * 76))
    ctx.shadowBlur = 0
  } else if (tpl === 'bold') {
    ctx.fillStyle = 'rgba(8,10,18,0.58)'; ctx.fillRect(0, 0, W, H)
    ctx.font = font(92, 900); ctx.textAlign = 'center'
    const lines = wrap(ctx, title, W - 200, 3)
    const y0 = H / 2 - ((lines.length - 1) * 104) / 2 + 30
    ctx.fillStyle = '#fff'
    lines.forEach((l, i) => ctx.fillText(l, W / 2, y0 + i * 104))
    ctx.fillStyle = primary; ctx.fillRect(W / 2 - 90, y0 + (lines.length - 1) * 104 + 34, 180, 12)
    if (org) { ctx.font = font(30, 700); ctx.fillStyle = accent; ctx.fillText(org.toUpperCase(), W / 2, y0 - 118) }
    ctx.textAlign = 'left'
  } else if (tpl === 'corner') {
    const pw = 500
    ctx.fillStyle = primary; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(pw, 0); ctx.lineTo(pw - 110, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill()
    ctx.fillStyle = accent; ctx.beginPath(); ctx.moveTo(pw, 0); ctx.lineTo(pw + 18, 0); ctx.lineTo(pw - 92, H); ctx.lineTo(pw - 110, H); ctx.closePath(); ctx.fill()
    ctx.fillStyle = onColor(primary)
    ctx.font = font(58)
    const lines = wrap(ctx, title, pw - 150, 4)
    const y0 = H / 2 - ((lines.length - 1) * 70) / 2 + 18
    lines.forEach((l, i) => ctx.fillText(l, 52, y0 + i * 70))
    if (org) { ctx.font = font(26, 700); ctx.globalAlpha = 0.85; ctx.fillText(org.toUpperCase(), 52, 78); ctx.globalAlpha = 1 }
  }
}

/** Pick a frame, add a title in brand style, save it as the thumbnail. Everything happens on the device. */
export function ThumbDesigner({ id }: { id: string }) {
  const r = useStore(libraryStore).items.find((x) => x.id === id)
  const [title, setTitle] = useState(r?.title ?? '')
  const [tpl, setTpl] = useState<Template>('banner')
  const [pos, setPos] = useState(0)
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const video = useRef<HTMLVideoElement | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const dur = Math.max(0.1, (r?.durationMs ?? 0) / 1000)

  const paint = () => {
    const c = canvas.current, v = video.current
    if (!c) return
    drawThumb(c.getContext('2d')!, v && v.videoWidth ? v : null, v?.videoWidth ?? 0, v?.videoHeight ?? 0, title || ' ', tpl)
  }
  useEffect(() => {
    let live = true, url = ''
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'
    video.current = v
    v.onseeked = () => { if (live) { setReady(true); paintRef.current() } }
    v.onloadeddata = () => { try { v.currentTime = Math.min(dur * 0.25, Math.max(0, dur - 0.1)) } catch { /* ignore */ } if (live) setPos(Math.round(Math.min(dur * 0.25, dur - 0.1) * 10) / 10) }
    v.onerror = () => { if (live) setErr('The video could not be opened for picking a frame. The title card can still be saved without a frame.') }
    getRecordingBlob(id).then((b) => { if (!live) return; url = URL.createObjectURL(b); v.src = url }, (e) => { if (live) setErr(String((e as Error)?.message ?? e)) })
    return () => { live = false; v.removeAttribute('src'); v.load(); if (url) URL.revokeObjectURL(url) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const paintRef = useRef(paint); paintRef.current = paint
  useEffect(() => { paint() })
  if (!r) return null
  const close = () => openThumbDesigner(null)
  const seek = (s: number) => { setPos(s); const v = video.current; if (v && v.readyState >= 1) { try { v.currentTime = Math.min(s, Math.max(0, dur - 0.05)) } catch { /* ignore */ } } }
  const save = async () => {
    const c = canvas.current; if (!c) return
    setSaving(true)
    try {
      const small = document.createElement('canvas'); small.width = 480; small.height = 270
      small.getContext('2d')!.drawImage(c, 0, 0, 480, 270)
      await updateRecording(r.id, { thumb: small.toDataURL('image/jpeg', 0.78) }, true)
      toast('Thumbnail saved', 'ok'); close()
    } catch (e) { setErr(`Could not save the thumbnail: ${String((e as Error)?.message ?? e)}`) } finally { setSaving(false) }
  }
  const png = () => canvas.current?.toBlob((b) => { if (b) downloadBlob(b, `${safeFileName(r.title)} - thumbnail.png`) }, 'image/png')
  return (
    <Modal title={<span className="row gap6"><Icon name="image" />Thumbnail designer</span>} onClose={close} labelId="thumb-title"
      footer={<><button className="btn" onClick={png}><Icon name="download" />Download PNG</button><span className="grow" /><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={saving} onClick={() => void save()} data-testid="thumb-save"><Icon name="check" />{saving ? 'Saving…' : 'Save as thumbnail'}</button></>}>
      <div className="thumb-designer" data-testid="thumb-designer">
        <div className={`td-canvas${ready || err ? '' : ' skeleton'}`}><canvas ref={canvas} width={W} height={H} aria-label="Thumbnail preview" /></div>
        <div className="field">
          <label htmlFor="td-pos">Frame at <b className="num">{fmtDuration(pos * 1000)}</b></label>
          <input id="td-pos" type="range" min={0} max={Math.max(0.1, dur - 0.05)} step={0.1} value={pos} onChange={(e) => seek(Number(e.target.value))} disabled={!ready} />
        </div>
        <div className="field">
          <span className="label" id="td-tpl">Style</span>
          <div className="td-tpls" role="radiogroup" aria-labelledby="td-tpl">
            {TEMPLATES.map((t) => <button key={t.key} type="button" role="radio" aria-checked={tpl === t.key} className={`choice${tpl === t.key ? ' on' : ''}`} onClick={() => setTpl(t.key)}><span><b>{t.label}</b><small>{t.hint}</small></span></button>)}
          </div>
        </div>
        <div className="field">
          <label htmlFor="td-title">Title on the thumbnail</label>
          <input id="td-title" className="input" value={title} maxLength={80} disabled={tpl === 'plain'} onChange={(e) => setTitle(e.target.value)} />
        </div>
        {err && <p className="note err"><Icon name="alert" size={15} />{err}</p>}
      </div>
    </Modal>
  )
}
