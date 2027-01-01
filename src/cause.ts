/** Root cause rules and the "close it" case: pure logic, no AI, free of React so it can be tested. */
import type { ContainEntry } from './blast'
import type { SignIn } from './evidence'
import { esc } from './evidence'
import type { LeakHit } from './types'

export type Sure = 'strong' | 'likely' | 'possible'
export interface Fix { id: string; text: string; why?: string; link?: string }
export interface Cause { id: string; title: string; sure: Sure; because: string; fixes: Fix[] }
const ENTRA = 'https://entra.microsoft.com'
const n = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[\s_-]/g, '')
const OLD_CLIENT = /imap|pop3?$|^pop|authenticatedsmtp|^smtp|activesync|autodiscover|mapioverhttp|exchangewebservices|otherclients/

/**
 * How the thief most likely got in. `unknown` are the sign-ins from addresses a person ticked as "not ours".
 * Each rule says why it fired; no rule firing means "not known", never "no problem".
 */
export function findCauses(p: { hits: LeakHit[]; mine: SignIn[]; unknown: SignIn[] }): Cause[] {
  const out: Cause[] = [], won = p.unknown.filter((s) => s.ok)
  const malware = p.hits.filter((h) => h.malware), pw = p.hits.filter((h) => !h.malware && h.exposed.some((x) => /password/i.test(x)))
  const names = (h: LeakHit[]) => [...new Set(h.map((x) => x.source))].join(', ')
  if (malware.length) out.push({ id: 'malware', title: 'Password-stealing malware on a device', sure: 'strong', because: `The login is in stolen malware data (${names(malware)}).`, fixes: [
    { id: 'device', text: 'Clean or replace the infected device before anyone uses it again', why: 'A new password typed on an infected device is stolen again. It can be a private computer.' },
    { id: 'saved', text: 'Change every other password that was saved in that browser', why: 'This malware takes all saved logins, not only this one.' }] })
  const fails = won.length ? Math.max(...won.map((w) => p.mine.filter((s) => !s.ok && s.at < w.at && Date.parse(w.at) - Date.parse(s.at) <= 864e5).length)) : 0
  if (fails >= 10) out.push({ id: 'guessed', title: 'The password was guessed', sure: 'likely', because: `${fails} failed sign-ins in the 24 hours before an unknown sign-in worked.`, fixes: [
    { id: 'guess', text: 'Ban weak passwords and keep account lockout on', link: ENTRA, why: 'Entra ID > Authentication methods > Password protection.' }] })
  if (pw.length) out.push({ id: 'reused', title: 'The same password was used on another website', sure: won.length && !malware.length ? 'likely' : 'possible', because: `Passwords leaked from: ${names(pw)}.${won.length ? ' An unknown sign-in worked after it.' : ' Ask the person if the work password was the same.'}`, fixes: [
    { id: 'reuse', text: 'Use a new password that is used nowhere else', why: 'A password manager makes this easy.' }] })
  const oldApp = won.filter((s) => OLD_CLIENT.test(n(s.client)))
  if (oldApp.length) out.push({ id: 'old', title: 'An old mail program type was used', sure: 'strong', because: `An unknown sign-in worked through "${oldApp[0]!.client}", which cannot ask for a second check.`, fixes: [
    { id: 'legacy', text: 'Block old sign-in types for everyone', link: ENTRA, why: 'Entra ID > Conditional Access > "Block legacy authentication".' }] })
  const device = won.filter((s) => n(s.protocol).includes('devicecode'))
  if (device.length) out.push({ id: 'device-code', title: 'Tricked into typing a sign-in code', sure: 'likely', because: 'An unknown sign-in used the "device code" method, a common trick in fake support messages.', fixes: [
    { id: 'code', text: 'Block device code sign-in where nobody needs it', link: ENTRA, why: 'Entra ID > Conditional Access > Authentication flows.' }] })
  const mfa = (s: SignIn) => /satisf|completed/i.test(s.mfa ?? '')
  const passed = won.filter((s) => mfa(s))
  if (passed.length) out.push({ id: 'session', title: 'The second check was passed or a session was stolen', sure: 'possible', because: `An unknown sign-in had a passed second check ("${passed[0]!.mfa}"). A fake sign-in page or a stolen session can do this.`, fixes: [
    { id: 'phish', text: 'Use passkeys or security keys for this person', link: ENTRA, why: 'They do not work on fake sign-in pages.' },
    { id: 'mailhunt', text: 'Find the fake email or message and remove it for everyone' }] })
  const single = won.filter((s) => n(s.requirement).includes('singlefactor') && !mfa(s))
  if (single.length) out.push({ id: 'no-mfa', title: 'No second check was asked', sure: 'likely', because: `${single.length} unknown sign-in(s) worked with only one factor, so the password alone was enough.`, fixes: [
    { id: 'mfa-on', text: 'Turn on multifactor authentication for everyone', link: ENTRA, why: 'Entra ID > Conditional Access, or Security defaults.' }] })
  const rank = { strong: 0, likely: 1, possible: 2 }
  return out.sort((a, b) => rank[a.sure] - rank[b.sure])
}

/** Every case, in the order Microsoft gives for a compromised account (Defender for Office 365 documentation). */
const ALWAYS: Fix[] = [
  { id: 'password', text: 'Reset the password from a clean device', link: ENTRA },
  { id: 'methods', text: 'Remove sign-in methods and devices the person does not know', link: ENTRA, why: 'A thief adds their own phone to get back in.' },
  { id: 'consent', text: 'Remove apps the person did not allow', link: ENTRA, why: 'An allowed app keeps access after a password change.' },
  { id: 'roles', text: 'Check the admin roles of this person', link: ENTRA },
  { id: 'forward', text: 'Delete unknown mail forwarding and inbox rules', link: 'https://admin.exchange.microsoft.com', why: 'They keep sending mail to the thief in silence.' },
]
export const fixList = (causes: Cause[], openItems: number): Fix[] => [
  ...ALWAYS, ...causes.flatMap((c) => c.fixes),
  { id: 'items', text: openItems ? `Review ${openItems} item(s) changed after the leak` : 'Review the items changed after the leak', why: 'Look for new steps that send data out. Pause or quarantine what you do not trust.' },
  { id: 'quiet', text: 'Load a newer sign-in log and check that the thief is out', why: 'Download it again at least 1 hour after the lock.' },
]

/** When the last real lock was sent to Microsoft for this person. */
export const lockedAt = (log: ContainEntry[], email: string, demo: boolean) => log.filter((l) => !l.dryRun && l.demo === demo && l.person === email && l.action === 'Revoke sessions' && l.status !== 'failed').map((l) => l.at).sort().pop() ?? ''
export type After = { state: 'not-locked' | 'need-log' | 'quiet' | 'active'; at?: string; ip?: string }
/** Is the thief still getting in? Open access can last about an hour after the lock, so only later sign-ins count. */
export function afterLock(lock: string, mine: SignIn[], unknown: SignIn[]): After {
  if (!lock) return { state: 'not-locked' }
  const from = new Date(Date.parse(lock) + 36e5).toISOString()
  const back = unknown.filter((s) => s.ok && s.at > from).sort((a, b) => b.at.localeCompare(a.at))[0]
  if (back) return { state: 'active', at: back.at, ip: back.ip }
  return { state: mine.some((s) => s.at > from) ? 'quiet' : 'need-log' }
}

export type Mark = 'done' | 'skip'
export interface CaseFile { marks: Record<string, { as: Mark; at: string }>; closedAt?: string }
/** What still stops this case from being closed. Empty = it can be closed. */
export function openPoints(fixes: Fix[], c: CaseFile, after: After): string[] {
  return [after.state === 'not-locked' && 'The login is not locked yet.', after.state === 'active' && 'An unknown address still gets in after the lock.',
    ...fixes.filter((f) => !c.marks[f.id] && !(f.id === 'quiet' && after.state === 'quiet')).map((f) => f.text)].filter(Boolean) as string[]
}

export function closingHtml(p: { person: string; leak: string; leakDate: string; causes: Cause[]; fixes: Fix[]; file: CaseFile; after: After; lock: string; actions: ContainEntry[]; demo: boolean }): string {
  const li = (x: string[]) => `<ul>${x.map((t) => `<li>${t}</li>`).join('')}</ul>`
  const left = openPoints(p.fixes, p.file, p.after)
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Incident closing report</title><style>body{font:15px/1.55 Segoe UI,Arial,sans-serif;max-width:760px;margin:36px auto;padding:0 18px;color:#111;background:#fff}h2{font-size:18px;margin:24px 0 4px}small{color:#555}.n{border:2px solid #a33;padding:10px}</style>
<h1>Incident closing report</h1>${p.demo ? '<p class="n"><b>DEMO DATA. This did not happen.</b></p>' : ''}
<p><b>${esc(p.person)}</b><br>Leak: ${esc(p.leak || 'unknown source')}${p.leakDate ? `, ${esc(p.leakDate)}` : ''}<br>Status: <b>${p.file.closedAt && !left.length ? `closed ${esc(p.file.closedAt)}` : 'OPEN'}</b></p>
<h2>How it happened</h2>${p.causes.length ? li(p.causes.map((c) => `<b>${esc(c.title)}</b> (${c.sure}). ${esc(c.because)}`)) : '<p>The cause is not known.</p>'}<p><small>Worked out with fixed rules from the leak and the sign-in log. It is a lead, not proof.</small></p>
<h2>What was fixed</h2>${li(p.fixes.map((f) => { const m = p.file.marks[f.id], auto = f.id === 'quiet' && p.after.state === 'quiet'; return `${esc(f.text)}: <b>${m ? (m.as === 'done' ? 'done' : 'not needed') : auto ? 'checked in the log' : 'OPEN'}</b>${m ? ` <small>${esc(m.at)}</small>` : ''}` }))}<p><small>"Done" was marked by a person. Blast Map did not check those steps.</small></p>
<h2>Actions sent by Blast Map</h2>${p.actions.length ? li(p.actions.map((a) => `${esc(a.at)}: ${esc(a.action)}, ${esc(a.target)} (${a.status === 'unconfirmed' ? 'sent, not confirmed' : esc(a.status)})`)) : '<p>None.</p>'}${left.length ? `<h2>Still open</h2>${li(left.map(esc))}` : ''}</html>`
}
