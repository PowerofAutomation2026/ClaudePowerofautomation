/**
 * Builds "Blast Map - Breach watch", a Power Automate cloud flow, as an importable (unmanaged) solution file.
 * The flow runs four times a day without this app being open and alerts on: staff in new breaches, the company's own site,
 * supplier sites, and brand mentions in news / social feeds.
 */
import { lookalikes, rdapUrl } from './brand'

export interface AlertSettings {
  alertTo: string[]        // mailboxes and Teams users that get the alert
  domains: string[]        // company mail / web domains
  suppliers: string[]      // supplier web domains
  brands: string[]         // brand names to look for in news and social feeds
  extraFeeds: string[]     // more RSS feeds, each filtered by every brand
  checkPeople: boolean     // needs a paid Have I Been Pwned key
  notifyEmployee: boolean  // also email the affected person
  askToLock?: boolean      // send an approval; only "Approve" blocks sign-in and ends sessions
  checkLookalikes?: boolean // once a day: were websites registered that look like the company domain?
  ownSites?: string[]      // lookalike names the company owns itself
  perMinute: number        // Have I Been Pwned requests per minute of the plan
  appUrl: string           // link back to this app
}

const ID = 'b1a57a90-4c1e-4d7a-9a35-0cc0b1a57a90'
const NAME = 'BlastMapBreachwatch'
const CONNECTORS = {
  hibp: { api: 'shared_haveibeenpwnedip', ref: 'occ_haveibeenpwned', label: 'Have I Been Pwned' },
  users: { api: 'shared_office365users', ref: 'occ_office365users', label: 'Office 365 Users' },
  mail: { api: 'shared_office365', ref: 'occ_office365', label: 'Office 365 Outlook' },
  teams: { api: 'shared_teams', ref: 'occ_teams', label: 'Microsoft Teams' },
  rss: { api: 'shared_rss', ref: 'occ_rss', label: 'RSS' },
  approvals: { api: 'shared_approvals', ref: 'occ_approvals', label: 'Approvals' },
  entra: { api: 'shared_azuread', ref: 'occ_entra', label: 'Microsoft Entra ID' },
} as const
type C = keyof typeof CONNECTORS

const WORDS = '(breach OR hacked OR leaked OR phishing OR scam OR "fake account")'
/** News and public Reddit search for one brand, as RSS. */
export const brandFeeds = (b: string) => [
  `https://news.google.com/rss/search?q=${encodeURIComponent(`"${b}" ${WORDS}`)}`,
  `https://www.reddit.com/search.rss?sort=new&q=${encodeURIComponent(`"${b}" ${WORDS}`)}`,
]

export const splitList = (s: string) => [...new Set(s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))]
export const cleanDomain = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^.*@/, '').replace(/^www\./, '').replace(/[/?#:].*$/, '')
const MAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/, DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

export function checkSettings(s: AlertSettings): string[] {
  const e: string[] = []
  if (!s.alertTo.length) e.push('Add at least one person to alert.')
  s.alertTo.filter((x) => !MAIL.test(x)).forEach((x) => e.push(`"${x}" is not an email address.`))
  ;[...s.domains, ...s.suppliers].filter((x) => !DOMAIN.test(x)).forEach((x) => e.push(`"${x}" is not a domain like contoso.com.`))
  if (!s.domains.length) e.push('Add your company domain.')
  s.brands.filter((b) => b.length < 3).forEach((b) => e.push(`Brand "${b}" is too short and would match everything.`))
  if (s.extraFeeds.length && !s.brands.length) e.push('Extra feeds need at least one brand name to look for.')
  s.extraFeeds.filter((x) => !/^https:\/\/\S+$/.test(x)).forEach((x) => e.push(`"${x}" is not an https feed address.`))
  if (s.appUrl && !/^https:\/\/\S+$/.test(s.appUrl)) e.push('The app link must start with https://')
  if (!(s.perMinute >= 1)) e.push('Requests per minute must be 1 or more.')
  return e
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type A = Record<string, any>
const ok = (...n: string[]): A => Object.fromEntries(n.map((x) => [x, ['Succeeded']]))
const call = (c: C, operationId: string, parameters: A, runAfter: A = {}, extra: A = {}): A => ({
  type: 'OpenApiConnection', runAfter, ...extra,
  inputs: { host: { connectionName: CONNECTORS[c].api, operationId, apiId: `/providers/Microsoft.PowerApps/apis/${CONNECTORS[c].api}` }, parameters, authentication: "@parameters('$authentication')" },
})
const compose = (inputs: unknown, runAfter: A = {}): A => ({ type: 'Compose', runAfter, inputs })
const filter = (from: string, where: string, runAfter: A = {}): A => ({ type: 'Query', runAfter, inputs: { from, where } })
const variable = (name: string, type: string, value: unknown, runAfter: A): A => ({ type: 'InitializeVariable', runAfter, inputs: { variables: [{ name, type, value }] } })
const append = (name: string, value: unknown, runAfter: A = {}): A => ({ type: 'AppendToArrayVariable', runAfter, inputs: { name, value } })
const when = (expression: A, actions: A, otherwise: A | null, runAfter: A = {}): A => ({ type: 'If', runAfter, expression, actions, ...(otherwise ? { else: { actions: otherwise } } : {}) })
const each = (foreach: string, actions: A, runAfter: A = {}): A => ({ type: 'Foreach', runAfter, foreach, actions, runtimeConfiguration: { concurrency: { repetitions: 1 } } })
const S = (k: string) => `outputs('Settings')?['${k}']`
/** Expression literals are safe: user text only ever lives in the Settings JSON, never inside an expression. */
const inWindow = (d: string) => `greaterOrEquals(ticks(${d}), ticks(outputs('Window_start'))), less(ticks(${d}), ticks(outputs('Window_end')))`
const COUNT = (x: string) => `length(${x})`

const sendMail = (to: string, subject: string, body: string, runAfter: A = {}, importance = 'High') =>
  call('mail', 'SendEmailV2', { 'emailMessage/To': to, 'emailMessage/Subject': subject, 'emailMessage/Body': body, 'emailMessage/Importance': importance }, runAfter)

export function flowDefinition(s: AlertSettings): A {
  const brandWatch = s.brands.flatMap((brand) => [...brandFeeds(brand), ...s.extraFeeds].map((url) => ({ brand, url })))
  // Text typed by the admin must stay text: a leading @ or an @{...} would otherwise be run as an expression.
  const lit = (x: string) => x.replace(/@\{/g, '@@{').replace(/^@(?!@)/, '@@')
  const fakes = s.checkLookalikes ? [...new Set(s.domains.flatMap((d) => lookalikes(d, [...s.domains, ...s.suppliers, ...(s.ownSites ?? [])], Math.max(10, Math.floor(60 / s.domains.length)))))].slice(0, 120).map((name) => ({ name, rdap: rdapUrl(name) })) : []
  const settings = {
    alertTo: s.askToLock ? s.alertTo.map((x) => x.toLowerCase()) : s.alertTo, companyDomains: s.domains, supplierDomains: s.suppliers, lookalikes: fakes, brandWatch: brandWatch.map((b) => ({ brand: lit(b.brand), url: lit(b.url) })),
    checkPeople: s.checkPeople, notifyEmployee: s.notifyEmployee, secondsBetweenChecks: Math.ceil(60 / s.perMinute) + 1, hoursToLookBack: 6, appUrl: lit(s.appUrl),
  }
  const mine = (key: string) => `@contains(${S(key)}, toLower(coalesce(item()?['Domain'], '')))`

  const people: A = {
    Self_test: call('hibp', 'AllBreachesAccount', { account: 'account-exists@hibp-integration-tests.com', truncateResponse: false }),
    Self_test_found_it: when({ equals: [`@empty(body('Self_test'))`, true] }, {
      Stop_untrusted: { type: 'Terminate', runAfter: ok('Alert_untrusted'), inputs: { runStatus: 'Failed', runError: { code: 'SelfTest', message: 'The breach service did not find its own test address.' } } },
      Alert_untrusted: sendMail(`@{join(${S('alertTo')}, ';')}`, 'Breach watch: results cannot be trusted', '<p>The breach service did not find its own test address. Staff were <b>not</b> checked. Look at the Have I Been Pwned connection and key.</p>'),
    }, null, ok('Self_test')),
    List_staff: call('users', 'SearchUserV2', { searchTerm: '', top: 999, isSearchTermRequired: false }, ok('Self_test_found_it')),
    Company_staff: filter(`@outputs('List_staff')?['body/value']`, `@contains(${S('companyDomains')}, last(split(toLower(coalesce(item()?['Mail'], '-')), '@')))`, ok('List_staff')),
    New_names: { type: 'Select', runAfter: ok('Company_staff'), inputs: { from: `@body('New_breaches')`, select: `@item()?['Name']` } },
    Staff_list_was_cut: when({ not: { equals: [`@empty(outputs('List_staff')?['body/@odata.nextLink'])`, true] } }, { Note_cut: append('Problems', { Problem: 'The directory returned more than one page: only the first 999 people were checked.' }) }, null, ok('New_names')),
    Each_person: each(`@body('Company_staff')`, {
      Check_person: call('hibp', 'AllBreachesAccount', { account: `@items('Each_person')?['Mail']`, truncateResponse: false }),
      Wait_for_rate_limit: { type: 'Wait', runAfter: { Check_person: ['Succeeded', 'Failed', 'TimedOut'] }, inputs: { interval: { count: `@${S('secondsBetweenChecks')}`, unit: 'Second' } } },
      Person_in_any_breach: when({ equals: [`@outputs('Check_person')?['statusCode']`, 200] }, {
        Hits_of_person: filter(`@body('Check_person')`, `@contains(body('New_names'), item()?['Name'])`),
        Person_in_new_breach: when({ greater: [`@${COUNT(`body('Hits_of_person')`)}`, 0] }, {
          Breach_titles: { type: 'Select', runAfter: {}, inputs: { from: `@body('Hits_of_person')`, select: `@item()?['Title']` } },
          Add_person: append('People', {
            Person: `@{items('Each_person')?['Mail']}`, Breach: `@{join(body('Breach_titles'), ', ')}`, Date: `@{first(body('Hits_of_person'))?['BreachDate']}`,
            Exposed: `@{join(coalesce(first(body('Hits_of_person'))?['DataClasses'], createArray('unknown')), ', ')}`,
            Id: `@{items('Each_person')?['Id']}`, Urgent: `@or(contains(string(body('Hits_of_person')), '"Passwords"'), contains(string(body('Hits_of_person')), '"IsStealerLog":true'))`,
            Cause: `@{if(contains(string(body('Hits_of_person')), '"IsStealerLog":true'), 'Password-stealing malware on a device. Clean the device first, then change the password.', if(contains(string(body('Hits_of_person')), '"Passwords"'), 'Password stolen from another website. Change it if it was also used at work.', 'No password leaked. Expect fake emails.'))}`,
          }, ok('Breach_titles')),
        }, null, ok('Hits_of_person')),
      }, {
        // 404 = in no breach. Everything else means "not checked" and is reported, never counted as clean.
        Not_checked: when({ not: { equals: [`@outputs('Check_person')?['statusCode']`, 404] } }, { Count_not_checked: append('Problems', { Problem: `@{items('Each_person')?['Mail']} could not be checked (code @{outputs('Check_person')?['statusCode']})` }) }, null),
      }, ok('Wait_for_rate_limit')),
    }, ok('Staff_list_was_cut')),
  }

  const done = (x: string): A => ({ [x]: ['Succeeded', 'Failed', 'TimedOut'] })
  const get = (uri: string, runAfter: A = {}): A => ({ type: 'Http', runAfter, inputs: { method: 'GET', uri } })
  const set = (name: string, value: string, runAfter: A = {}): A => ({ type: 'SetVariable', runAfter, inputs: { name, value } })
  // Yesterday (UTC) is a full day, so each new website is reported exactly once. Mondays list every registered name, also without a date.
  const fakeSite: A = each(`@${S('lookalikes')}`, {
    Ask_dns: get(`https://dns.google/resolve?name=@{items('Each_fake_site')?['name']}&type=NS`),
    Dns_answered: when({ equals: [`@actions('Ask_dns')?['status']`, 'Succeeded'] }, {
      Site_exists: when({ and: [{ equals: [`@body('Ask_dns')?['Status']`, 0] }, { not: { equals: [`@empty(body('Ask_dns')?['Answer'])`, true] } }] }, {
        Reset_date: set('SiteDate', 'unknown'),
        Ask_registry: get(`@{items('Each_fake_site')?['rdap']}`, ok('Reset_date')),
        Registry_answered: when({ equals: [`@actions('Ask_registry')?['status']`, 'Succeeded'] }, {
          // Registries answer as application/rdap+json, which a flow can hand over as encoded content.
          Answer_is_encoded: when({ contains: [`@string(body('Ask_registry'))`, '"$content"'] }, { Keep_decoded: set('SiteText', `@{base64ToString(body('Ask_registry')?['$content'])}`) }, { Keep_plain: set('SiteText', `@{string(body('Ask_registry'))}`) }),
          Registration: filter(`@coalesce(json(variables('SiteText'))?['events'], createArray())`, `@equals(item()?['eventAction'], 'registration')`, ok('Answer_is_encoded')),
          Has_date: when({ greater: [`@${COUNT(`body('Registration')`)}`, 0] }, { Keep_date: set('SiteDate', `@{formatDateTime(first(body('Registration'))?['eventDate'], 'yyyy-MM-dd')}`) }, null, ok('Registration')),
        }, null, done('Ask_registry')),
        New_or_monday: when({ or: [{ equals: [`@variables('SiteDate')`, `@formatDateTime(addDays(utcNow(), -1), 'yyyy-MM-dd')`] }, { equals: [`@dayOfWeek(utcNow())`, 1] }] }, {
          Add_site: append('FakeSites', { Site: `@{items('Each_fake_site')?['name']}`, Registered: `@{variables('SiteDate')}`, New: `@{if(equals(variables('SiteDate'), formatDateTime(addDays(utcNow(), -1), 'yyyy-MM-dd')), 'NEW', '')}` }),
        }, null, done('Registry_answered')),
      }, null),
    }, { Dns_failed: append('FeedProblems', { Problem: `Lookalike website @{items('Each_fake_site')?['name']}` }) }, done('Ask_dns')),
  })

  const watch: A = {
    All_breaches: call('hibp', 'AllBreaches', {}),
    New_breaches: filter(`@body('All_breaches')`, `@and(${inWindow(`item()?['AddedDate']`)})`, ok('All_breaches')),
    Own_sites: filter(`@body('New_breaches')`, mine('companyDomains'), ok('New_breaches')),
    Supplier_sites: filter(`@body('New_breaches')`, mine('supplierDomains'), ok('Own_sites')),
    Check_staff: when({ and: [{ equals: [`@${S('checkPeople')}`, true] }, { greater: [`@${COUNT(`body('New_breaches')`)}`, 0] }] }, people, null, ok('Supplier_sites')),
    Each_feed: each(`@${S('brandWatch')}`, {
      Read_feed: call('rss', 'ListFeedItems', { feedUrl: `@items('Each_feed')?['url']` }),
      // One chain, not a success and a failure branch: a skipped branch after a failed step would mark the whole run as failed.
      Feed_answered: when({ equals: [`@actions('Read_feed')?['status']`, 'Succeeded'] }, {
        Brand_items: filter(`@body('Read_feed')`, `@and(contains(toLower(concat(coalesce(item()?['title'], ''), ' ', coalesce(item()?['summary'], ''))), toLower(items('Each_feed')?['brand'])), ${inWindow(`coalesce(item()?['publishDate'], item()?['updatedOn'], '2000-01-01')`)})`),
        Each_item: each(`@body('Brand_items')`, {
          Add_mention: append('Mentions', { Brand: `@{items('Each_feed')?['brand']}`, Title: `@{items('Each_item')?['title']}`, Link: `@{items('Each_item')?['primaryLink']}`, Published: `@{items('Each_item')?['publishDate']}` }),
        }, ok('Brand_items')),
      }, { Feed_failed: append('FeedProblems', { Problem: `@{items('Each_feed')?['url']}` }) }, { Read_feed: ['Succeeded', 'Failed', 'TimedOut'] }),
    }, { Check_staff: ['Succeeded', 'Skipped'] }),
    ...(fakes.length ? { Fake_sites_once_a_day: when({ less: [`@int(formatDateTime(utcNow(), 'HH'))`, 6] }, { Each_fake_site: fakeSite }, null, ok('Each_feed')) } : {}),
  }

  const table = (from: string, columns: [string, string][], runAfter: A): A => ({ type: 'Table', runAfter, inputs: { from, format: 'HTML', columns: columns.map(([header, value]) => ({ header, value })) } })
  const v = (n: string) => `variables('${n}')`
  const section = (title: string, count: string, action: string) => `@{if(greater(${count}, 0), concat('<h3>${title}</h3>', body('${action}')), '')}`
  const report: A = {
    People_table: table(`@${v('People')}`, [['Person', `@item()?['Person']`], ['New breach', `@item()?['Breach']`], ['Breach date', `@item()?['Date']`], ['What leaked', `@item()?['Exposed']`], ['Likely cause and first step', `@item()?['Cause']`]], {}),
    Own_table: table(`@body('Own_sites')`, [['Site', `@item()?['Domain']`], ['Breach', `@item()?['Title']`], ['Date', `@item()?['BreachDate']`], ['Accounts', `@item()?['PwnCount']`]], ok('People_table')),
    Supplier_table: table(`@body('Supplier_sites')`, [['Supplier', `@item()?['Domain']`], ['Breach', `@item()?['Title']`], ['Date', `@item()?['BreachDate']`], ['Accounts', `@item()?['PwnCount']`]], ok('Own_table')),
    Mention_table: table(`@${v('Mentions')}`, [['Brand', `@item()?['Brand']`], ['Title', `@item()?['Title']`], ['Link', `@item()?['Link']`], ['Published', `@item()?['Published']`]], ok('Supplier_table')),
    Fake_table: table(`@${v('FakeSites')}`, [['Website', `@item()?['Site']`], ['Registered', `@item()?['Registered']`], ['New', `@item()?['New']`]], ok('Mention_table')),
    Problem_table: table(`@union(${v('Problems')}, ${v('FeedProblems')})`, [['Not checked', `@item()?['Problem']`]], ok('Fake_table')),
    Email_alert: sendMail(`@{join(${S('alertTo')}, ';')}`,
      `Breach watch: @{${COUNT(v('People'))}} people, @{${COUNT(`body('Own_sites')`)}} own site, @{${COUNT(`body('Supplier_sites')`)}} supplier, @{${COUNT(v('Mentions'))}} brand mentions, @{${COUNT(v('FakeSites'))}} lookalike websites`,
      [`<p>New findings between @{outputs('Window_start')} and @{outputs('Window_end')} (UTC).</p>`,
        section('Your own site is in a new breach', COUNT(`body('Own_sites')`), 'Own_table'),
        section('People in your company', COUNT(v('People')), 'People_table'),
        `@{if(and(greater(${COUNT(v('People'))}, 0), not(empty(${S('appUrl')}))), concat('<p><a href="', ${S('appUrl')}, if(contains(${S('appUrl')}, '?'), '&', '?'), 'blast=', encodeUriComponent(first(${v('People')})?['Person']), '">Open Blast Map for the first person</a></p>'), '')}`,
        section('Suppliers', COUNT(`body('Supplier_sites')`), 'Supplier_table'),
        section('Brand mentions to check (may be false alarms)', COUNT(v('Mentions')), 'Mention_table'),
        section('Websites that look like yours (registered does not mean fake, and do not open them on a work computer)', COUNT(v('FakeSites')), 'Fake_table'),
        section('Could not be checked', `add(${COUNT(v('Problems'))}, ${COUNT(v('FeedProblems'))})`, 'Problem_table'),
        `<p>Next: open Blast Map, see what runs on each login, then contain it. No finding does not prove there was no breach.</p>`].join(''), ok('Problem_table')),
    Each_teams_user: each(`@${S('alertTo')}`, {
      Teams_alert: call('teams', 'PostMessageToConversation', { poster: 'Flow bot', location: 'Chat with Flow bot', 'body/recipient': `@items('Each_teams_user')`, 'body/messageBody': `<p><b>Breach watch</b>: @{${COUNT(v('People'))}} people, @{${COUNT(`body('Own_sites')`)}} own site, @{${COUNT(`body('Supplier_sites')`)}} supplier, @{${COUNT(v('Mentions'))}} brand mentions, @{${COUNT(v('FakeSites'))}} lookalike websites. Details are in your email.</p>` }),
    }, { Email_alert: ['Succeeded', 'Failed', 'TimedOut'] }),
    Tell_employees: when({ equals: [`@${S('notifyEmployee')}`, true] }, {
      Each_employee: each(`@${v('People')}`, {
        Email_employee: sendMail(`@items('Each_employee')?['Person']`, 'Your work email was found in a data breach',
          `<p>Your work address appears in this breach: <b>@{replace(replace(items('Each_employee')?['Breach'], '&', '&amp;'), '<', '&lt;')}</b>.</p><p>If you used the same password anywhere else, change it. Go to your account page the way you normally do. This message has no links on purpose.</p><p>Questions? Contact your IT team directly.</p>`, {}, 'Normal'),
      }),
    }, null, ok('Email_alert')),
    ...(s.askToLock ? {
      // People who get the alerts are left out, so nobody can lock out the whole security team with one click.
      People_to_ask: filter(`@${v('People')}`, `@and(equals(item()?['Urgent'], true), not(contains(${S('alertTo')}, toLower(item()?['Person']))))`, ok('Email_alert')),
      Each_lock: { ...each(`@body('People_to_ask')`, {
        Ask_to_lock: { ...call('approvals', 'StartAndWaitForAnApproval', {
          approvalType: 'Basic', 'WebhookApprovalCreationInput/title': `Lock the login of @{items('Each_lock')?['Person']}?`, 'WebhookApprovalCreationInput/assignedTo': `@{join(${S('alertTo')}, ';')}`,
          'WebhookApprovalCreationInput/details': `New breach: @{items('Each_lock')?['Breach']}. @{items('Each_lock')?['Cause']}\n\nApprove = block sign-in and end all sessions now. Flows that run on this login may stop. Reject or no answer within 1 day = nothing is changed.`,
          'WebhookApprovalCreationInput/enableNotifications': true, 'WebhookApprovalCreationInput/enableReassignment': false,
        }), type: 'OpenApiConnectionWebhook', limit: { timeout: 'P1D' } },
        // One chain that also runs after a timeout: no answer must end as "nothing changed", not as a failed run.
        Approved: when({ equals: [`@outputs('Ask_to_lock')?['body/outcome']`, 'Approve'] }, {
          Block_sign_in: call('entra', 'UpdateUser', { id: `@items('Each_lock')?['Id']`, 'body/accountEnabled': false }),
          End_sessions: call('entra', 'RefreshTokens', { id: `@items('Each_lock')?['Id']` }, { Block_sign_in: ['Succeeded', 'Failed', 'TimedOut'] }),
          Lock_result: sendMail(`@{join(${S('alertTo')}, ';')}`, `Lock result for @{items('Each_lock')?['Person']}`,
            `<p>Block sign-in: <b>@{actions('Block_sign_in')?['status']}</b>. End sessions: <b>@{actions('End_sessions')?['status']}</b>.</p><p>If one is not "Succeeded", do it by hand in the Microsoft Entra admin center now. Open access can last about 1 more hour.</p><p>Next: open Blast Map, find the cause and close it. To undo the block, turn the account on again in Microsoft Entra.</p>`, { End_sessions: ['Succeeded', 'Failed', 'TimedOut'] }),
        }, null, { Ask_to_lock: ['Succeeded', 'Failed', 'TimedOut'] }),
      }, ok('People_to_ask')), runtimeConfiguration: { concurrency: { repetitions: 20 } } },
    } : {}),
  }

  const any = [v('People'), `body('Own_sites')`, `body('Supplier_sites')`, v('Mentions'), v('FakeSites'), v('Problems')].map((x) => ({ greater: [`@${COUNT(x)}`, 0] }))
  // A feed that is always blocked would send four mails a day, so feed problems alone are reported once a week.
  const weekly = { and: [{ greater: [`@${COUNT(v('FeedProblems'))}`, 0] }, { equals: [`@dayOfWeek(utcNow())`, 1] }, { less: [`@int(formatDateTime(utcNow(), 'HH'))`, 6] }] }
  const actions: A = {
    Settings: compose(settings),
    Window_end: compose(`@formatDateTime(utcNow(), 'yyyy-MM-ddTHH:00:00Z')`, ok('Settings')),
    Window_start: compose(`@addHours(outputs('Window_end'), mul(-1, ${S('hoursToLookBack')}))`, ok('Window_end')),
    Init_people: variable('People', 'array', [], ok('Window_start')),
    Init_mentions: variable('Mentions', 'array', [], ok('Init_people')),
    Init_problems: variable('Problems', 'array', [], ok('Init_mentions')),
    Init_feed_problems: variable('FeedProblems', 'array', [], ok('Init_problems')),
    Init_fake_sites: variable('FakeSites', 'array', [], ok('Init_feed_problems')),
    Init_site_date: variable('SiteDate', 'string', 'unknown', ok('Init_fake_sites')),
    Init_site_text: variable('SiteText', 'string', '', ok('Init_site_date')),
    Watch: { type: 'Scope', runAfter: ok('Init_site_text'), actions: watch },
    Anything_to_report: when({ or: [...any, weekly] }, report, null, ok('Watch')),
    Alert_failed: sendMail(`@{join(${S('alertTo')}, ';')}`, 'Breach watch did NOT finish', `<p>The breach watch stopped with an error, so this period was <b>not</b> fully checked. Open the flow run in Power Automate to see the failed step. After the fix, set hoursToLookBack in the Settings step to cover the gap, run the flow once, then set it back to 6.</p>`, { Watch: ['Failed', 'TimedOut'] }),
    Mark_failed: { type: 'Terminate', runAfter: { Alert_failed: ['Succeeded', 'Failed', 'TimedOut'] }, inputs: { runStatus: 'Failed', runError: { code: 'Watch', message: 'The breach watch did not finish.' } } },
  }

  return {
    $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#', contentVersion: '1.0.0.0',
    parameters: { $connections: { defaultValue: {}, type: 'Object' }, $authentication: { defaultValue: {}, type: 'SecureObject' } },
    triggers: { Four_times_a_day: { type: 'Recurrence', recurrence: { frequency: 'Day', interval: 1, timeZone: 'UTC', schedule: { hours: ['0', '6', '12', '18'], minutes: [10] } } } },
    actions,
  }
}

const connectorsOf = (def: A): C[] => (Object.keys(CONNECTORS) as C[]).filter((c) => JSON.stringify(def).includes(`"${CONNECTORS[c].api}"`))

/** The files of the solution, in the layout Power Platform exports. */
export function solutionFiles(s: AlertSettings): Record<string, string> {
  const definition = flowDefinition(s), used = connectorsOf(definition), file = `${NAME}-${ID.toUpperCase()}.json`
  const connectionReferences = Object.fromEntries(used.map((c) => [CONNECTORS[c].api, { runtimeSource: 'embedded', connection: { connectionReferenceLogicalName: CONNECTORS[c].ref }, api: { name: CONNECTORS[c].api } }]))
  const names = (tag: string, text: string) => `<${tag}s><${tag} description="${text}" languagecode="1033" /></${tag}s>`
  const address = (n: number) => `<Address><AddressNumber>${n}</AddressNumber><AddressTypeCode>1</AddressTypeCode><ShippingMethodCode>1</ShippingMethodCode></Address>`
  return {
    '[Content_Types].xml': '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/octet-stream" /><Default Extension="json" ContentType="application/octet-stream" /></Types>',
    'solution.xml': `<?xml version="1.0" encoding="utf-8"?><ImportExportXml version="9.2.24014.198" SolutionPackageVersion="9.2" languagecode="1033" generatedBy="CrmLive" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><SolutionManifest><UniqueName>BlastMapBreachWatch</UniqueName><LocalizedNames><LocalizedName description="Blast Map - Breach watch" languagecode="1033" /></LocalizedNames><Descriptions /><Version>1.0.0.0</Version><Managed>0</Managed><Publisher><UniqueName>ownershipcommandcenter</UniqueName>${names('LocalizedName', 'Ownership Command Center')}<Descriptions /><EMailAddress xsi:nil="true"></EMailAddress><SupportingWebsiteUrl xsi:nil="true"></SupportingWebsiteUrl><CustomizationPrefix>occ</CustomizationPrefix><CustomizationOptionValuePrefix>28471</CustomizationOptionValuePrefix><Addresses>${address(1)}${address(2)}</Addresses></Publisher><RootComponents><RootComponent type="29" id="{${ID}}" behavior="0" /></RootComponents><MissingDependencies /></SolutionManifest></ImportExportXml>`,
    'customizations.xml': `<?xml version="1.0" encoding="utf-8"?><ImportExportXml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Entities></Entities><Roles></Roles><Workflows><Workflow WorkflowId="{${ID}}" Name="Blast Map - Breach watch"><JsonFileName>/Workflows/${file}</JsonFileName><Type>1</Type><Subprocess>0</Subprocess><Category>5</Category><Mode>0</Mode><Scope>4</Scope><OnDemand>0</OnDemand><TriggerOnCreate>0</TriggerOnCreate><TriggerOnDelete>0</TriggerOnDelete><AsyncAutodelete>0</AsyncAutodelete><SyncWorkflowLogOnFailure>0</SyncWorkflowLogOnFailure><StateCode>0</StateCode><StatusCode>1</StatusCode><RunAs>1</RunAs><IsTransacted>1</IsTransacted><IntroducedVersion>1.0.0.0</IntroducedVersion><IsCustomizable>1</IsCustomizable><BusinessProcessType>0</BusinessProcessType><IsCustomProcessingStepAllowedForOtherPublishers>1</IsCustomProcessingStepAllowedForOtherPublishers><PrimaryEntity>none</PrimaryEntity>${names('LocalizedName', 'Blast Map - Breach watch')}</Workflow></Workflows><FieldSecurityProfiles></FieldSecurityProfiles><Templates /><EntityMaps /><EntityRelationships /><OrganizationSettings /><optionsets /><CustomControls /><EntityDataProviders /><connectionreferences>${used.map((c) => `<connectionreference connectionreferencelogicalname="${CONNECTORS[c].ref}"><connectionreferencedisplayname>${CONNECTORS[c].label}</connectionreferencedisplayname><connectorid>/providers/Microsoft.PowerApps/apis/${CONNECTORS[c].api}</connectorid><iscustomizable>1</iscustomizable><promptingbehavior>0</promptingbehavior><statecode>0</statecode><statuscode>1</statuscode></connectionreference>`).join('')}</connectionreferences><Languages><Language>1033</Language></Languages></ImportExportXml>`,
    [`Workflows/${file}`]: JSON.stringify({ properties: { connectionReferences, definition }, schemaVersion: '1.0.0.0' }, null, 2),
  }
}

/** Minimal ZIP writer (stored, no compression). */
export function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = []
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const rec = (len: number, f: (d: DataView) => void) => { const b = new Uint8Array(len); f(new DataView(b.buffer)); return b }
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), d = enc.encode(text), sum = crc(d), at = offset
    const common = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, sum, true); v.setUint32(o + 14, d.length, true); v.setUint32(o + 18, d.length, true); v.setUint16(o + 22, n.length, true) }
    const head = rec(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4) })
    parts.push(head, n, d); offset += 30 + n.length + d.length
    dir.push(rec(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, at, true) }), n)
  }
  const size = dir.reduce((a, b) => a + b.length, 0), count = Object.keys(files).length
  const all = [...parts, ...dir, rec(22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, count, true); v.setUint16(10, count, true); v.setUint32(12, size, true); v.setUint32(16, offset, true) })]
  const out = new Uint8Array(offset + size + 22)
  let p = 0
  for (const b of all) { out.set(b, p); p += b.length }
  return out
}
