/**
 * The live camera picture with everything that acts on it while recording: pen / highlighter / laser and the
 * recording-health meter.
 */
import { useRef, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { fmtDuration } from '../lib/format'
import { optionsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { annotStore, cancelRecording, captionStore, clearStrokes, healthStore, laserMove, pictureSize, proceedRecording, recorderStore, strokeMove, strokeStart, undoStroke, type Tool } from '../services/recorder'
import { Icon, type IconName } from './Icon'
import { StreamView } from './common'

const COLORS = ['#ff4d67', '#ffd166', '#4ade80', '#38bdf8', '#ffffff']
const TOOLS: { key: Tool; label: string; icon: IconName; title: string }[] = [
  { key: 'pen', label: 'Pen', icon: 'pen', title: 'Pen - draw on the recording' },
  { key: 'highlighter', label: 'Highlighter', icon: 'highlighter', title: 'Highlighter - draw on the recording' },
  { key: 'laser', label: 'Laser pointer', icon: 'laser', title: 'Laser pointer - a glowing trail that fades by itself' },
]

/** Transparent layer over the live picture: pointer positions are mapped to the recorded frame (0..1). */
function PointerLayer() {
  const a = useStore(annotStore)
  const ref = useRef<HTMLDivElement>(null)
  const down = useRef(false)
  if (a.tool === 'off') return null
  const point = (e: RPointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    const { w, h } = pictureSize()
    const k = Math.min(r.width / w, r.height / h)
    const pw = w * k, ph = h * k
    return [Math.max(0, Math.min(1, (e.clientX - r.left - (r.width - pw) / 2) / pw)), Math.max(0, Math.min(1, (e.clientY - r.top - (r.height - ph) / 2) / ph))]
  }
  return (
    <div ref={ref} className={`draw-layer tool-${a.tool}`} data-testid="pointer-layer" aria-label="Drawing area"
      onPointerDown={(e) => { const p = point(e); down.current = true; e.currentTarget.setPointerCapture(e.pointerId); strokeStart(p[0], p[1]) }}
      onPointerMove={(e) => { const p = point(e); if (a.tool === 'laser') { laserMove(p[0], p[1]); return } if (down.current) strokeMove(p[0], p[1]) }}
      onPointerUp={() => { down.current = false }}
      onPointerCancel={() => { down.current = false }} />
  )
}

/** fps / bitrate / dropped frames of the running recording. */
export function HealthMeter() {
  const h = useStore(healthStore)
  if (h.level === 'idle') return null
  const text = h.level === 'good' ? 'Healthy' : h.level === 'fair' ? 'Fair' : 'Struggling'
  return (
    <div className={`health ${h.level}`} role="status" data-testid="health" title="Recording health: frames per second, bitrate and frames that were late (dropped)">
      <Icon name="gauge" size={15} /><b>{text}</b>
      <span className="num">{h.fps} fps</span><span className="num">{h.kbps >= 1000 ? `${(h.kbps / 1000).toFixed(1)} Mbps` : `${h.kbps} kbps`}</span><span className="num">{h.dropped} dropped</span>
    </div>
  )
}

/** Tool bar: draw on the picture. */
export function LiveTools() {
  const a = useStore(annotStore)
  const rec = useStore(recorderStore)
  if (!rec.hasCanvas || (rec.phase !== 'recording' && rec.phase !== 'paused')) return null
  const pickTool = (t: Tool) => annotStore.set((x) => ({ ...x, tool: x.tool === t ? 'off' : t }))
  return (
    <div className="live-tools card" role="toolbar" aria-label="Live tools - everything here is recorded">
      <div className="tool-group" role="group" aria-label="Draw">
        {TOOLS.map((t) => <button key={t.key} className={`icon-btn${a.tool === t.key ? ' on' : ''}`} aria-pressed={a.tool === t.key} aria-label={t.label} title={t.title} data-testid={`tool-${t.key}`} onClick={() => pickTool(t.key)}><Icon name={t.icon} /></button>)}
        {a.tool !== 'off' && a.tool !== 'laser' && COLORS.map((c) => <button key={c} className={`swatch${a.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={a.color === c} onClick={() => annotStore.set((x) => ({ ...x, color: c }))} />)}
        {a.count > 0 && <button className="icon-btn" aria-label="Undo last stroke" title="Undo last stroke" onClick={undoStroke}><Icon name="undo" /></button>}
        {a.count > 0 && <button className="btn sm" onClick={clearStrokes}>Clear</button>}
      </div>
      {a.tool !== 'off' && <span className="hint tool-hint" aria-live="polite">Draw on the picture - it is recorded.</span>}
    </div>
  )
}

export function LiveStage({ children, waitText = 'Answer the browser prompt…', shape }: { children?: ReactNode; waitText?: string; shape?: { w: number; h: number } | null }) {
  const rec = useStore(recorderStore)
  const cap = useStore(captionStore)
  const o = useStore(optionsStore)
  const recording = rec.phase === 'recording', paused = rec.phase === 'paused', active = recording || paused
  const lastLine = cap.interim || cap.lines[cap.lines.length - 1]?.text
  const ms = rec.monitor?.getVideoTracks()[0]?.getSettings()
  const portrait = !!ms?.width && !!ms.height && ms.height > ms.width
  return (
    <div className={`stage card live${recording ? ' is-rec' : ''}${shape ? ' shaped' : portrait ? ' portrait' : ''}`} style={shape ? ({ '--ar': shape.w / shape.h } as CSSProperties) : undefined}>
      {rec.monitor ? <StreamView stream={rec.monitor} className="stage-video contain" /> : rec.phase === 'stopping' ? null : (
        <div className="stage-placeholder"><div className="spinner" /><h3>Starting your camera…</h3><p>{waitText}</p></div>
      )}
      {rec.hasCanvas && active && <PointerLayer />}
      {rec.phase === 'countdown' && <div className="countdown" aria-live="assertive"><span key={rec.count}>{rec.count}</span></div>}
      {rec.phase === 'armed' && (
        <div className="countdown small" data-testid="armed"><Icon name="timer" size={34} /><p>Starts at {new Date(rec.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} - in {fmtDuration(rec.count * 1000)}</p>
          <span className="row gap6"><button className="btn sm primary" onClick={proceedRecording}>Start now</button><button className="btn sm" onClick={cancelRecording}>Cancel</button></span></div>
      )}
      {active && (
        <div className={`rec-pill${paused ? ' paused' : ''}`} role="timer" aria-label="Recording time">
          <span className="rec-dot" />{paused ? (rec.autoPaused ? 'AUTO-PAUSED' : 'PAUSED') : 'REC'}<b>{fmtDuration(rec.elapsedMs)}</b>
        </div>
      )}
      {active && o.captions && lastLine && <div className="cc-overlay" aria-live="off">{lastLine}</div>}
      {rec.phase === 'stopping' && <div className="countdown small"><div className="spinner" /><p>Preparing your video…</p></div>}
      {children}
    </div>
  )
}
