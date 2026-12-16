/**
 * The live picture with everything that acts on it while recording: region capture, zoom & pan, spotlight, pen /
 * highlighter / laser and the recording-health meter. Used by the Record page and by the capture pop-out window.
 */
import { useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { fmtDuration } from '../lib/format'
import { optionsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import {
  annotStore, cancelRecording, captionStore, clearStrokes, fxStore, healthStore, laserMove, panBy, pictureSize, proceedRecording, recorderStore, setPick, setRegion, setSpot,
  strokeMove, strokeStart, undoStroke, zoomTo, type Rect, type Tool,
} from '../services/recorder'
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
  const fx = useStore(fxStore)
  const ref = useRef<HTMLDivElement>(null)
  const down = useRef<[number, number] | null>(null)
  const [band, setBand] = useState<Rect | null>(null)
  const mode = fx.pick !== 'off' ? fx.pick : a.tool !== 'off' ? a.tool : fx.zoom > 1 ? 'pan' : 'off'
  if (mode === 'off') return null
  const point = (e: RPointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    const { w, h } = pictureSize()
    const k = Math.min(r.width / w, r.height / h)
    const pw = w * k, ph = h * k
    return [Math.max(0, Math.min(1, (e.clientX - r.left - (r.width - pw) / 2) / pw)), Math.max(0, Math.min(1, (e.clientY - r.top - (r.height - ph) / 2) / ph))]
  }
  const rectOf = (p: [number, number], q: [number, number]): Rect => ({ x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) })
  const { w, h } = pictureSize()
  return (
    <div ref={ref} className={`draw-layer tool-${mode}`} data-testid="pointer-layer" aria-label={mode === 'region' ? 'Drag to choose the area to record' : mode === 'zoom' ? 'Click the point to zoom to' : mode === 'spot' ? 'Move the spotlight' : mode === 'pan' ? 'Drag to move the zoomed picture' : 'Drawing area'}
      onPointerDown={(e) => {
        const p = point(e)
        down.current = p
        e.currentTarget.setPointerCapture(e.pointerId)
        if (mode === 'spot') setSpot({ x: p[0], y: p[1] })
        else if (mode === 'region') setBand({ x: p[0], y: p[1], w: 0, h: 0 })
        else if (mode !== 'zoom' && mode !== 'pan') strokeStart(p[0], p[1])
      }}
      onPointerMove={(e) => {
        const p = point(e)
        if (mode === 'spot') { setSpot({ x: p[0], y: p[1] }); return }
        if (mode === 'laser') { laserMove(p[0], p[1]); return }
        if (!down.current) return
        if (mode === 'region') setBand(rectOf(down.current, p))
        else if (mode === 'pan') { panBy(down.current[0] - p[0], down.current[1] - p[1]); down.current = p }
        else if (mode !== 'zoom') strokeMove(p[0], p[1])
      }}
      onPointerUp={(e) => {
        const p = point(e), from = down.current
        down.current = null
        if (mode === 'region' && from) { setBand(null); setRegion(rectOf(from, p)) }
        else if (mode === 'zoom') { zoomTo(fxStore.get().zoom > 1 ? fxStore.get().zoom : 2, p[0], p[1]); setPick('off') }
        else if (mode === 'spot') setPick('off')
      }}
      onPointerCancel={() => { down.current = null; setBand(null) }}>
      {band && band.w > 0 && (
        <div className="band-box" style={{ aspectRatio: `${w} / ${h}` }}><i style={{ left: `${band.x * 100}%`, top: `${band.y * 100}%`, width: `${band.w * 100}%`, height: `${band.h * 100}%` }} /></div>
      )}
    </div>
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

/** Tool bar: draw, area, zoom, spotlight. */
export function LiveTools() {
  const a = useStore(annotStore)
  const fx = useStore(fxStore)
  const rec = useStore(recorderStore)
  if (!rec.hasCanvas || (rec.phase !== 'recording' && rec.phase !== 'paused')) return null
  const pickTool = (t: Tool) => { setPick('off'); annotStore.set((x) => ({ ...x, tool: x.tool === t ? 'off' : t })) }
  return (
    <div className="live-tools card" role="toolbar" aria-label="Live tools - everything here is recorded">
      <div className="tool-group" role="group" aria-label="Draw">
        {TOOLS.map((t) => <button key={t.key} className={`icon-btn${a.tool === t.key ? ' on' : ''}`} aria-pressed={a.tool === t.key} aria-label={t.label} title={t.title} onClick={() => pickTool(t.key)}><Icon name={t.icon} /></button>)}
        {a.tool !== 'off' && a.tool !== 'laser' && COLORS.map((c) => <button key={c} className={`swatch${a.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={a.color === c} onClick={() => annotStore.set((x) => ({ ...x, color: c }))} />)}
        {a.count > 0 && <button className="icon-btn" aria-label="Undo last stroke" title="Undo last stroke" onClick={undoStroke}><Icon name="undo" /></button>}
        {a.count > 0 && <button className="btn sm" onClick={clearStrokes}>Clear</button>}
      </div>
      <div className="tool-group" role="group" aria-label="Area">
        <button className={`btn sm${fx.pick === 'region' ? ' on' : ''}`} aria-pressed={fx.pick === 'region'} data-testid="tool-region" title="Record only a part of the screen: drag a rectangle on the picture" onClick={() => setPick(fx.pick === 'region' ? 'off' : 'region')}><Icon name="crop" size={15} />Area</button>
        {fx.region && <button className="btn sm" data-testid="tool-region-reset" onClick={() => setRegion(null)}>Whole screen</button>}
      </div>
      <div className="tool-group" role="group" aria-label="Zoom">
        <Icon name="zoom" size={15} />
        {[1, 1.5, 2].map((z) => (
          <button key={z} className={`btn sm${fx.zoom === z ? ' on' : ''}`} aria-pressed={fx.zoom === z} data-testid={`tool-zoom-${z}`} title={z === 1 ? 'No zoom' : `Zoom ${z}x - then click the point to zoom to; drag the picture to move`}
            onClick={() => { zoomTo(z); setPick(z > 1 ? 'zoom' : 'off') }}>{z}x</button>
        ))}
      </div>
      <div className="tool-group" role="group" aria-label="Spotlight">
        <button className={`btn sm${fx.spot.on ? ' on' : ''}`} aria-pressed={fx.spot.on} data-testid="tool-spot" title="Spotlight: dims everything except a shape you move with the mouse" onClick={() => { setSpot({ on: !fx.spot.on }); setPick(fx.spot.on ? 'off' : 'spot') }}><Icon name="spot" size={15} />Spotlight</button>
        {fx.spot.on && <>
          <button className="btn sm" data-testid="tool-spot-shape" onClick={() => setSpot({ shape: fx.spot.shape === 'circle' ? 'rect' : 'circle' })}>{fx.spot.shape === 'circle' ? 'Circle' : 'Rectangle'}</button>
          <button className={`btn sm${fx.pick === 'spot' ? ' on' : ''}`} aria-pressed={fx.pick === 'spot'} onClick={() => setPick(fx.pick === 'spot' ? 'off' : 'spot')}>Move</button>
          <input type="range" min={8} max={50} value={Math.round(fx.spot.size * 100)} aria-label="Spotlight size" onChange={(e) => setSpot({ size: Number(e.target.value) / 100 })} />
        </>}
      </div>
      {fx.pick !== 'off' && <span className="hint tool-hint" aria-live="polite">{fx.pick === 'region' ? 'Drag a rectangle on the picture.' : fx.pick === 'zoom' ? 'Click the point to zoom to.' : 'Move the mouse over the picture, click to place.'}</span>}
    </div>
  )
}

export function LiveStage({ children, waitText = 'Answer the browser prompt…' }: { children?: ReactNode; waitText?: string }) {
  const rec = useStore(recorderStore)
  const cap = useStore(captionStore)
  const fx = useStore(fxStore)
  const o = useStore(optionsStore)
  const recording = rec.phase === 'recording', paused = rec.phase === 'paused', active = recording || paused
  const lastLine = cap.interim || cap.lines[cap.lines.length - 1]?.text
  return (
    <div className={`stage card live${recording ? ' is-rec' : ''}`}>
      {rec.monitor ? <StreamView stream={rec.monitor} className="stage-video contain" /> : rec.phase === 'stopping' ? null : (
        <div className="stage-placeholder"><div className="spinner" /><h3>Waiting for your screen…</h3><p>{waitText}</p></div>
      )}
      {rec.hasCanvas && (active || rec.phase === 'region') && <PointerLayer />}
      {rec.phase === 'countdown' && <div className="countdown" aria-live="assertive"><span key={rec.count}>{rec.count}</span></div>}
      {rec.phase === 'region' && (
        <div className="stage-banner" role="group" aria-label="Choose the area to record" data-testid="region-banner">
          <span><Icon name="crop" size={16} />{fx.region ? 'Only the bright area will be recorded. Drag again to change it.' : 'Drag a rectangle over the part of the screen you want to record.'}</span>
          <span className="row gap6">
            {fx.region && <button className="btn sm" onClick={() => setRegion(null)}>Whole screen</button>}
            <button className="btn sm primary" data-testid="region-go" onClick={proceedRecording}><span className="rec-btn-dot" />{fx.region ? 'Record this area' : 'Record the whole screen'}</button>
            <button className="btn sm" onClick={cancelRecording}>Cancel</button>
          </span>
        </div>
      )}
      {rec.phase === 'armed' && (
        <div className="countdown small" data-testid="armed"><Icon name="timer" size={34} /><p>Starts at {new Date(rec.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} - in {fmtDuration(rec.count * 1000)}</p>
          <span className="row gap6"><button className="btn sm primary" onClick={proceedRecording}>Start now</button><button className="btn sm" onClick={cancelRecording}>Cancel</button></span></div>
      )}
      {active && (
        <div className={`rec-pill${paused ? ' paused' : ''}`} role="timer" aria-label="Recording time">
          <span className="rec-dot" />{paused ? (rec.autoPaused ? 'AUTO-PAUSED' : 'PAUSED') : 'REC'}<b>{fmtDuration(rec.elapsedMs)}</b>
        </div>
      )}
      {active && (fx.region || fx.zoom > 1 || fx.spot.on) && (
        <div className="fx-pills">{fx.region && <span className="pill">Area</span>}{fx.zoom > 1 && <span className="pill">Zoom {fx.zoom}x</span>}{fx.spot.on && <span className="pill">Spotlight</span>}</div>
      )}
      {active && o.captions && lastLine && <div className="cc-overlay" aria-live="off">{lastLine}</div>}
      {rec.phase === 'stopping' && <div className="countdown small"><div className="spinner" /><p>Preparing your video…</p></div>}
      {children}
    </div>
  )
}
