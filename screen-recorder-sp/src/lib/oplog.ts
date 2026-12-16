/** Small in-memory operation log shown on the Diagnostics page. */
const lines: string[] = []
const subs = new Set<() => void>()
let version = 0

export function log(msg: string) {
  lines.push(`${new Date().toISOString().slice(11, 23)}  ${msg}`)
  if (lines.length > 400) lines.splice(0, lines.length - 400)
  version++
  subs.forEach((f) => f())
}
export const getLog = () => lines
export const logVersion = () => version
export const subscribeLog = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
