/** Breach rehearsal (a 10-minute practice story) and the emergency card. Pure logic, free of React. Both only read. */
import { atRisk } from './blast'
import { esc } from './evidence'
import type { DrillRow } from './insight'
import type { Asset, ConnectionInfo, Person } from './types'

// ---------- breach rehearsal ----------
export interface RStep { title: string; story: string; ask: string; options: string[]; right: number; why: string }
export interface Rehearsal { person: Person; steps: RStep[]; flows: string[]; agents: string[]; conns: number | null; partial: boolean }

/** Five fixed steps, told with the person's real items. The right answers follow the order this app uses: look, lock, keep evidence, warn, recover. */
export function buildRehearsal(person: Person, assets: Asset[], conns: ConnectionInfo[] | null, partial: boolean): Rehearsal {
  const flows = atRisk(assets, {}).map((a) => a.name), agents = assets.filter((a) => a.kind === 'agent').map((a) => a.name)
  const flow = flows[0] ? `the flow "${flows[0]}"` : 'a flow of this person', n = flows.length, first = person.name.split(' ')[0] || person.name
  const runs = `${n} running flow${n === 1 ? '' : 's'}${agents.length ? ` and ${agents.length} AI agent${agents.length === 1 ? '' : 's'}` : ''}`
  const steps: RStep[] = [
    { title: 'First alert', story: `08:10. A breach service says: the work password of ${person.email} is in a new leak.`, ask: 'What do you do first?',
      options: ['Delete the account, so nobody can use it.', `Look at what this login runs (${runs}) and who can take it over. Then decide.`, 'Wait until there is proof that somebody used the password.'], right: 1,
      why: `First know what stops when you lock. ${n ? `${n} running flow(s) depend on this one login.` : 'Here nothing runs on this login, so you can lock fast.'} Deleting breaks things and destroys traces. Waiting gives a thief time.` },
    { title: 'Unknown sign-in', story: `08:25. The sign-in log shows a sign-in as ${person.name} from a country where ${first} is not. It worked.`, ask: 'What now?',
      options: [`Lock the login now: end all sessions and block sign-in. Call ${first} by phone.`, `Send ${first} an email and ask if it was them.`, 'Only change the password.'], right: 0,
      why: `A sign-in by a stranger is an emergency. Lock now and accept that ${n ? `${n} flow(s) may stop` : 'something may stop'}: that is the smaller harm. Use the phone, because the thief may read the mailbox. A new password alone does not end sessions that are already open.` },
    { title: 'A changed flow', story: `08:40. You see that ${flow} was changed 15 minutes after that sign-in.`, ask: 'What do you do with it?',
      options: ['Delete it.', 'Leave it running. The business needs it.', 'Turn it off, do not delete it, and save how it looks now.'], right: 2,
      why: 'A changed flow can send data out or send fake emails. Turn it off, and keep it: it shows what the thief wanted. Deleting it destroys that.' },
    { title: 'A supplier calls', story: `09:30. A supplier calls. They got an email from ${person.name} with new bank details for the next payment.`, ask: 'What do you say and do?',
      options: ['Answer that email and ask if it is real.', 'Say: pay nothing, and check every change by a phone number you already know. Then warn the other suppliers and your bank.', 'Nothing. It is the problem of the supplier.'], right: 1,
      why: 'The thief uses the stolen mailbox to ask for money. Stop the payment by phone, warn others who may have got the same email, and write down who you told and when.' },
    { title: 'Back to work', story: `The next day. The login is locked and ${first} has a new password and a second sign-in check.`, ask: 'How do you start things again?',
      options: ['Turn everything on again at once.', `A new owner signs in to the connections${conns?.length ? ` (${conns.length})` : ''}, checks each changed item, and turns them on one by one. Write down what happened.`, `Give ${first} the old password back, so the flows work again.`], right: 1,
      why: 'Connections keep working with the old sign-in until somebody signs in again. Check before you turn things on, one by one, and keep a short record. It helps with insurance and with the next time.' },
  ]
  return { person, steps, flows, agents, conns: conns ? conns.length : null, partial }
}
export const rehearsalScore = (r: Rehearsal, picks: (number | undefined)[]) => r.steps.filter((s, i) => picks[i] === s.right).length
/** What this rehearsal showed is missing: wrong decisions, and weak points in the real items. */
export function rehearsalGaps(r: Rehearsal, picks: (number | undefined)[]): string[] {
  return [
    ...r.steps.flatMap((s, i) => (picks[i] === s.right ? [] : [`${s.title}: ${picks[i] === undefined ? 'no decision was made.' : 'another decision was made.'} ${s.why}`])),
    ...(r.flows.length ? [`${r.flows.length} running flow(s) depend on the login of one person. Move them to a service account, or write down a backup owner.`] : []),
    ...(r.conns === null ? ['The connections of this person could not be read, so nobody knows what must be signed in again.'] : []),
    ...(r.partial ? ['Some environments could not be read, so the real numbers can be higher.'] : []),
  ]
}
const PAGE = 'body{font:16px/1.55 Segoe UI,Arial,sans-serif;max-width:760px;margin:36px auto;padding:0 18px;color:#111;background:#fff}h1{font-size:26px}h2{font-size:18px;margin:24px 0 4px}small{color:#555}.n{border:3px solid #a33;padding:8px 12px;font-weight:700}td,th{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}table{border-collapse:collapse;width:100%}@media print{body{margin:0 auto}}'
export function rehearsalHtml(r: Rehearsal, picks: (number | undefined)[], demo: boolean, now = new Date().toISOString()): string {
  const gaps = rehearsalGaps(r, picks)
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>REHEARSAL - breach practice</title><style>${PAGE}</style>
<p class="n">REHEARSAL. This is a practice. Nothing on this page happened.${demo ? ' It uses demo data.' : ''}</p>
<h1>Breach rehearsal: ${esc(r.person.name)}</h1><p><small>Done ${esc(now.slice(0, 16).replace('T', ' '))} UTC. Story built from ${r.flows.length} running flow(s), ${r.agents.length} agent(s) and ${r.conns ?? 'an unknown number of'} connection(s) of ${esc(r.person.email)}.</small></p>
<h2>Score: ${rehearsalScore(r, picks)} of ${r.steps.length}</h2>
<table><tr><th>Step</th><th>Your decision</th><th>Result</th></tr>${r.steps.map((s, i) => `<tr><td><b>${esc(s.title)}</b><br><small>${esc(s.story)}</small></td><td>${esc(picks[i] === undefined ? 'No decision' : s.options[picks[i]!])}</td><td>${picks[i] === s.right ? 'Right' : `Better: ${esc(s.options[s.right])}`}</td></tr>`).join('')}</table>
<h2>Gaps to close</h2>${gaps.length ? `<ul>${gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : '<p>No gap was found in this rehearsal. Try it with another person.</p>'}
<p class="n">REHEARSAL. Nothing was changed in your tenant and nobody was told.</p></html>`
}

// ---------- emergency card ----------
export interface CardContact { role: string; name: string; phone: string }
export interface CardInput { company: string; contacts: CardContact[]; office: string; critical: { name: string; flows: string[]; backup: string }[]; demo: boolean; now?: string }
export const CARD_ROLES = ['Who decides', 'If that person is away', 'IT helper or IT company', 'Bank', 'Insurance']
/** Phone numbers only: digits, spaces and + ( ) - . / x. So a password cannot be typed into a phone field by mistake. */
export const cleanPhone = (s: string) => s.replace(/[^0-9+()\-./ x]/gi, '').slice(0, 30)
export const cleanName = (s: string) => s.replace(/[\u0000-\u001f]/g, ' ').slice(0, 60)
export const CARD_STEPS = [
  'Stay calm. Write down the time and what you saw.',
  'Call the person who decides. Use the phone, not email or chat: they may be read by the attacker.',
  'Lock the login that leaked: end its sessions and block sign-in (Blast Map, or Microsoft Entra admin center, Users).',
  'Delete nothing. Take a computer that may be infected off the network (cable out, Wi-Fi off), but do not wipe it.',
  'Change passwords from a clean device. Start with admin accounts and email.',
  'Tell the bank, the insurance and the suppliers if money or their data may be touched. Report it (see below) and ask about deadlines of your data protection law.',
]
/** Official places to report. Web addresses only: phone numbers change and differ by country, so none is printed here. */
export const CARD_REPORT = [
  { where: 'USA', name: 'FBI Internet Crime Complaint Center', url: 'https://www.ic3.gov' },
  { where: 'USA', name: 'CISA', url: 'https://www.cisa.gov/report' },
  { where: 'United Kingdom', name: 'National Cyber Security Centre', url: 'https://www.ncsc.gov.uk' },
  { where: 'European Union', name: 'Europol: report cybercrime in your country', url: 'https://www.europol.europa.eu/report-a-crime/report-cybercrime-online' },
  { where: 'Australia', name: 'Australian Cyber Security Centre', url: 'https://www.cyber.gov.au' },
  { where: 'Canada', name: 'Canadian Centre for Cyber Security', url: 'https://www.cyber.gc.ca' },
]
/** The people with the most running flows, from the last fire drill. People who could not be read are left out, and the card says so. */
export const cardCritical = (rows: DrillRow[], backups: Record<string, string>, max = 5) => rows.filter((r) => !r.error && r.flows.length).slice(0, max).map((r) => ({ name: r.name, flows: r.flows.slice(0, 3), backup: backups[r.email] ?? '' }))
export function cardHtml(c: CardInput): string {
  const line = '<span class="l"></span>'
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Emergency card</title><style>${PAGE}body{font-size:14px;line-height:1.4}h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:14px 0 4px}.l{display:inline-block;min-width:170px;border-bottom:1px solid #333;height:1em}ol{margin:4px 0;padding-left:22px}</style>
<h1>Emergency card${c.company ? `: ${esc(c.company)}` : ''}</h1><p><small>Leaked login or attack. Print this and keep it on paper: it must work when computers do not. Written ${esc((c.now ?? new Date().toISOString()).slice(0, 10))}.${c.demo ? ' DEMO DATA.' : ''}</small></p>
<h2>Who to call</h2><table>${c.contacts.map((x) => `<tr><th>${esc(x.role)}</th><td>${x.name ? esc(x.name) : line}</td><td>${x.phone ? esc(x.phone) : line}</td></tr>`).join('')}</table>
<h2>The first 6 steps</h2><ol>${CARD_STEPS.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
<h2>What must not stop</h2>${c.critical.length ? `<table><tr><th>Runs on the login of</th><th>Important flows</th><th>Backup owner</th></tr>${c.critical.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.flows.join(', '))}</td><td>${x.backup ? esc(x.backup) : line}</td></tr>`).join('')}</table>` : '<p>Not filled in. Run the fire drill in Blast Map, then make this card again.</p>'}
<h2>Where to report</h2><ul>${c.office ? `<li>Your own office: ${esc(c.office)}</li>` : ''}${CARD_REPORT.map((r) => `<li>${esc(r.where)}: ${esc(r.name)}, ${esc(r.url)}</li>`).join('')}</ul>
<p><small>Never write a password on this card. Check the names and numbers twice a year.</small></p></html>`
}
