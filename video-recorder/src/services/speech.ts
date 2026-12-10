/** Live captions through the browser's Web Speech API (Chrome / Edge / Safari). Hidden where it does not exist. */
import { log } from '../lib/oplog'

/* eslint-disable @typescript-eslint/no-explicit-any */
const Ctor: any = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : undefined
export const speechSupported = typeof Ctor === 'function'

/** Starts continuous recognition; returns a stop function. The service ends itself every minute or so - it is restarted. */
export function startSpeech(onFinal: (text: string) => void, onInterim: (text: string) => void, onFatal: (why: string) => void): () => void {
  if (!speechSupported) return () => undefined
  let stopped = false
  let rec: any = null
  let restarts = 0
  const begin = () => {
    if (stopped) return
    try {
      rec = new Ctor()
      rec.continuous = true
      rec.interimResults = true
      rec.lang = navigator.language || 'en-US'
      rec.onresult = (ev: any) => {
        let interim = ''
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i]
          const text = String(r[0]?.transcript ?? '').trim()
          if (!text) continue
          if (r.isFinal) onFinal(text); else interim += (interim ? ' ' : '') + text
        }
        onInterim(interim)
      }
      rec.onerror = (ev: any) => {
        const code = String(ev?.error ?? '')
        if (code === 'no-speech' || code === 'aborted') return
        log(`captions: ${code}`)
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'language-not-supported') { stopped = true; onFatal(code) }
      }
      rec.onend = () => { onInterim(''); if (!stopped && restarts++ < 500) setTimeout(begin, 250) }
      rec.start()
    } catch (e) { log(`captions: could not start - ${String(e)}`); stopped = true; onFatal(String(e)) }
  }
  begin()
  return () => { stopped = true; try { rec?.stop() } catch { /* ignore */ } }
}
