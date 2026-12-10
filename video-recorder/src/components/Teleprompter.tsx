/** Teleprompter: a scrolling script laid over the picture. It is plain page content, so it is never part of the recording. */
import { useEffect, useRef, useState } from 'react'
import { optionsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { Icon } from './Icon'

const setP = (p: Partial<ReturnType<typeof optionsStore.get>['prompter']>) => optionsStore.set((o) => ({ ...o, prompter: { ...o.prompter, ...p } }))

/** `auto`: the recording is running, so the script scrolls by itself (it can still be paused). */
export function Teleprompter({ auto, block }: { auto: boolean; block?: boolean }) {
  const p = useStore(optionsStore).prompter
  const [playing, setPlaying] = useState(false)
  const text = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const y = useRef(0)
  const speed = useRef(p.speed)
  speed.current = p.speed
  const place = () => { if (text.current) text.current.style.transform = `translateY(${-y.current}px)${p.mirror ? ' scaleX(-1)' : ''}` }
  useEffect(() => { y.current = 0; setPlaying(auto) }, [auto])
  useEffect(place)
  useEffect(() => {
    if (!playing || !p.on) return
    let raf = 0, last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const max = Math.max(0, (text.current?.scrollHeight ?? 0) - (box.current?.clientHeight ?? 0) * 0.4)
      y.current = Math.min(max, y.current + speed.current * dt)
      place()
      if (y.current >= max) { setPlaying(false); return }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, p.on, p.mirror])
  if (!p.on) return null
  const nudge = (d: number) => { y.current = Math.max(0, y.current + d); place() }
  return (
    <div className={`prompter${block ? ' block' : ''}`} role="region" aria-label="Teleprompter (not recorded)">
      <div className="prompter-view" ref={box} onWheel={(e) => nudge(e.deltaY)}>
        <div className="prompter-line" aria-hidden="true" />
        <div className="prompter-text" ref={text} style={{ fontSize: p.size }}>{p.text.trim() || 'Type your script in the Teleprompter box in the recording setup. It scrolls here while you record - viewers never see it.'}</div>
      </div>
      <div className="prompter-bar">
        <button className="icon-btn sm" onClick={() => setPlaying((v) => !v)} aria-label={playing ? 'Pause the script' : 'Scroll the script'} title={playing ? 'Pause' : 'Scroll'}><Icon name={playing ? 'pause' : 'play'} size={14} /></button>
        <button className="icon-btn sm" onClick={() => { y.current = 0; place() }} aria-label="Back to the start of the script" title="Back to start"><Icon name="undo" size={14} /></button>
        <label className="prompter-ctl"><span>Speed</span><input type="range" min={10} max={140} step={5} value={p.speed} aria-label="Scroll speed" onChange={(e) => setP({ speed: Number(e.target.value) })} /></label>
        <label className="prompter-ctl"><span>Size</span><input type="range" min={18} max={56} step={2} value={p.size} aria-label="Text size" onChange={(e) => setP({ size: Number(e.target.value) })} /></label>
        <button className={`icon-btn sm${p.mirror ? ' on' : ''}`} onClick={() => setP({ mirror: !p.mirror })} aria-pressed={p.mirror} aria-label="Mirror the text (for a teleprompter glass)" title="Mirror"><Icon name="flipH" size={14} /></button>
        <span className="grow" />
        <span className="prompter-tag">Not recorded</span>
        <button className="icon-btn sm" onClick={() => setP({ on: false })} aria-label="Hide the teleprompter" title="Hide"><Icon name="x" size={14} /></button>
      </div>
    </div>
  )
}
