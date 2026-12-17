/**
 * The pictures of the Testimonial and Social media modes. Everything is drawn on the recording canvas with plain 2D
 * calls: brand colours, the brand name and the logo FILE of the app only (src/brand) - no trademark is drawn here.
 * The same function draws the setup preview and the recording, so what is seen before Start is what is recorded.
 */
import type { CaptionStyle, TestimonialTheme } from '../types'
import { makeQr } from '../lib/qr'

export interface Scene {
  mode: 'testimonial' | 'social'
  preview: boolean                 // setup preview: the lower third stays, the hook and sample captions loop
  primary: string; primaryDark: string; accent: string
  logo: HTMLImageElement | null
  org: string
  // ---- testimonial
  theme: TestimonialTheme
  lower: { name: string; title: string; location: string }
  lowerAt: number                  // elapsed ms at which the lower third slides in (-1: never)
  question: { text: string; n: number; of: number; at: number } | null
  mask: HTMLCanvasElement | null   // person mask (alpha) of the current camera picture; null = Studio frame layout
  // ---- social
  captions: boolean
  captionStyle: CaptionStyle
  words: string[]                  // the words being spoken right now
  wordsAt: number                  // performance.now() of the newest word
  hook: string
  cta: string
  link: string
  maxMs: number
  endAt: number                    // performance.now() when the end card started (0 = not yet)
  // ---- caches
  bg?: HTMLCanvasElement
  person?: HTMLCanvasElement
  qr?: { text: string; path: Path2D | null; count: number }
}

export const LOWER_IN_MS = 2000, LOWER_SHOW_MS = 8000, QUESTION_MS = 2000, HOOK_MS = 3000, END_MS = 3000
const FONT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif'
const ROUND = '"Arial Rounded MT Bold", "Nunito", "Varela Round", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif'
const clamp = (t: number) => Math.max(0, Math.min(1, t))
const ease = (t: number) => 1 - Math.pow(1 - clamp(t), 3)
const back = (t: number) => { const x = clamp(t), c = 1.70158; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2) }   // little overshoot
const rgba = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return `rgba(239,118,34,${a})`
  const n = parseInt(m[1], 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}
/** Deterministic pseudo-random numbers: the same shapes in every frame and on every device. */
const rnd = (i: number, salt = 0) => { const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453; return x - Math.floor(x) }

// ------------------------------------------------------------------------------------------------ backgrounds
/** Animated brand background. Drawn small (a quarter of the picture) and scaled up: soft by nature and cheap. */
export function drawBackground(g: CanvasRenderingContext2D, w: number, h: number, theme: TestimonialTheme, c: { primary: string; primaryDark: string; accent: string }, t: number) {
  const m = Math.min(w, h)
  if (theme === 'office') {
    // soft abstract light bokeh - no real room, no picture: only circles of light
    const base = g.createLinearGradient(0, 0, w, h)
    base.addColorStop(0, '#efe9df'); base.addColorStop(0.5, '#d9dde3'); base.addColorStop(1, '#b4bfcd')
    g.fillStyle = base; g.fillRect(0, 0, w, h)
    const win = g.createLinearGradient(0, 0, w, 0)
    win.addColorStop(0, 'rgba(255,255,255,.55)'); win.addColorStop(0.35, 'rgba(255,255,255,0)'); win.addColorStop(0.7, 'rgba(255,244,228,.35)'); win.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = win; g.fillRect(0, 0, w, h)
    const tones = ['rgba(255,255,255,', 'rgba(255,226,191,', rgba(c.primary, 1).replace(/1\)$/, ''), 'rgba(219,231,255,', 'rgba(255,246,230,']
    for (let i = 0; i < 30; i++) {
      const r = m * (0.05 + rnd(i, 1) * 0.13)
      const x = w * rnd(i, 2) + Math.sin(t * 0.00018 * (0.6 + rnd(i, 3)) + i) * m * 0.06
      const y = h * (0.02 + rnd(i, 4) * 0.8) + Math.cos(t * 0.00015 * (0.6 + rnd(i, 5)) + i * 2) * m * 0.04
      const a = (0.16 + rnd(i, 6) * 0.3) * (0.75 + 0.25 * Math.sin(t * 0.0009 * (0.5 + rnd(i, 7)) + i))
      const tone = tones[i % tones.length]
      const b = g.createRadialGradient(x, y, r * 0.55, x, y, r)
      b.addColorStop(0, `${tone}${a.toFixed(3)})`); b.addColorStop(0.82, `${tone}${(a * 1.25).toFixed(3)})`); b.addColorStop(1, `${tone}0)`)
      g.fillStyle = b; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
    }
    const floor = g.createLinearGradient(0, h * 0.55, 0, h)
    floor.addColorStop(0, rgba(c.accent, 0)); floor.addColorStop(1, rgba(c.accent, 0.5))
    g.fillStyle = floor; g.fillRect(0, 0, w, h)
    return
  }
  const orange = theme === 'orange'
  const base = g.createLinearGradient(0, 0, w, h)
  if (orange) { base.addColorStop(0, '#141c2a'); base.addColorStop(0.45, c.primaryDark); base.addColorStop(1, c.primary) }
  else { base.addColorStop(0, '#0a111c'); base.addColorStop(0.6, c.accent); base.addColorStop(1, '#3a2a25') }
  g.fillStyle = base; g.fillRect(0, 0, w, h)
  // the glow breathes slowly
  const pulse = 0.85 + 0.15 * Math.sin(t * 0.0011)
  const gx = w * (orange ? 0.72 : 0.92), gy = h * (orange ? 0.62 : 1.02), gr = Math.max(w, h) * (orange ? 0.75 : 0.62) * pulse
  const glow = g.createRadialGradient(gx, gy, 0, gx, gy, gr)
  glow.addColorStop(0, orange ? 'rgba(255,190,120,.85)' : rgba(c.primary, 0.78)); glow.addColorStop(0.45, rgba(c.primary, orange ? 0.45 : 0.28)); glow.addColorStop(1, rgba(c.primary, 0))
  g.fillStyle = glow; g.fillRect(0, 0, w, h)
  if (orange) {
    const shade = g.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) * 0.8)
    shade.addColorStop(0, rgba(c.accent, 0.92)); shade.addColorStop(1, rgba(c.accent, 0))
    g.fillStyle = shade; g.fillRect(0, 0, w, h)
  }
  // light streaks drifting across
  g.save()
  g.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 5; i++) {
    const span = w * 1.8, x = ((t * 0.00003 * (0.6 + rnd(i, 8)) + rnd(i, 9)) % 1) * span - w * 0.4
    const bw = w * (0.05 + rnd(i, 10) * 0.12), a = 0.035 + rnd(i, 11) * 0.05
    const s = g.createLinearGradient(x, 0, x + bw, 0)
    s.addColorStop(0, 'rgba(255,255,255,0)'); s.addColorStop(0.5, `rgba(255,${orange ? 236 : 222},${orange ? 214 : 190},${a})`); s.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = s
    g.beginPath(); g.moveTo(x + h * 0.45, 0); g.lineTo(x + bw + h * 0.45, 0); g.lineTo(x + bw - h * 0.45, h); g.lineTo(x - h * 0.45, h); g.closePath(); g.fill()
  }
  g.restore()
  // slow geometric shapes
  g.save()
  g.lineWidth = Math.max(1, m * 0.006)
  for (let i = 0; i < 7; i++) {
    const x = w * rnd(i, 12), y = h * rnd(i, 13) + Math.sin(t * 0.0002 + i) * m * 0.03, r = m * (0.07 + rnd(i, 14) * 0.16)
    g.strokeStyle = i % 2 ? rgba(c.primary, orange ? 0.3 : 0.34) : 'rgba(255,255,255,.1)'
    g.translate(x, y); g.rotate(t * 0.00006 * (i % 2 ? 1 : -1) + i)
    g.beginPath()
    if (i % 3 === 0) g.arc(0, 0, r, 0, Math.PI * 2); else g.roundRect(-r, -r, r * 2, r * 2, r * 0.28)
    g.stroke()
    g.setTransform(1, 0, 0, 1, 0, 0)
  }
  g.restore()
}

// ------------------------------------------------------------------------------------------------ helpers
type Src = CanvasImageSource | null
/** Draws the camera so that it covers the box (smart centre crop; faces sit slightly above the middle). */
function cover(ctx: CanvasRenderingContext2D, src: Src, vw: number, vh: number, x: number, y: number, w: number, h: number, filter = 'none') {
  if (!src || !vw || !vh) { ctx.fillStyle = '#131a26'; ctx.fillRect(x, y, w, h); return }
  const scale = Math.max(w / vw, h / vh), sw = w / scale, sh = h / scale
  if (filter !== 'none') ctx.filter = filter
  try { ctx.drawImage(src, (vw - sw) / 2, (vh - sh) * 0.42, sw, sh, x, y, w, h) } catch { /* frame not ready */ }
  if (filter !== 'none') ctx.filter = 'none'
}
const fit = (ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxW: number, family = FONT, min = 0.5) => {
  let fs = size
  ctx.font = `${weight} ${fs}px ${family}`
  while (fs > size * min && ctx.measureText(text).width > maxW) { fs -= Math.max(1, size * 0.04); ctx.font = `${weight} ${fs}px ${family}` }
  return fs
}
/** Greedy word wrap: returns lines of word indices. */
function wrap(ctx: CanvasRenderingContext2D, words: string[], maxW: number): number[][] {
  const lines: number[][] = []
  let cur: number[] = [], width = 0
  const space = ctx.measureText(' ').width
  words.forEach((w, i) => {
    const ww = ctx.measureText(w).width
    if (cur.length && width + space + ww > maxW) { lines.push(cur); cur = []; width = 0 }
    width += (cur.length ? space : 0) + ww
    cur.push(i)
  })
  if (cur.length) lines.push(cur)
  return lines
}
function drawLogo(ctx: CanvasRenderingContext2D, sc: Scene, x: number, y: number, h: number, alpha = 1) {
  ctx.save()
  ctx.globalAlpha *= alpha
  let w = h
  if (sc.logo && sc.logo.naturalWidth) {
    w = Math.min(h * 4, (h * sc.logo.naturalWidth) / Math.max(1, sc.logo.naturalHeight))
    ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = h * 0.25; ctx.shadowOffsetY = h * 0.06
    try { ctx.drawImage(sc.logo, x, y, w, h) } catch { /* not drawable */ }
  } else if (sc.org) {
    ctx.font = `800 ${h * 0.62}px ${FONT}`; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'
    ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = h * 0.2
    ctx.fillText(sc.org, x, y + h / 2)
    w = ctx.measureText(sc.org).width
  }
  ctx.restore()
  return w
}

// ------------------------------------------------------------------------------------------------ testimonial
function lowerThird(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, ms: number) {
  const { name, title, location } = sc.lower
  if (!name && !title) return
  const t = sc.preview ? 1500 : ms - sc.lowerAt
  if (sc.lowerAt < 0 && !sc.preview) return
  if (t < 0 || t > LOWER_SHOW_MS + 700) return
  const out = t > LOWER_SHOW_MS ? ease((t - LOWER_SHOW_MS) / 600) : 0
  const kBar = ease(t / 350), kName = ease((t - 150) / 550), kSub = ease((t - 380) / 550)
  const u = H / 100
  const x = W * 0.07, bottom = H * 0.885
  const sub = [title, location].filter(Boolean).join('   ·   ')
  const nameH = u * 8.2, subH = sub ? u * 4.6 : 0, barW = u * 1.1, pad = u * 2.4
  const top = bottom - nameH - subH
  ctx.save()
  ctx.globalAlpha = 1 - out
  ctx.translate(-out * W * 0.06, 0)
  ctx.textBaseline = 'middle'
  // accent bar
  ctx.fillStyle = sc.primary
  ctx.fillRect(x, bottom - (nameH + subH) * kBar, barW, (nameH + subH) * kBar)
  // name panel wipes in from the bar
  const fsN = fit(ctx, name || title, 800, u * 4.6, W * 0.5)
  const nameW = ctx.measureText(name || title).width + pad * 2
  if (kName > 0) {
    ctx.save()
    ctx.beginPath(); ctx.rect(x + barW, top, nameW * kName, nameH); ctx.clip()
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = u * 2
    ctx.fillStyle = rgba(sc.accent, 0.95)
    ctx.fillRect(x + barW, top, nameW, nameH)
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = '#fff'
    ctx.font = `800 ${fsN}px ${FONT}`
    ctx.fillText(name || title, x + barW + pad - (1 - kName) * u * 3, top + nameH / 2 + 1)
    ctx.restore()
  }
  if (sub && name && kSub > 0) {
    fit(ctx, sub, 600, u * 2.5, W * 0.5)
    const subW = ctx.measureText(sub).width + pad * 2
    ctx.save()
    ctx.beginPath(); ctx.rect(x + barW, top + nameH, subW * kSub, subH); ctx.clip()
    const g = ctx.createLinearGradient(x, 0, x + subW, 0)
    g.addColorStop(0, sc.primary); g.addColorStop(1, sc.primaryDark)
    ctx.fillStyle = g
    ctx.fillRect(x + barW, top + nameH, subW, subH)
    ctx.fillStyle = '#fff'
    ctx.fillText(sub, x + barW + pad - (1 - kSub) * u * 3, top + nameH + subH / 2 + 1)
    ctx.restore()
  }
  ctx.restore()
}
function questionCard(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, ms: number) {
  const q = sc.question
  if (!q) return false
  const t = ms - q.at
  if (t < 0 || t > QUESTION_MS) return false
  const a = Math.min(ease(t / 260), 1 - ease((t - (QUESTION_MS - 320)) / 320))
  const u = H / 100
  ctx.save()
  ctx.globalAlpha = a
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, 'rgba(8,13,22,.985)'); g.addColorStop(1, rgba(sc.accent, 0.975))
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W, H, 0, W, H, W * 0.6)
  glow.addColorStop(0, rgba(sc.primary, 0.5)); glow.addColorStop(1, rgba(sc.primary, 0))
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H)
  const x = W * 0.12, maxW = W * 0.76
  ctx.textBaseline = 'alphabetic'
  ctx.font = `700 ${u * 6.4}px ${FONT}`
  const words = q.text.split(/\s+/).filter(Boolean)
  let lines = wrap(ctx, words, maxW)
  let fs = u * 6.4
  while (lines.length > 3 && fs > u * 3.4) { fs -= u * 0.5; ctx.font = `700 ${fs}px ${FONT}`; lines = wrap(ctx, words, maxW) }
  const lh = fs * 1.22, blockH = lines.length * lh
  const y0 = H / 2 - blockH / 2 + fs * 0.4
  const k = ease(t / 500)
  // orange bar and the eyebrow
  ctx.fillStyle = sc.primary
  ctx.fillRect(x - u * 3.2, y0 - fs - u * 5, u * 0.9, (blockH + u * 8) * k)
  ctx.font = `700 ${u * 2.5}px ${FONT}`
  try { (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${u * 0.5}px` } catch { /* optional */ }
  ctx.fillText(`QUESTION ${q.n}${q.of > 1 ? ` OF ${q.of}` : ''}`, x, y0 - fs - u * 1.8)
  try { (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px' } catch { /* optional */ }
  ctx.fillStyle = '#fff'
  ctx.font = `700 ${fs}px ${FONT}`
  lines.forEach((ln, i) => {
    const kk = ease((t - 120 - i * 90) / 420)
    ctx.globalAlpha = a * kk
    ctx.fillText(ln.map((j) => words[j]).join(' '), x, y0 + i * lh + (1 - kk) * u * 2.5)
  })
  ctx.globalAlpha = a
  drawLogo(ctx, sc, W - W * 0.06 - u * 7, H - u * 13, u * 7, 0.95)
  ctx.restore()
  return true
}
function testimonial(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, src: Src, vw: number, vh: number, filter: string, ms: number, now: number) {
  const u = H / 100
  // 1. the animated brand background
  const bg = (sc.bg ??= document.createElement('canvas'))
  const bw = Math.max(2, Math.round(W / 4)), bh = Math.max(2, Math.round(H / 4))
  if (bg.width !== bw || bg.height !== bh) { bg.width = bw; bg.height = bh }
  drawBackground(bg.getContext('2d')!, bw, bh, sc.theme, sc, now)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(bg, 0, 0, W, H)
  const light = sc.theme === 'office'
  if (sc.mask && src && vw && vh) {
    // 2a. background replacement: the person, cut out, on the brand background
    const p = (sc.person ??= document.createElement('canvas'))
    if (p.width !== W || p.height !== H) { p.width = W; p.height = H }
    const pc = p.getContext('2d')!
    pc.globalCompositeOperation = 'source-over'
    pc.clearRect(0, 0, W, H)
    cover(pc, src, vw, vh, 0, 0, W, H, filter)
    pc.globalCompositeOperation = 'destination-in'
    pc.imageSmoothingEnabled = true
    cover(pc, sc.mask, sc.mask.width, sc.mask.height, 0, 0, W, H)
    pc.globalCompositeOperation = 'source-over'
    ctx.drawImage(p, 0, 0)
    const floor = ctx.createLinearGradient(0, H * 0.68, 0, H)
    floor.addColorStop(0, 'rgba(6,10,18,0)'); floor.addColorStop(1, 'rgba(6,10,18,.5)')
    ctx.fillStyle = floor; ctx.fillRect(0, H * 0.68, W, H * 0.32)
  } else {
    // 2b. Studio frame: the camera in a large rounded frame with a soft shadow
    const fw = W * 0.68, fh = H * 0.76, fx = (W - fw) / 2, fy = H * 0.105, r = u * 3.6
    ctx.save()
    ctx.shadowColor = light ? 'rgba(20,30,50,.38)' : 'rgba(0,0,0,.55)'; ctx.shadowBlur = u * 7; ctx.shadowOffsetY = u * 2.6
    ctx.fillStyle = '#0d131d'
    ctx.beginPath(); ctx.roundRect(fx, fy, fw, fh, r); ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.beginPath(); ctx.roundRect(fx, fy, fw, fh, r); ctx.clip()
    cover(ctx, src, vw, vh, fx, fy, fw, fh, filter)
    const shade = ctx.createLinearGradient(0, fy + fh * 0.62, 0, fy + fh)
    shade.addColorStop(0, 'rgba(6,10,18,0)'); shade.addColorStop(1, 'rgba(6,10,18,.42)')
    ctx.fillStyle = shade; ctx.fillRect(fx, fy + fh * 0.62, fw, fh * 0.38)
    ctx.restore()
    // glass edge and a brand-coloured corner
    ctx.save()
    ctx.lineWidth = Math.max(2, u * 0.32)
    ctx.strokeStyle = 'rgba(255,255,255,.32)'
    ctx.beginPath(); ctx.roundRect(fx, fy, fw, fh, r); ctx.stroke()
    ctx.lineWidth = Math.max(4, u * 0.9); ctx.lineCap = 'round'
    ctx.strokeStyle = sc.primary
    ctx.beginPath(); ctx.moveTo(fx + fw - u * 16, fy + fh); ctx.lineTo(fx + fw - r, fy + fh); ctx.arcTo(fx + fw, fy + fh, fx + fw, fy + fh - r, r); ctx.lineTo(fx + fw, fy + fh - u * 16); ctx.stroke()
    ctx.restore()
  }
  // 3. logo watermark and the tag
  const lx = W * 0.04, ly = H * 0.03, lh = u * 6
  const lw = drawLogo(ctx, sc, lx, ly, lh, 0.96)
  ctx.save()
  ctx.font = `700 ${u * 1.9}px ${FONT}`; ctx.textBaseline = 'middle'
  try { (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${u * 0.45}px` } catch { /* optional */ }
  ctx.fillStyle = light ? rgba(sc.accent, 0.82) : 'rgba(255,255,255,.82)'
  ctx.fillText('TESTIMONIAL', lx + lw + u * 1.6, ly + lh / 2 + 1)
  ctx.restore()
  // 4. lower third, question card
  lowerThird(ctx, W, H, sc, ms)
  questionCard(ctx, W, H, sc, ms)
}

// ------------------------------------------------------------------------------------------------ social
const SAMPLE = ['Your', 'words', 'appear', 'here', 'as', 'you', 'speak']
function captions(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, now: number) {
  let words = sc.words, age = now - sc.wordsAt
  if (sc.preview) { const n = 1 + (Math.floor(now / 420) % SAMPLE.length); words = SAMPLE.slice(0, n); age = now % 420 }
  if (!words.length || age > 2600) return
  // the chunk (up to four words) that holds the newest word
  const PER = 4, ci = Math.floor((words.length - 1) / PER)
  const chunk = words.slice(ci * PER, ci * PER + PER), active = chunk.length - 1
  const style = sc.captionStyle
  const fs = W * (style === 'bold' ? 0.092 : style === 'boxed' ? 0.066 : 0.052)
  const weight = style === 'minimal' ? 700 : 900
  ctx.save()
  ctx.font = `${weight} ${fs}px ${ROUND}`
  ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  const shown = style === 'minimal' ? chunk : chunk.map((w) => w.toUpperCase())
  const lines = wrap(ctx, shown, W * 0.8)
  const lh = fs * (style === 'boxed' ? 1.5 : 1.16), space = ctx.measureText(' ').width
  const cy = H * (H > W * 1.5 ? 0.7 : 0.76) - ((lines.length - 1) * lh) / 2
  ctx.globalAlpha = age > 2200 ? 1 - (age - 2200) / 400 : 1
  const pop = 1 + 0.14 * (1 - ease(age / 220))
  lines.forEach((ln, li) => {
    const widths = ln.map((j) => ctx.measureText(shown[j]).width)
    const total = widths.reduce((a, b) => a + b, 0) + space * (ln.length - 1)
    let x = (W - total) / 2
    const y = cy + li * lh
    if (style === 'boxed') {
      ctx.fillStyle = rgba(sc.accent, 0.9)
      ctx.beginPath(); ctx.roundRect(x - fs * 0.36, y - fs * 0.66, total + fs * 0.72, fs * 1.32, fs * 0.28); ctx.fill()
    }
    ln.forEach((j, k) => {
      const on = j === active, w = widths[k]
      ctx.save()
      ctx.translate(x + w / 2, y)
      if (on) ctx.scale(pop, pop)
      if (style === 'boxed') {
        if (on) { ctx.fillStyle = sc.primary; ctx.beginPath(); ctx.roundRect(-w / 2 - fs * 0.16, -fs * 0.56, w + fs * 0.32, fs * 1.12, fs * 0.2); ctx.fill() }
        ctx.fillStyle = '#fff'
      } else if (style === 'bold') {
        ctx.strokeStyle = 'rgba(8,12,20,.92)'; ctx.lineWidth = fs * 0.2
        ctx.strokeText(shown[j], -w / 2, 0)
        ctx.fillStyle = on ? sc.primary : '#fff'
      } else {
        ctx.shadowColor = 'rgba(0,0,0,.75)'; ctx.shadowBlur = fs * 0.3; ctx.shadowOffsetY = fs * 0.05
        ctx.fillStyle = on ? sc.primary : '#fff'
      }
      ctx.fillText(shown[j], -w / 2, 0)
      ctx.restore()
      x += w + space
    })
  })
  ctx.restore()
}
function hookTitle(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, ms: number, now: number) {
  const text = sc.hook.trim()
  if (!text) return
  const t = sc.preview ? now % 6000 : ms
  if (t > HOOK_MS) return
  const out = ease((t - (HOOK_MS - 350)) / 350)
  const fs0 = W * 0.105
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${fs0}px ${ROUND}`
  const words = text.split(/\s+/).filter(Boolean)
  let fs = fs0, lines = wrap(ctx, words, W * 0.82)
  while (lines.length > 3 && fs > fs0 * 0.5) { fs -= fs0 * 0.06; ctx.font = `900 ${fs}px ${ROUND}`; lines = wrap(ctx, words, W * 0.82) }
  const lh = fs * 1.42, top = H * (H > W * 1.5 ? 0.25 : 0.2)
  ctx.globalAlpha = 1 - out
  let n = 0
  lines.forEach((ln, li) => {
    const str = ln.map((j) => words[j]).join(' '), w = ctx.measureText(str).width
    const k = back((t - 120 - li * 140) / 420), y = top + li * lh - out * fs * 0.6
    if (k <= 0) return
    ctx.save()
    ctx.translate(W / 2, y); ctx.scale(k, k); ctx.rotate(li % 2 ? 0.012 : -0.016)
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = fs * 0.3; ctx.shadowOffsetY = fs * 0.08
    ctx.fillStyle = li % 2 ? '#fff' : sc.primary
    ctx.beginPath(); ctx.roundRect(-w / 2 - fs * 0.34, -fs * 0.62, w + fs * 0.68, fs * 1.24, fs * 0.24); ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = li % 2 ? sc.accent : '#fff'
    ctx.fillText(str, -w / 2, fs * 0.03)
    ctx.restore()
    n += ln.length
  })
  void n
  ctx.restore()
}
function endCard(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, now: number) {
  const t = now - sc.endAt
  const a = ease(t / 320)
  const u = W / 100
  ctx.save()
  ctx.globalAlpha = a
  const bg = (sc.bg ??= document.createElement('canvas'))
  const bw = Math.max(2, Math.round(W / 4)), bh = Math.max(2, Math.round(H / 4))
  if (bg.width !== bw || bg.height !== bh) { bg.width = bw; bg.height = bh }
  drawBackground(bg.getContext('2d')!, bw, bh, 'navy', sc, now)
  ctx.drawImage(bg, 0, 0, W, H)
  const hasQr = !!sc.link.trim()
  if (hasQr && sc.qr?.text !== sc.link.trim()) {
    const q = makeQr(sc.link.trim())
    sc.qr = { text: sc.link.trim(), path: q ? new Path2D(q.path) : null, count: q?.count ?? 0 }
  }
  const qr = hasQr && sc.qr?.path ? sc.qr : null
  const tall = H > W * 1.1
  const up = (delay: number) => { const k = ease((t - delay) / 450); ctx.globalAlpha = a * k; return (1 - k) * u * 4 }
  // logo
  const lh = u * (tall ? 17 : 12)
  let y = H * (tall ? 0.16 : 0.1)
  let dy = up(60)
  const lw = sc.logo?.naturalWidth ? Math.min(lh * 4, (lh * sc.logo.naturalWidth) / Math.max(1, sc.logo.naturalHeight)) : 0
  if (lw) drawLogo(ctx, sc, (W - lw) / 2, y + dy, lh)
  y += lh + u * (tall ? 12 : 7)
  // call to action
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
  const cta = sc.cta.trim() || 'Follow us'
  const words = cta.split(/\s+/).filter(Boolean)
  let fs = u * (tall ? 11.5 : 8.5)
  ctx.font = `900 ${fs}px ${ROUND}`
  let lines = wrap(ctx, words, W * 0.84)
  while (lines.length > 3 && fs > u * 5) { fs -= u * 0.6; ctx.font = `900 ${fs}px ${ROUND}`; lines = wrap(ctx, words, W * 0.84) }
  dy = up(180)
  ctx.fillStyle = '#fff'
  lines.forEach((ln, i) => ctx.fillText(ln.map((j) => words[j]).join(' '), W / 2, y + fs * 0.8 + i * fs * 1.14 + dy))
  y += lines.length * fs * 1.14 + u * 3
  ctx.fillStyle = sc.primary
  const lineW = u * 18 * ease((t - 300) / 500)
  ctx.beginPath(); ctx.roundRect(W / 2 - lineW / 2, y + dy, lineW, u * 1.3, u * 0.65); ctx.fill()
  y += u * (tall ? 10 : 6)
  // QR code of the link
  if (qr) {
    const size = Math.min(W * (tall ? 0.46 : 0.32), H - y - u * 16)
    dy = up(380)
    if (size > u * 14) {
      const x = (W - size) / 2, pad = size * 0.07
      ctx.save()
      ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = u * 4; ctx.shadowOffsetY = u * 1.2
      ctx.fillStyle = '#fff'
      ctx.beginPath(); ctx.roundRect(x, y + dy, size, size, size * 0.08); ctx.fill()
      ctx.restore()
      ctx.save()
      const cell = (size - pad * 2) / qr.count
      ctx.translate(x + pad, y + dy + pad); ctx.scale(cell, cell)
      ctx.fillStyle = '#0d131d'
      ctx.fill(qr.path!)
      ctx.restore()
      y += size + u * 5
    }
    const shown = sc.link.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')
    fit(ctx, shown, 600, u * (tall ? 4 : 3), W * 0.84)
    ctx.fillStyle = 'rgba(255,255,255,.86)'
    ctx.fillText(shown, W / 2, y + dy)
  }
  ctx.textAlign = 'start'
  ctx.restore()
}
function social(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, src: Src, vw: number, vh: number, filter: string, ms: number, now: number) {
  ctx.fillStyle = '#0d131d'; ctx.fillRect(0, 0, W, H)
  cover(ctx, src, vw, vh, 0, 0, W, H, filter)
  const top = ctx.createLinearGradient(0, 0, 0, H * 0.2)
  top.addColorStop(0, 'rgba(6,10,18,.5)'); top.addColorStop(1, 'rgba(6,10,18,0)')
  ctx.fillStyle = top; ctx.fillRect(0, 0, W, H * 0.2)
  const bot = ctx.createLinearGradient(0, H * 0.62, 0, H)
  bot.addColorStop(0, 'rgba(6,10,18,0)'); bot.addColorStop(1, 'rgba(6,10,18,.6)')
  ctx.fillStyle = bot; ctx.fillRect(0, H * 0.62, W, H * 0.38)
  const u = W / 100
  // brand bug
  const k = sc.preview ? 1 : back(ms / 500)
  ctx.save()
  const bs = u * 12, bx = u * 6, by = H * (H > W * 1.5 ? 0.07 : 0.045)
  ctx.translate(bx + bs / 2, by + bs / 2); ctx.scale(k, k)
  drawLogo(ctx, sc, -bs / 2, -bs / 2, bs)
  ctx.restore()
  hookTitle(ctx, W, H, sc, ms, now)
  if (sc.captions) captions(ctx, W, H, sc, now)
  // progress along the bottom
  const p = sc.preview ? (now % 6000) / 6000 : sc.maxMs > 0 ? clamp(ms / sc.maxMs) : 0
  const ph = Math.max(8, u * 1.1)
  ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(0, H - ph, W, ph)
  ctx.fillStyle = sc.primary; ctx.fillRect(0, H - ph, W * p, ph)
  if (p > 0.002 && p < 1) { ctx.beginPath(); ctx.arc(W * p, H - ph / 2, ph * 0.9, 0, Math.PI * 2); ctx.fill() }
  if (sc.endAt) endCard(ctx, W, H, sc, now)
}

/** Draws one frame of a mode. `ms` is the recorded time so far, `now` drives the idle animations. */
export function drawScene(ctx: CanvasRenderingContext2D, W: number, H: number, sc: Scene, src: Src, vw: number, vh: number, filter: string, ms: number, now: number) {
  ctx.save()
  try {
    if (sc.mode === 'testimonial') testimonial(ctx, W, H, sc, src, vw, vh, filter, ms, now)
    else social(ctx, W, H, sc, src, vw, vh, filter, ms, now)
  } finally { ctx.restore(); ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over'; ctx.textAlign = 'start' }
}
