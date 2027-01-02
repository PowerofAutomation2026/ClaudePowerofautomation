/** Supplier shock: a company in the public breach list that one of your connections points to. Pure logic, free of React. */
import { esc } from './evidence'
import { NotChecked } from './free'
import type { ConnectionInfo } from './types'

export interface ListedBreach { name: string; title: string; domain?: string; breachDate?: string; added: string; data: string[]; malware?: boolean; accounts?: number }
const DAY = /^\d{4}-\d\d-\d\d$/

/** Answer of the free-checks connector. Anything unclear is "not checked", never "no breach". */
export function readBreachList(d: unknown): ListedBreach[] {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const x = d as any
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new NotChecked('The public list of breaches sent an answer this app cannot read.')
  if (x.checked !== true) throw new NotChecked(typeof x.message === 'string' && x.message ? x.message.slice(0, 200) : 'The public list of breaches did not answer.', x.reason === 'rate_limit')
  if (!Array.isArray(x.breaches) || typeof x.total !== 'number' || x.total < 1) throw new NotChecked('The public list of breaches sent an answer this app cannot read.')
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  return x.breaches.map((b: any) => {
    if (!b || typeof b.name !== 'string' || !b.name || !DAY.test(String(b.added))) throw new NotChecked('The public list of breaches sent an answer this app cannot read.')
    return { name: b.name, title: typeof b.title === 'string' && b.title ? b.title : b.name, domain: typeof b.domain === 'string' && b.domain ? b.domain.toLowerCase() : undefined, breachDate: DAY.test(String(b.breach_date)) ? b.breach_date : undefined, added: b.added, data: Array.isArray(b.data) ? b.data.filter((s: unknown) => typeof s === 'string').slice(0, 12) : [], malware: b.malware_log === true, accounts: Number.isInteger(b.accounts) && b.accounts > 0 ? b.accounts : undefined }
  })
}

/** Connector name as the platform gives it -> the websites of the company behind it. Short on purpose: only names that cannot mean another company. */
export const ALIASES: Record<string, string[]> = {
  dropbox: ['dropbox.com'], box: ['box.com'], salesforce: ['salesforce.com'], slack: ['slack.com'], twilio: ['twilio.com'], sendgrid: ['sendgrid.com', 'twilio.com'], mailchimp: ['mailchimp.com'], docusign: ['docusign.com'],
  adobesign: ['adobe.com'], adobecreativecloud: ['adobe.com'], adobepdftools: ['adobe.com'], github: ['github.com'], trello: ['trello.com', 'atlassian.com'], jira: ['atlassian.com'], confluence: ['atlassian.com'], bitbucket: ['bitbucket.org', 'atlassian.com'],
  zendesk: ['zendesk.com'], twitter: ['twitter.com', 'x.com'], linkedinv2: ['linkedin.com'], linkedin: ['linkedin.com'], facebook: ['facebook.com'], instagram: ['instagram.com'], googledrive: ['google.com'], googlecalendar: ['google.com'], googlesheet: ['google.com'],
  gmail: ['google.com'], googletasks: ['google.com'], googlecontacts: ['google.com'], asana: ['asana.com'], shopify: ['shopify.com'], stripe: ['stripe.com'], hubspot: ['hubspot.com'], hubspotcrm: ['hubspot.com'], zoom: ['zoom.us'], smartsheet: ['smartsheet.com'],
  surveymonkey: ['surveymonkey.com'], eventbrite: ['eventbrite.com'], pipedrive: ['pipedrive.com'], freshdesk: ['freshdesk.com', 'freshworks.com'], servicenow: ['servicenow.com', 'service-now.com'], wordpress: ['wordpress.com'], mondaycom: ['monday.com'], oktaip: ['okta.com'],
  snowflake: ['snowflake.com'], snowflakeip: ['snowflake.com'], pagerduty: ['pagerduty.com'], typeform: ['typeform.com'], jotform: ['jotform.com'], calendly: ['calendly.com'], airtable: ['airtable.com'], notion: ['notion.so'], clickup: ['clickup.com'],
}
/** Microsoft's own connectors and building blocks. Their names are common words ("Teams", "Planner", "Forms"), so they are never matched by name. */
const OWN = /^(office365.*|sharepoint.*|onedrive.*|teams|planner|outlook.*|excel.*|word.*|onenote.*|todo|yammer|shifts|kaizala|bookings|forms|microsoftforms|commondataservice.*|dynamics.*|sql.*|azure.*|microsoft.*|powerbi|powerapps.*|powerplatform.*|flow.*|logicflows|approvals|rss|http.*|webcontents|sendmail|notifications|flowpush|keyvault|servicebus|documentdb|eventhubs|visualstudioteamservices|bing.*|msn.*|translator.*|cognitiveservices.*|conversionservice|filesystem|ftp|sftp.*|smtp|dataflows|uiflow|unknown)$/
const SECOND = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'])
/** "shop.dropbox.co.uk" -> "dropbox". The part a company is known by. */
export function siteLabel(domain: string): string {
  const p = domain.toLowerCase().split('.').filter(Boolean)
  if (p.length < 2) return ''
  return p.length >= 3 && p.at(-1)!.length === 2 && SECOND.has(p.at(-2)!) ? p.at(-3)! : p.at(-2)!
}
const root = (domain: string) => { const l = siteLabel(domain), p = domain.toLowerCase().split('.'); return p.slice(p.lastIndexOf(l)).join('.') }
/** Connectors a company built itself are named "new_..._hash". Their supplier cannot be known from the name. */
export const isCustom = (connector: string) => /^new[-_]/i.test(connector) || /-5f|-20/i.test(connector)
export const customName = (connector: string) => connector.replace(/-5f/gi, '_').replace(/-20/gi, ' ').replace(/^new_/i, '').replace(/_[0-9a-f]{4,}$/i, '').trim() || connector

/** Why this connector may belong to the breached company, or null. Only two strict rules: the explicit table, or exactly the same name as the website. */
export function matchSupplier(connector: string, b: ListedBreach): string | null {
  const c = connector.toLowerCase().replace(/^shared_/, '')
  if (!b.domain || isCustom(c) || OWN.test(c)) return null
  if (ALIASES[c]) return ALIASES[c]!.includes(root(b.domain)) ? `the connector "${c}" belongs to ${root(b.domain)}` : null
  // A short word like "box" or "x" is too easy to mix up, so it needs a line in the table above.
  return c.length >= 5 && c === siteLabel(b.domain).replace(/[^a-z0-9]/g, '') ? `the connector "${c}" has the same name as the breached website ${b.domain}` : null
}

export interface Holder { email: string; name: string; connections: ConnectionInfo[] | null; flows: string[]; partial: boolean }
export interface Shock { breach: ListedBreach; connector: string; reason: string; users: { email: string; name: string; connections: string[]; envs: string[]; flows: string[] }[] }
export interface ShockResult { shocks: Shock[]; custom: string[]; unread: string[]; partial: string[]; connectors: number; listed: number }
/** Newest breach first. People whose connections could not be read are named, never counted as "no supplier". */
export function supplierShock(breaches: ListedBreach[], people: Holder[]): ShockResult {
  const read = people.filter((p) => p.connections), all = read.flatMap((p) => p.connections!.map((c) => ({ p, c })))
  const names = [...new Set(all.map((x) => x.c.connector.toLowerCase()))]
  const shocks = breaches.flatMap((breach) => names.flatMap((connector) => {
    const reason = matchSupplier(connector, breach)
    if (!reason) return []
    const users = read.flatMap((p) => { const mine = p.connections!.filter((c) => c.connector.toLowerCase() === connector); return mine.length ? [{ email: p.email, name: p.name, connections: mine.map((c) => c.name), envs: [...new Set(mine.map((c) => c.envName))], flows: p.flows }] : [] })
    return [{ breach, connector, reason, users }]
  })).sort((a, b) => b.breach.added.localeCompare(a.breach.added))
  return { shocks, custom: [...new Set(names.filter(isCustom).map(customName))].sort(), unread: people.filter((p) => !p.connections).map((p) => p.email), partial: read.filter((p) => p.partial).map((p) => p.email), connectors: names.length, listed: breaches.length }
}
export const since = (b: ListedBreach) => b.breachDate ?? b.added
export const shockLine = (s: Shock) => `${s.breach.title} is in the public list of breaches: breached ${s.breach.breachDate ?? 'on an unknown date'}, listed ${s.breach.added}.`
export const shockSteps = (s: Shock) => [
  `Change the password or key of this account at ${s.breach.title}. Then open the connection in Power Automate and sign in again.`,
  `Look at the runs of the flows below since ${since(s.breach)}. Look for runs you do not know.`,
  `Ask ${s.breach.title} if your account was part of the breach.`,
]

/** One page to save or print. Every name comes from the tenant or from outside, so all of it is escaped. */
export function shockHtml(r: ShockResult, demo: boolean, now = new Date().toISOString()): string {
  const ul = (x: string[]) => `<ul>${x.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Supplier shock</title><style>body{font:16px/1.55 Segoe UI,Arial,sans-serif;max-width:760px;margin:36px auto;padding:0 18px;color:#111;background:#fff}h1{font-size:26px}h2{font-size:18px;margin:26px 0 4px}small{color:#555}.n{border:2px solid #a33;padding:8px 12px}</style>
<h1>Supplier shock: breached companies your connections point to</h1>${demo ? '<p class="n"><b>DEMO DATA. This did not happen.</b></p>' : ''}
<p><small>Written ${esc(now.slice(0, 16).replace('T', ' '))} UTC. ${r.listed} breaches of the last 24 months compared with ${r.connectors} kind(s) of connection.</small></p>
${r.shocks.length ? r.shocks.map((s) => `<h2>${esc(s.breach.title)}</h2><p>${esc(shockLine(s))}${s.breach.data.length ? ` Exposed there: ${esc(s.breach.data.join(', '))}.` : ''}</p><p><b>Possible match, not proof:</b> ${esc(s.reason)}.</p>
${s.users.map((u) => `<p>${esc(u.name)} (${esc(u.email)}) has ${u.connections.length} connection(s) to it in ${esc(u.envs.join(', '))}, and owns ${u.flows.length} running flow(s) that may use it:</p>${ul(u.flows.slice(0, 15))}`).join('')}<p>What to do:</p><ol>${shockSteps(s).map((t) => `<li>${esc(t)}</li>`).join('')}</ol>`).join('') : '<p>No connection of the checked people points to a company in the list. This does not prove that no supplier was breached.</p>'}
<h2>What was not checked</h2>${ul([...r.unread.map((e) => `The connections of ${e} could not be read.`), ...r.partial.map((e) => `Some environments of ${e} could not be read.`), ...(r.custom.length ? [`Connectors your company built itself cannot be matched by name: ${r.custom.join(', ')}. Check their suppliers by hand.`] : []), 'Which flow uses which connection is not known to this tool. The flows listed are the running flows of the connection owner.', 'Breaches that are not in the public list, and suppliers you use without a connection.'])}
<p><small>Breach data: Have I Been Pwned (haveibeenpwned.com), licence CC BY 4.0.</small></p></html>`
}
