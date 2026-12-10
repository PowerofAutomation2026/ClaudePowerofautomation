/** QR codes are generated in the browser (qrcode-generator, MIT): the share link never leaves the device for this. */
import qrcode from 'qrcode-generator'

export interface Qr { count: number; path: string }
/** Module matrix of `text` as one SVG path (each dark module is a 1x1 square; add a quiet zone when drawing). */
export function makeQr(text: string): Qr | null {
  try {
    const q = qrcode(0, 'M')
    q.addData(text, 'Byte')
    q.make()
    const n = q.getModuleCount()
    let path = ''
    for (let r = 0; r < n; r++) {
      let run = 0
      for (let c = 0; c <= n; c++) {
        const dark = c < n && q.isDark(r, c)
        if (dark) run++
        else if (run) { path += `M${c - run} ${r}h${run}v1h-${run}z`; run = 0 }
      }
    }
    return { count: n, path }
  } catch { return null }     // text too long for a QR code
}
export const qrSvg = (q: Qr, px = 512) => `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="-4 -4 ${q.count + 8} ${q.count + 8}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${q.count + 8}" height="${q.count + 8}" fill="#fff"/><path d="${q.path}" fill="#000"/></svg>`
/** PNG of the code (white quiet zone included), for saving or pasting into a slide. */
export function qrPng(q: Qr, px = 720): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d')!; x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, px, px); c.toBlob((b) => resolve(b), 'image/png') }
    img.onerror = () => resolve(null)
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(q, px))}`
  })
}
