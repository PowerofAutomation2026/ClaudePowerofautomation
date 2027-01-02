/**
 * Builds "Blast Map - Breach watch", a Power Automate cloud flow, as an importable (unmanaged) solution file.
 * The flow runs four times a day without this app being open and alerts on: staff in new breaches, the company's own site,
 * supplier sites, and brand mentions in news / social feeds.
 */
import { brandWord, lookalikes, rdapUrl, SOCIAL, socialQuery } from './brand'

export interface AlertSettings {
  alertTo: string[]        // mailboxes and Teams users that get the alert
  domains: string[]        // company mail / web domains
  suppliers: string[]      // supplier web domains
  brands: string[]         // brand names to look for in news and social feeds
  extraFeeds: string[]     // more RSS feeds, each filtered by every brand
  checkPeople: boolean     // needs a paid Have I Been Pwned key, so it is ignored when keyless is on
  keyless?: boolean        // no key anywhere: the breach list is read from the public address, and staff are not checked one by one
  gangTracker?: boolean    // also read ransomware.live. Its terms allow company use only with its written approval, so it is off unless asked for
  notifyEmployee: boolean  // also email the affected person
  askToLock?: boolean      // send an approval; only "Approve" blocks sign-in and ends sessions
  checkLookalikes?: boolean // once a day: were websites registered that look like the company domain?
  checkDarkWeb?: boolean   // ransomware leak-site tracker and malware-log statistics
  domainApi?: string       // name of the "Pwned Domain Search" custom connector in this environment
  searchApi?: string       // name of the "Brand Web Search" custom connector in this environment
  resultsSite?: string     // SharePoint site that keeps the results, for a Teams tab and the classic agent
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
  sharepoint: { api: 'shared_sharepointonline', ref: 'occ_sharepoint', label: 'SharePoint' },
  approvals: { api: 'shared_approvals', ref: 'occ_approvals', label: 'Approvals' },
  entra: { api: 'shared_azuread', ref: 'occ_entra', label: 'Microsoft Entra ID' },
  // Custom connectors get another name in every environment: solutionFiles puts the real one in.
  domain: { api: 'shared_blastmapdomain', ref: 'occ_domain', label: 'Pwned Domain Search' },
  search: { api: 'shared_blastmapsearch', ref: 'occ_search', label: 'Brand Web Search' },
} as const
type C = keyof typeof CONNECTORS

const WORDS = '(breach OR hacked OR leaked OR phishing OR scam OR "fake account")'
/** News and public Reddit search for one brand, as RSS. */
export const brandFeeds = (b: string) => [
  `https://news.google.com/rss/search?q=${encodeURIComponent(`"${b}" ${WORDS}`)}`,
]
/** The public list of all breaches at Have I Been Pwned. It needs no key, but it wants to know the name of the caller. */
export const BREACH_LIST = 'https://haveibeenpwned.com/api/v3/breaches'
export const NO_STAFF_CHECK = 'Staff email addresses were NOT checked one by one (not part of the free setup). Check important people by hand in Blast Map'

export const splitList = (s: string) => [...new Set(s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))]
export const cleanDomain = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^.*@/, '').replace(/^www\./, '').replace(/[/?#:].*$/, '')
const SITE = /^https:\/\/[a-z0-9-]+\.sharepoint\.(com|us|cn|de)(\/(sites|teams)\/[^/\s?#'"]+)?\/?$/i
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
  ;[s.domainApi, s.searchApi].filter((x) => x && !/^shared_[a-z0-9_-]+$/.test(x)).forEach((x) => e.push(`"${x}" is not a connector name.`))
  if (s.resultsSite && !SITE.test(s.resultsSite)) e.push('The results site must look like https://company.sharepoint.com/sites/Security')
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

export const LIST_NAME = 'Blast Map Results'
const LIST = `_api/web/lists/getbytitle('${LIST_NAME}')`
const column = (xml: string) => JSON.stringify({ parameters: { SchemaXml: xml, Options: 24 } })
const sharepoint = (site: string, method: 'GET' | 'POST', uri: string, body?: string, runAfter: A = {}): A => call('sharepoint', 'HttpRequest', {
  dataset: site.replace(/\/$/, ''), 'parameters/method': method, 'parameters/uri': uri, 'parameters/headers': { accept: 'application/json;odata=nometadata', ...(body ? { 'content-type': 'application/json;odata=nometadata' } : {}) }, ...(body ? { 'parameters/body': body } : {}),
}, runAfter)

const sendMail = (to: string, subject: string, body: string, runAfter: A = {}, importance = 'High') =>
  call('mail', 'SendEmailV2', { 'emailMessage/To': to, 'emailMessage/Subject': subject, 'emailMessage/Body': body, 'emailMessage/Importance': importance }, runAfter)

// ---------- Azure, AWS and AI: news and known holes, a fresh list in every run ----------
/** One pattern per word. " entra" keeps its space: without it "central" would match. */
export const TOPICS = [
  { kind: 'azure', name: 'Azure and Microsoft', news: '("Azure" OR "Microsoft 365" OR "Entra ID") (breach OR leaked OR hacked OR vulnerability)', nvd: ['Azure'], words: ['azure', ' entra ', 'microsoft 365', 'exchange server', 'sharepoint', 'power platform', 'copilot studio'] },
  { kind: 'aws', name: 'AWS', news: '("AWS" OR "Amazon S3" OR "Amazon Web Services") (breach OR leaked OR hacked OR vulnerability)', nvd: ['AWS', 'Amazon'], words: ['amazon', ' aws '] },
  { kind: 'ai', name: 'AI', news: '("ChatGPT" OR "OpenAI" OR "Copilot" OR "AI agent" OR "LLM") (breach OR leaked OR hacked OR vulnerability OR "prompt injection")', nvd: ['LLM', 'Copilot', 'OpenAI'], words: ['langflow', 'litellm', 'ollama', 'langchain', 'openai', 'copilot', ' llm', 'n8n', 'comfyui', 'ai platform', 'ai agent', 'artificial intelligence', 'machine learning', 'model context protocol'] },
]
const NEWS_WORDS = ['breach', 'leak', 'hack', 'vulnerab', 'stolen', 'steal', 'exploit', 'attack', 'expos', 'injection', 'malware', 'flaw', 'ransom', 'phish']
/** GitHub copy that CISA keeps itself. */
const KEV = 'https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json'
function cloudNews(): A {
  const any = { Succeeded: 1, Failed: 1, TimedOut: 1, Skipped: 1 }, after = (x: string): A => ({ [x]: Object.keys(any) })
  const list = (x: string) => `coalesce(${x}, createArray())`, NL = `decodeUriComponent('%0A')`, missed = (Problem: string): A => append('CloudProblems', { Problem })
  /** Short, on one line, and without the sign that separates the columns. */
  const t = (x: string, n: number) => { const c = `replace(replace(replace(string(coalesce(${x}, '')), '|', '/'), decodeUriComponent('%0D'), ' '), ${NL}, ' ')`; return `take(${c}, min(length(${c}), ${n}))` }
  const good = (n: string, field?: string): A => ({ and: [{ equals: [`@actions('${n}')?['status']`, 'Succeeded'] }, ...(field ? [{ contains: [`@string(body('${n}'))`, `"${field}"`] }] : [])] })
  const a: A = {
    Ask_known_attacked: { type: 'Http', runAfter: {}, inputs: { method: 'GET', uri: KEV } },
    Known_attacked_read: when(good('Ask_known_attacked', 'cveID'), {
      // GitHub answers as plain text. Half a year, newest first.
      Attacked_recent: filter(`@${list(`json(string(body('Ask_known_attacked')))?['vulnerabilities']`)}`, `@greaterOrEquals(ticks(coalesce(item()?['dateAdded'], '2000-01-01')), ticks(addDays(utcNow(), -180)))`),
    }, { Known_attacked_missed: missed('CISA list of holes used by attackers') }, after('Ask_known_attacked')),
  }
  let last = 'Known_attacked_read'
  for (const k of TOPICS) {
    const id = k.kind, kevText = `toLower(concat(' ', item()?['vendorProject'], ' ', item()?['product'], ' ', item()?['vulnerabilityName'], ' ', item()?['shortDescription'], ' '))`
    a[`News_${id}`] = call('rss', 'ListFeedItems', { feedUrl: `https://news.google.com/rss/search?q=${encodeURIComponent(`${k.news} when:7d`)}&hl=en-US&gl=US&ceid=US:en` }, after(last))
    a[`News_${id}_read`] = when(good(`News_${id}`), {
      // The search also returns general news, so the headline itself must be about security.
      [`News_${id}_about`]: filter(`@${list(`body('News_${id}')`)}`, `@or(${NEWS_WORDS.map((w) => `contains(toLower(coalesce(item()?['title'], '')), '${w}')`).join(', ')})`),
      [`News_${id}_lines`]: { type: 'Select', runAfter: ok(`News_${id}_about`), inputs: { from: `@take(body('News_${id}_about'), 10)`, select: `- news | @{formatDateTime(coalesce(item()?['publishDate'], utcNow()), 'yyyy-MM-dd')} | @{${t(`item()?['title']`, 200)}} |  |  | @{${t(`item()?['primaryLink']`, 1500)}}` } },
    }, { [`News_${id}_missed`]: missed(`${k.name} news`) }, after(`News_${id}`))
    last = `News_${id}_read`
    k.nvd.forEach((w, i) => {
      const n = `Holes_${id}_${i + 1}`, metric = (m: string) => `first(${list(`item()?['cve']?['metrics']?['${m}']`)})?['cvssData']?['baseScore']`
      a[n] = { type: 'Http', runAfter: after(last), inputs: { method: 'GET', uri: `https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=${encodeURIComponent(w)}&keywordExactMatch&noRejected&resultsPerPage=200&pubStartDate=@{formatDateTime(addDays(utcNow(), -30), 'yyyy-MM-dd')}T00:00:00.000&pubEndDate=@{formatDateTime(utcNow(), 'yyyy-MM-dd')}T23:59:59.000` } }
      // Without a key the database allows 5 questions in 30 seconds.
      a[`${n}_wait`] = { type: 'Wait', runAfter: after(n), inputs: { interval: { count: 7, unit: 'Second' } } }
      a[`${n}_read`] = when(good(n, 'vulnerabilities'), {
        // "LLM" and "OpenAI" also find Linux kernel notes and OpenAirInterface.
        [`${n}_about`]: filter(`@${list(`body('${n}')?['vulnerabilities']`)}`, `@not(or(contains(toLower(string(item()?['cve']?['descriptions'])), 'in the linux kernel'), contains(toLower(string(item()?['cve']?['descriptions'])), 'openairinterface')))`),
        [`${n}_list`]: { type: 'Select', runAfter: ok(`${n}_about`), inputs: { from: `@body('${n}_about')`, select: { Score: `@coalesce(${metric('cvssMetricV31')}, ${metric('cvssMetricV40')}, 0)`, Line: `- vuln | @{coalesce(${metric('cvssMetricV31')}, ${metric('cvssMetricV40')}, 0)} | @{item()?['cve']?['id']} | @{${t(`first(${list(`item()?['cve']?['descriptions']`)})?['value']`, 400)}} |  | ` } } },
      }, { [`${n}_missed`]: missed(`${k.name} holes (${w}) in the NVD database`) }, after(`${n}_wait`))
      last = `${n}_read`
    })
    a[`Attacked_${id}`] = filter(`@${list(`body('Attacked_recent')`)}`, `@or(${k.words.map((w) => `contains(${kevText}, '${w}')`).join(', ')})`, after(last))
    a[`Attacked_${id}_lines`] = { type: 'Select', runAfter: ok(`Attacked_${id}`), inputs: { from: `@take(reverse(sort(body('Attacked_${id}'), 'dateAdded')), 12)`, select: `- kev | @{item()?['dateAdded']} | @{item()?['cveID']} @{${t(`item()?['product']`, 80)}}: @{${t(`item()?['vulnerabilityName']`, 160)}} | @{${t(`item()?['shortDescription']`, 500)}} | @{${t(`item()?['requiredAction']`, 500)}} | ` } }
    const holes = k.nvd.map((_, i) => list(`body('Holes_${id}_${i + 1}_list')`))
    a[`Top_${id}`] = { type: 'Select', runAfter: after(`Attacked_${id}_lines`), inputs: { from: `@take(reverse(sort(${holes.length > 1 ? `union(${holes.join(', ')})` : holes[0]}, 'Score')), 15)`, select: `@item()?['Line']` } }
    last = `Top_${id}`
  }
  a.Services_read = when(good('All_breaches'), {
    Services_recent: filter(`@body('All_breaches')`, `@greaterOrEquals(ticks(coalesce(item()?['AddedDate'], '2000-01-01')), ticks(addDays(utcNow(), -90)))`),
    Services_lines: { type: 'Select', runAfter: ok('Services_recent'), inputs: { from: `@take(reverse(sort(body('Services_recent'), 'PwnCount')), 12)`, select: `- service | @{formatDateTime(item()?['AddedDate'], 'yyyy-MM-dd')} | @{${t(`item()?['Title']`, 100)}} | @{item()?['PwnCount']} accounts: @{${t(`join(${list(`item()?['DataClasses']`)}, ', ')`, 300)}} |  | ` } },
  }, null, after(last))
  return a
}

export function flowDefinition(s: AlertSettings): A {
  const brandWatch = s.brands.flatMap((brand) => [...brandFeeds(brand), ...s.extraFeeds].map((url) => ({ brand, url })))
  // Text typed by the admin must stay text: a leading @ or an @{...} would otherwise be run as an expression.
  const lit = (x: string) => x.replace(/@\{/g, '@@{').replace(/^@(?!@)/, '@@')
  const fakes = s.checkLookalikes ? [...new Set(s.domains.flatMap((d) => lookalikes(d, [...s.domains, ...s.suppliers, ...(s.ownSites ?? [])], Math.max(10, Math.floor(60 / s.domains.length)))))].slice(0, 120).map((name) => ({ name, rdap: rdapUrl(name), word: s.domains.map((d) => d.split('.')[0]!).find((w) => name.includes(w)) ?? s.domains[0]!.split('.')[0]! })) : []
  const keyless = !!s.keyless, checkPeople = s.checkPeople && !keyless, askToLock = !!s.askToLock && !keyless, gangs = !!s.checkDarkWeb && !!s.gangTracker
  const gangWatch = gangs ? [...[...s.domains, ...s.brands].map((x) => ({ text: lit(x.toLowerCase()), about: 'YOUR COMPANY' })), ...s.suppliers.map((x) => ({ text: x, about: 'supplier' }))] : []
  const accountWatch = s.searchApi ? s.brands.filter((b) => brandWord(b).length >= 3).flatMap((b) => SOCIAL.map((n) => ({ network: n.name, word: brandWord(b), q: lit(socialQuery(b, n.host)) }))) : []
  const settings = {
    alertTo: askToLock ? s.alertTo.map((x) => x.toLowerCase()) : s.alertTo, companyDomains: s.domains, supplierDomains: s.suppliers, lookalikes: fakes, gangWatch, accountWatch, brandWatch: brandWatch.map((b) => ({ brand: lit(b.brand), url: lit(b.url) })),
    checkPeople, notifyEmployee: checkPeople && s.notifyEmployee, secondsBetweenChecks: Math.ceil(60 / s.perMinute) + 1, hoursToLookBack: 6, appUrl: lit(s.appUrl),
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

  // One question for the whole domain: faster, and it also finds old staff and shared mailboxes.
  const classes = `string(items('Each_new_breach')?['DataClasses'])`, stealer = `equals(items('Each_new_breach')?['IsStealerLog'], true)`
  const wholeDomain: A = {
    My_domains: call('domain', 'ListMyDomains', {}),
    Each_domain: each(`@${S('companyDomains')}`, {
      Domain_is_verified: when({ contains: [`@toLower(string(body('My_domains')))`, `@concat('"', items('Each_domain'), '"')`] }, {
        Ask_domain: call('domain', 'ListDomainBreaches', { domain: `@items('Each_domain')` }),
        Domain_answered: when({ equals: [`@outputs('Ask_domain')?['statusCode']`, 200] }, {
          // The answer is {"ann":["Shop"],"bob":["Shop","Forum"]}: cut it into one piece per address.
          Pieces: compose(`@split(string(body('Ask_domain')), '],"')`),
          Each_new_breach: each(`@body('New_breaches')`, {
            Hit_pieces: filter(`@outputs('Pieces')`, `@contains(item(), concat('"', items('Each_new_breach')?['Name'], '"'))`),
            Each_hit: each(`@body('Hit_pieces')`, {
              Add_address: append('People', {
                Person: `@{toLower(concat(first(split(replace(items('Each_hit'), '{"', ''), '":[')), '@', items('Each_domain')))}`, Breach: `@{items('Each_new_breach')?['Title']}`, Date: `@{items('Each_new_breach')?['BreachDate']}`,
                Exposed: `@{join(coalesce(items('Each_new_breach')?['DataClasses'], createArray('unknown')), ', ')}`,
                Id: `@{toLower(concat(first(split(replace(items('Each_hit'), '{"', ''), '":[')), '@', items('Each_domain')))}`,
                Urgent: `@or(contains(${classes}, '"Passwords"'), ${stealer})`,
                Cause: `@{if(${stealer}, 'Password-stealing malware on a device. Clean the device first, then change the password.', if(contains(${classes}, '"Passwords"'), 'Password stolen from another website. Change it if it was also used at work.', 'No password leaked. Expect fake emails.'))}`,
              }),
            }, ok('Hit_pieces')),
          }, ok('Pieces')),
        }, {
          Domain_not_read: when({ not: { equals: [`@outputs('Ask_domain')?['statusCode']`, 404] } }, { Count_domain: append('Problems', { Problem: `Domain @{items('Each_domain')} could not be checked (code @{outputs('Ask_domain')?['statusCode']})` }) }, null),
        }, { Ask_domain: ['Succeeded', 'Failed', 'TimedOut'] }),
      }, { Not_verified: append('Problems', { Problem: `Domain @{items('Each_domain')} is not verified at Have I Been Pwned, so its people were NOT checked` }) }),
    }, ok('My_domains')),
  }

  const done = (x: string): A => ({ [x]: ['Succeeded', 'Failed', 'TimedOut'] })
  const get = (uri: string, runAfter: A = {}): A => ({ type: 'Http', runAfter, inputs: { method: 'GET', uri } })
  const set = (name: string, value: string, runAfter: A = {}): A => ({ type: 'SetVariable', runAfter, inputs: { name, value } })
  // Yesterday (UTC) is a full day, so each new website is reported exactly once. Mondays list every registered name, also without a date.
  const text = (source: string, label: string): A => when({ contains: [`@string(body('${source}'))`, '"$content"'] }, { [`${label}_decoded`]: set('SiteText', `@{base64ToString(body('${source}')?['$content'])}`) }, { [`${label}_plain`]: set('SiteText', `@{string(body('${source}'))}`) })
  const has = (x: string) => `contains(toLower(variables('SiteText')), ${x})`, wordIn = has(`items('Each_fake_site')?['word']`)
  const fakeSite: A = each(`@${S('lookalikes')}`, {
    Ask_dns: get(`https://dns.google/resolve?name=@{items('Each_fake_site')?['name']}&type=NS`),
    Dns_answered: when({ equals: [`@actions('Ask_dns')?['status']`, 'Succeeded'] }, {
      Site_exists: when({ and: [{ equals: [`@body('Ask_dns')?['Status']`, 0] }, { not: { equals: [`@empty(body('Ask_dns')?['Answer'])`, true] } }] }, {
        Reset_date: set('SiteDate', 'unknown'),
        Ask_registry: get(`@{items('Each_fake_site')?['rdap']}`, ok('Reset_date')),
        Registry_answered: when({ equals: [`@actions('Ask_registry')?['status']`, 'Succeeded'] }, {
          // Registries answer as application/rdap+json, which a flow can hand over as encoded content.
          Answer_is_encoded: text('Ask_registry', 'Registry'),
          Registration: filter(`@coalesce(json(variables('SiteText'))?['events'], createArray())`, `@equals(item()?['eventAction'], 'registration')`, ok('Answer_is_encoded')),
          Has_date: when({ greater: [`@${COUNT(`body('Registration')`)}`, 0] }, { Keep_date: set('SiteDate', `@{formatDateTime(first(body('Registration'))?['eventDate'], 'yyyy-MM-dd')}`) }, null, ok('Registration')),
        }, null, done('Ask_registry')),
        New_or_monday: when({ or: [{ equals: [`@variables('SiteDate')`, `@formatDateTime(addDays(utcNow(), -1), 'yyyy-MM-dd')`] }, { equals: [`@dayOfWeek(utcNow())`, 1] }] }, {
          // The page is opened by Microsoft's servers, never by a work computer.
          Reset_sign: set('SiteSign', 'No website answered'),
          Open_site: get(`https://@{items('Each_fake_site')?['name']}`, ok('Reset_sign')),
          Site_opened: when({ equals: [`@actions('Open_site')?['status']`, 'Succeeded'] }, {
            Page_text: text('Open_site', 'Page'),
            Keep_sign: set('SiteSign', `@{if(and(${wordIn}, ${has(`'type="password"'`)}), 'DANGER: shows your name and asks for a password', if(${wordIn}, 'Shows your name', 'Does not show your name'))}`, ok('Page_text')),
          }, null, done('Open_site')),
          Add_site: append('FakeSites', { Sign: `@{variables('SiteSign')}`, Site: `@{items('Each_fake_site')?['name']}`, Registered: `@{variables('SiteDate')}`, New: `@{if(equals(variables('SiteDate'), formatDateTime(addDays(utcNow(), -1), 'yyyy-MM-dd')), 'NEW', '')}` }, done('Site_opened')),
        }, null, done('Registry_answered')),
      }, null),
    }, { Dns_failed: append('FeedProblems', { Problem: `Lookalike website @{items('Each_fake_site')?['name']}` }) }, done('Ask_dns')),
  })

  const watch: A = {
    All_breaches: keyless ? { type: 'Http', runAfter: {}, inputs: { method: 'GET', uri: BREACH_LIST, headers: { 'User-Agent': 'blast-map-breach-watch' } } } : call('hibp', 'AllBreaches', {}),
    New_breaches: filter(`@body('All_breaches')`, `@and(${inWindow(`item()?['AddedDate']`)})`, ok('All_breaches')),
    Own_sites: filter(`@body('New_breaches')`, mine('companyDomains'), ok('New_breaches')),
    Supplier_sites: filter(`@body('New_breaches')`, mine('supplierDomains'), ok('Own_sites')),
    // Without a key nobody can be looked up by address, so the whole step is left out and the report says so.
    ...(keyless ? {} : { Check_staff: when({ and: [{ equals: [`@${S('checkPeople')}`, true] }, { greater: [`@${COUNT(`body('New_breaches')`)}`, 0] }] }, s.domainApi ? wholeDomain : people, null, ok('Supplier_sites')) }),
    // The other checks go on when the breach service fails, so the failure must be reported here or the run would look clean.
    Breach_list_read: keyless
      // The field proves that the answer is the list and not an error page.
      ? when({ or: [{ not: { equals: [`@actions('All_breaches')?['status']`, 'Succeeded'] } }, { not: { contains: [`@string(body('All_breaches'))`, '"AddedDate"'] } }] }, { Breach_list_failed: append('Problems', { Problem: 'The public list of breaches (Have I Been Pwned) could not be read, so your own sites and suppliers were NOT checked' }) }, null, { Supplier_sites: ['Succeeded', 'Skipped', 'Failed'], All_breaches: ['Succeeded', 'Failed', 'TimedOut'] })
      : when({ not: { equals: [`@actions('All_breaches')?['status']`, 'Succeeded'] } }, { Breach_list_failed: append('Problems', { Problem: 'The list of breaches could not be read, so staff, your domain and suppliers were NOT checked. Look at the Have I Been Pwned connection and key' }) }, null, { Check_staff: ['Succeeded', 'Skipped'] }),
    Each_feed: each(`@${S('brandWatch')}`, {
      Read_feed: call('rss', 'ListFeedItems', { feedUrl: `@items('Each_feed')?['url']` }),
      // One chain, not a success and a failure branch: a skipped branch after a failed step would mark the whole run as failed.
      Feed_answered: when({ equals: [`@actions('Read_feed')?['status']`, 'Succeeded'] }, {
        Brand_items: filter(`@body('Read_feed')`, `@and(contains(toLower(concat(coalesce(item()?['title'], ''), ' ', coalesce(item()?['summary'], ''))), toLower(items('Each_feed')?['brand'])), ${inWindow(`coalesce(item()?['publishDate'], item()?['updatedOn'], '2000-01-01')`)})`),
        Each_item: each(`@body('Brand_items')`, {
          Add_mention: append('Mentions', { Brand: `@{items('Each_feed')?['brand']}`, Title: `@{items('Each_item')?['title']}`, Link: `@{items('Each_item')?['primaryLink']}`, Published: `@{items('Each_item')?['publishDate']}` }),
        }, ok('Brand_items')),
      }, { Feed_failed: append('FeedProblems', { Problem: `@{items('Each_feed')?['url']}` }) }, { Read_feed: ['Succeeded', 'Failed', 'TimedOut'] }),
    }, ok('Breach_list_read')),
    ...(fakes.length ? { Fake_sites_once_a_day: when({ less: [`@int(formatDateTime(utcNow(), 'HH'))`, 6] }, { Each_fake_site: fakeSite }, null, ok('Each_feed')) } : {}),
    ...(gangWatch.length ? {
      Ask_gang_tracker: get('https://api.ransomware.live/v2/recentvictims', ok(fakes.length ? 'Fake_sites_once_a_day' : 'Each_feed')),
      // The date field proves the answer has the expected form. Without it "nothing found" would be a guess.
      Tracker_answered: when({ and: [{ equals: [`@actions('Ask_gang_tracker')?['status']`, 'Succeeded'] }, { contains: [`@string(body('Ask_gang_tracker'))`, '"discovered"'] }] }, {
        Each_watched: each(`@${S('gangWatch')}`, {
          Victims: filter(`@body('Ask_gang_tracker')`, `@and(contains(toLower(concat(coalesce(item()?['victim'], ''), ' ', coalesce(item()?['domain'], ''), ' ', coalesce(item()?['description'], ''))), items('Each_watched')?['text']), ${inWindow(`coalesce(item()?['discovered'], '2000-01-01')`)})`),
          Each_victim: each(`@body('Victims')`, { Add_victim: append('DarkWeb', { About: `@{items('Each_watched')?['about']}`, What: `Ransomware gang "@{items('Each_victim')?['group']}" lists "@{items('Each_victim')?['victim']}"`, Date: `@{items('Each_victim')?['discovered']}` }) }, ok('Victims')),
        }),
      }, { Tracker_failed: append('FeedProblems', { Problem: 'Ransomware leak-site tracker' }) }, done('Ask_gang_tracker')),
    } : {}),
    ...(s.checkDarkWeb ? {
      Malware_logs_once_a_day: when({ less: [`@int(formatDateTime(utcNow(), 'HH'))`, 6] }, {
        Each_log_domain: each(`@${S('companyDomains')}`, {
          Ask_malware_logs: get(`https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-domain?domain=@{items('Each_log_domain')}`),
          Logs_answered: when({ and: [{ equals: [`@actions('Ask_malware_logs')?['status']`, 'Succeeded'] }, { contains: [`@string(body('Ask_malware_logs'))`, '"employees"'] }] }, {
            New_or_weekly: when({ or: [{ contains: [`@string(coalesce(body('Ask_malware_logs')?['last_employee_compromised'], ''))`, `@formatDateTime(addDays(utcNow(), -1), 'yyyy-MM-dd')`] }, { and: [{ equals: [`@dayOfWeek(utcNow())`, 1] }, { greater: [`@int(coalesce(body('Ask_malware_logs')?['employees'], 0))`, 0] }] }] }, {
              Add_logs: append('DarkWeb', { About: 'YOUR COMPANY', What: `Malware logs: @{body('Ask_malware_logs')?['employees']} staff computer(s) with stolen logins for @{items('Each_log_domain')}`, Date: `Latest: @{coalesce(body('Ask_malware_logs')?['last_employee_compromised'], 'unknown')}` }),
            }, null),
          }, { Logs_failed: append('FeedProblems', { Problem: 'Malware-log statistics' }) }, done('Ask_malware_logs')),
        }),
      }, null, gangs ? ok('Tracker_answered') : ok(fakes.length ? 'Fake_sites_once_a_day' : 'Each_feed')),
    } : {}),
    ...(accountWatch.length ? {
      Accounts_once_a_day: when({ less: [`@int(formatDateTime(utcNow(), 'HH'))`, 6] }, {
        Each_account_search: each(`@${S('accountWatch')}`, {
          Search_accounts: call('search', 'SearchWeb', { q: `@items('Each_account_search')?['q']`, count: 20, freshness: 'pd' }),
          Search_answered: when({ equals: [`@actions('Search_accounts')?['status']`, 'Succeeded'] }, {
            Account_hits: filter(`@coalesce(body('Search_accounts')?['web']?['results'], createArray())`, `@contains(replace(replace(replace(toLower(coalesce(item()?['url'], '')), '-', ''), '_', ''), '.', ''), items('Each_account_search')?['word'])`),
            Each_account: each(`@body('Account_hits')`, { Add_account: append('Accounts', { Network: `@{items('Each_account_search')?['network']}`, Title: `@{items('Each_account')?['title']}`, Link: `@{items('Each_account')?['url']}` }) }, ok('Account_hits')),
          }, { Search_failed: append('FeedProblems', { Problem: `Account search on @{items('Each_account_search')?['network']}` }) }, done('Search_accounts')),
        }),
      }, null, ok(s.checkDarkWeb ? 'Malware_logs_once_a_day' : fakes.length ? 'Fake_sites_once_a_day' : 'Each_feed')),
    } : {}),
  }

  const table = (from: string, columns: [string, string][], runAfter: A): A => ({ type: 'Table', runAfter, inputs: { from, format: 'HTML', columns: columns.map(([header, value]) => ({ header, value })) } })
  const v = (n: string) => `variables('${n}')`
  const section = (title: string, count: string, action: string) => `@{if(greater(${count}, 0), concat('<h3>${title}</h3>', body('${action}')), '')}`
  const report: A = {
    People_table: table(`@${v('People')}`, [['Person', `@item()?['Person']`], ['New breach', `@item()?['Breach']`], ['Breach date', `@item()?['Date']`], ['What leaked', `@item()?['Exposed']`], ['Likely cause and first step', `@item()?['Cause']`]], {}),
    Own_table: table(`@coalesce(body('Own_sites'), createArray())`, [['Site', `@item()?['Domain']`], ['Breach', `@item()?['Title']`], ['Date', `@item()?['BreachDate']`], ['Accounts', `@item()?['PwnCount']`]], ok('People_table')),
    Supplier_table: table(`@coalesce(body('Supplier_sites'), createArray())`, [['Supplier', `@item()?['Domain']`], ['Breach', `@item()?['Title']`], ['Date', `@item()?['BreachDate']`], ['Accounts', `@item()?['PwnCount']`]], ok('Own_table')),
    Mention_table: table(`@${v('Mentions')}`, [['Brand', `@item()?['Brand']`], ['Title', `@item()?['Title']`], ['Link', `@item()?['Link']`], ['Published', `@item()?['Published']`]], ok('Supplier_table')),
    Fake_table: table(`@${v('FakeSites')}`, [['Website', `@item()?['Site']`], ['Registered', `@item()?['Registered']`], ['New', `@item()?['New']`], ['Warning sign', `@item()?['Sign']`]], ok('Mention_table')),
    Dark_table: table(`@${v('DarkWeb')}`, [['About', `@item()?['About']`], ['What was found', `@item()?['What']`], ['Date', `@item()?['Date']`]], ok('Fake_table')),
    Account_table: table(`@${v('Accounts')}`, [['Network', `@item()?['Network']`], ['Title', `@item()?['Title']`], ['Link', `@item()?['Link']`]], ok('Dark_table')),
    Problem_table: table(`@union(${v('Problems')}, ${v('FeedProblems')})`, [['Not checked', `@item()?['Problem']`]], ok('Account_table')),
    Email_alert: sendMail(`@{join(${S('alertTo')}, ';')}`,
      `Breach watch: @{${COUNT(v('DarkWeb'))}} dark web, ${keyless ? 'staff emails not checked' : `@{${COUNT(v('People'))}} people`}, @{${COUNT(`coalesce(body('Own_sites'), createArray())`)}} own site, @{${COUNT(`coalesce(body('Supplier_sites'), createArray())`)}} supplier, @{${COUNT(v('Mentions'))}} brand mentions, @{${COUNT(v('FakeSites'))}} lookalike websites, @{${COUNT(v('Accounts'))}} accounts`,
      [`<p>New findings between @{outputs('Window_start')} and @{outputs('Window_end')} (UTC).</p>`,
        section('Found on the dark web (trackers can mix up companies with similar names, so check first)', COUNT(v('DarkWeb')), 'Dark_table'),
        section('Your own site is in a new breach', COUNT(`coalesce(body('Own_sites'), createArray())`), 'Own_table'),
        section('People in your company', COUNT(v('People')), 'People_table'),
        `@{if(and(greater(${COUNT(v('People'))}, 0), not(empty(${S('appUrl')}))), concat('<p><a href="', ${S('appUrl')}, if(contains(${S('appUrl')}, '?'), '&', '?'), 'blast=', encodeUriComponent(first(${v('People')})?['Person']), '">Open Blast Map for the first person</a></p>'), '')}`,
        section('Suppliers', COUNT(`coalesce(body('Supplier_sites'), createArray())`), 'Supplier_table'),
        section('Brand mentions to check (may be false alarms)', COUNT(v('Mentions')), 'Mention_table'),
        section('Websites that look like yours (registered does not mean fake, and do not open them on a work computer)', COUNT(v('FakeSites')), 'Fake_table'),
        section('New social media pages that use your name (can be your own)', COUNT(v('Accounts')), 'Account_table'),
        section('Could not be checked', `add(${COUNT(v('Problems'))}, ${COUNT(v('FeedProblems'))})`, 'Problem_table'),
        ...(keyless ? [`<p><b>Not checked:</b> ${NO_STAFF_CHECK}.</p>`] : []),
        `<p>Next: open Blast Map, see what runs on each login, then contain it. No finding does not prove there was no breach.</p>`,
        `<p style="color:#666;font-size:12px">Sources: breach list from Have I Been Pwned (haveibeenpwned.com, CC BY 4.0), malware-log counts from Hudson Rock, website names from Google Public DNS and the domain registries, news from Google News.</p>`].join(''), ok('Problem_table')),
    Each_teams_user: each(`@${S('alertTo')}`, {
      Teams_alert: call('teams', 'PostMessageToConversation', { poster: 'Flow bot', location: 'Chat with Flow bot', 'body/recipient': `@items('Each_teams_user')`, 'body/messageBody': `<p><b>Breach watch</b>: @{${COUNT(v('DarkWeb'))}} dark web, ${keyless ? 'staff emails not checked' : `@{${COUNT(v('People'))}} people`}, @{${COUNT(`coalesce(body('Own_sites'), createArray())`)}} own site, @{${COUNT(`coalesce(body('Supplier_sites'), createArray())`)}} supplier, @{${COUNT(v('Mentions'))}} brand mentions, @{${COUNT(v('FakeSites'))}} lookalike websites. Details are in your email.</p>` }),
    }, { Email_alert: ['Succeeded', 'Failed', 'TimedOut'] }),
    Tell_employees: when({ equals: [`@${S('notifyEmployee')}`, true] }, {
      Each_employee: each(`@${v('People')}`, {
        Email_employee: sendMail(`@items('Each_employee')?['Person']`, 'Your work email was found in a data breach',
          `<p>Your work address appears in this breach: <b>@{replace(replace(items('Each_employee')?['Breach'], '&', '&amp;'), '<', '&lt;')}</b>.</p><p>If you used the same password anywhere else, change it. Go to your account page the way you normally do. This message has no links on purpose.</p><p>Questions? Contact your IT team directly.</p>`, {}, 'Normal'),
      }),
    }, null, ok('Email_alert')),
    ...(askToLock ? {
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

  // ---------- results list: one row per kind of finding, plus one "check" row per run so that readers can see how fresh it is ----------
  const NL = `decodeUriComponent('%0A')`, lines = (n: string) => `join(take(body('${n}'), 25), ${NL})`
  const pick = (from: string, text: string, runAfter: A = {}): A => ({ type: 'Select', runAfter, inputs: { from, select: text } })
  const sites = (n: string) => `coalesce(body('${n}'), createArray())`, total = (...x: string[]) => x.slice(1).reduce((a, b) => `add(${a}, ${COUNT(b)})`, COUNT(x[0]!))
  const saveResults: A = {
    Find_list: sharepoint(s.resultsSite ?? '', 'GET', `${LIST}?$select=Id`),
    List_exists: when({ not: { equals: [`@actions('Find_list')?['status']`, 'Succeeded'] } }, {
      Make_list: sharepoint(s.resultsSite ?? '', 'POST', '_api/web/lists', JSON.stringify({ Title: LIST_NAME, BaseTemplate: 100, Description: 'Findings of the Blast Map breach watch. Names staff: keep this site private.' })),
      Make_kind: sharepoint(s.resultsSite ?? '', 'POST', `${LIST}/fields/createfieldasxml`, column(`<Field Type='Text' DisplayName='Kind' Name='Kind' Indexed='TRUE'/>`), ok('Make_list')),
      Make_detail: sharepoint(s.resultsSite ?? '', 'POST', `${LIST}/fields/createfieldasxml`, column(`<Field Type='Note' DisplayName='Detail' Name='Detail' NumLines='15' RichText='FALSE'/>`), ok('Make_kind')),
    }, null, { Find_list: ['Succeeded', 'Failed', 'TimedOut'] }),
    People_lines: pick(`@${v('People')}`, `- @{item()?['Person']}: @{item()?['Breach']}. @{item()?['Cause']}`, ok('List_exists')),
    Own_lines: pick(`@${sites('Own_sites')}`, `- YOUR OWN SITE @{item()?['Domain']}: @{item()?['Title']}`, ok('People_lines')),
    Supplier_lines: pick(`@${sites('Supplier_sites')}`, `- Supplier @{item()?['Domain']}: @{item()?['Title']}`, ok('Own_lines')),
    Dark_lines: pick(`@${v('DarkWeb')}`, `- @{item()?['About']}: @{item()?['What']} (@{item()?['Date']})`, ok('Supplier_lines')),
    Site_lines: pick(`@${v('FakeSites')}`, `- Website (do not open) @{replace(item()?['Site'], '.', '[.]')}: registered @{item()?['Registered']}. @{item()?['Sign']}`, ok('Dark_lines')),
    Account_lines: pick(`@${v('Accounts')}`, `- @{item()?['Network']}: @{item()?['Link']}`, ok('Site_lines')),
    Mention_lines: pick(`@${v('Mentions')}`, `- Mention of @{item()?['Brand']}: @{item()?['Title']}`, ok('Account_lines')),
    Saved_problems: compose(`@union(${keyless ? `createArray(json('${JSON.stringify({ Problem: NO_STAFF_CHECK })}')), ` : ''}${v('Problems')}, ${v('FeedProblems')}, ${v('CloudProblems')}, if(equals(actions('Cloud_news')?['status'], 'Succeeded'), createArray(), createArray(json('{"Problem":"Azure, AWS and AI news (stopped with an error)"}'))))`, ok('Mention_lines')),
    Problem_lines: pick(`@outputs('Saved_problems')`, `- @{item()?['Problem']}`, ok('Saved_problems')),
    Rows: compose([
      { Kind: 'leaks', Count: `@${total(v('People'), sites('Own_sites'), sites('Supplier_sites'))}`, Title: `@{${total(v('People'), sites('Own_sites'), sites('Supplier_sites'))}} new leak finding(s)`, Detail: `@{concat(${lines('Own_lines')}, ${NL}, ${lines('People_lines')}, ${NL}, ${lines('Supplier_lines')})}` },
      { Kind: 'darkweb', Count: `@${COUNT(v('DarkWeb'))}`, Title: `@{${COUNT(v('DarkWeb'))}} dark web finding(s). Check first that it is really your company`, Detail: `@{${lines('Dark_lines')}}` },
      { Kind: 'fakes', Count: `@${total(v('FakeSites'), v('Accounts'), v('Mentions'))}`, Title: `@{${total(v('FakeSites'), v('Accounts'), v('Mentions'))}} possible fake(s) or mention(s). They can be your own or false alarms`, Detail: `@{concat(${lines('Site_lines')}, ${NL}, ${lines('Account_lines')}, ${NL}, ${lines('Mention_lines')})}` },
      ...TOPICS.map((k) => { const all = `union(coalesce(body('Attacked_${k.kind}_lines'), createArray()), coalesce(body('Top_${k.kind}'), createArray()), coalesce(body('News_${k.kind}_lines'), createArray()))`; return { Kind: k.kind, Count: `@${COUNT(all)}`, Title: `${k.name}: @{${COUNT(all)}} news and known holes`, Detail: `@{join(${all}, ${NL})}` } }),
      { Kind: 'services', Count: `@${COUNT(sites('Services_lines'))}`, Title: 'Biggest newly listed breaches', Detail: `@{join(${sites('Services_lines')}, ${NL})}` },
      ...(gangWatch.length ? [{ Kind: 'leaksites', Count: `@${COUNT(sites('Gang_lines'))}`, Title: 'Newest on ransomware leak sites', Detail: `@{join(${sites('Gang_lines')}, ${NL})}` }] : []),
      // Last, so a "check" row only exists when everything before it was saved.
      { Kind: 'check', Count: 1, Title: `@{if(equals(${COUNT(`outputs('Saved_problems')`)}, 0), 'All checks finished', concat(string(${COUNT(`outputs('Saved_problems')`)}), ' part(s) could NOT be checked'))}`, Detail: `@{${lines('Problem_lines')}}` },
    ], ok('Problem_lines')),
    Each_row: each(`@outputs('Rows')`, {
      Row_has_content: when({ greater: [`@items('Each_row')?['Count']`, 0] }, {
        Row: compose({ Title: `@items('Each_row')?['Title']`, Kind: `@items('Each_row')?['Kind']`, Detail: `@items('Each_row')?['Detail']` }),
        Save_row: sharepoint(s.resultsSite ?? '', 'POST', `${LIST}/items`, `@{string(outputs('Row'))}`, ok('Row')),
      }, null),
    }, ok('Rows')),
  }

  const any = [v('People'), `coalesce(body('Own_sites'), createArray())`, `coalesce(body('Supplier_sites'), createArray())`, v('Mentions'), v('FakeSites'), v('DarkWeb'), v('Accounts'), v('Problems')].map((x) => ({ greater: [`@${COUNT(x)}`, 0] }))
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
    Init_site_sign: variable('SiteSign', 'string', '', ok('Init_site_text')),
    Init_dark_web: variable('DarkWeb', 'array', [], ok('Init_site_sign')),
    Init_accounts: variable('Accounts', 'array', [], ok('Init_dark_web')),
    ...(s.resultsSite ? { Init_cloud_problems: variable('CloudProblems', 'array', [], ok('Init_accounts')) } : {}),
    Watch: { type: 'Scope', runAfter: ok(s.resultsSite ? 'Init_cloud_problems' : 'Init_accounts'), actions: watch },
    Anything_to_report: when({ or: [...any, weekly] }, report, null, ok('Watch')),
    ...(s.resultsSite ? {
      Cloud_news: { type: 'Scope', runAfter: ok('Watch'), actions: { ...cloudNews(), ...(gangWatch.length ? {
        Gangs_read: when({ and: [{ equals: [`@actions('Ask_gang_tracker')?['status']`, 'Succeeded'] }, { contains: [`@string(body('Ask_gang_tracker'))`, '"discovered"'] }] }, {
          Gang_lines: { type: 'Select', runAfter: {}, inputs: { from: `@take(reverse(sort(body('Ask_gang_tracker'), 'discovered')), 12)`, select: `- leaksite | @{first(split(string(coalesce(item()?['discovered'], '-')), ' '))} | @{replace(string(coalesce(item()?['victim'], '?')), '|', '/')} | Claimed by the gang "@{replace(string(coalesce(item()?['group'], '?')), '|', '/')}" |  | ` } },
        }, null, { Services_read: ['Succeeded', 'Failed', 'Skipped', 'TimedOut'] }),
      } : {}) } },
      Save_results: { type: 'Scope', runAfter: { Cloud_news: ['Succeeded', 'Failed', 'TimedOut'] }, actions: saveResults },
      Save_failed: sendMail(`@{join(${S('alertTo')}, ';')}`, 'Breach watch: results were not saved', `<p>The checks ran, but the SharePoint list "${LIST_NAME}" could not be written, so the list and the Teams agent are out of date. Check the SharePoint connection and its rights on the site.</p>`, { Save_results: ['Failed', 'TimedOut'] }, 'Normal'),
    } : {}),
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
  const real = (t: string) => t.replaceAll(CONNECTORS.domain.api, s.domainApi ?? '').replaceAll(CONNECTORS.search.api, s.searchApi ?? '')
  return Object.fromEntries(Object.entries(packFiles(flowDefinition(s), ID, NAME, 'BlastMapBreachWatch', 'Blast Map - Breach watch')).map(([k, t]) => [k, real(t)]))
}

/** Must stay the same as flowId in copilot/classic-menu.topic.yaml. */
export const ANSWER_ID = 'b1a57a90-4c1e-4d7a-9a35-0cc0b1a57a91'
/** The flow a classic Copilot Studio agent calls: it only reads the results list and returns text. */
export function answerDefinition(site: string, appUrl: string): A {
  const NL = `decodeUriComponent('%0A')`, rows = `coalesce(body('Read_rows')?['value'], createArray())`, last = `first(coalesce(body('Read_check')?['value'], createArray()))`
  const link = appUrl ? `${appUrl.replace(/'/g, '%27')}` : ''
  return {
    $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#', contentVersion: '1.0.0.0',
    parameters: { $connections: { defaultValue: {}, type: 'Object' }, $authentication: { defaultValue: {}, type: 'SecureObject' } },
    triggers: { manual: { type: 'Request', kind: 'Skills', inputs: { schema: { type: 'object', properties: { text: { title: 'Kind', type: 'string', description: 'leaks, darkweb or fakes', 'x-ms-content-hint': 'TEXT', 'x-ms-dynamically-added': true } }, required: ['text'] } } } },
    actions: {
      // Only these words ever reach the SharePoint question.
      Kind: compose(`@if(contains(createArray('leaks', 'darkweb', 'fakes'), coalesce(triggerBody()?['text'], '')), triggerBody()?['text'], 'leaks')`),
      Read_check: sharepoint(site, 'GET', `${LIST}/items?$select=Title,Detail,Created&$filter=Kind eq 'check'&$orderby=Id desc&$top=1`, undefined, ok('Kind')),
      Read_rows: sharepoint(site, 'GET', `${LIST}/items?$select=Title,Detail,Created&$filter=Kind eq '@{outputs('Kind')}' and Created ge datetime'@{formatDateTime(addDays(utcNow(), -30), 'yyyy-MM-dd')}T00:00:00Z'&$orderby=Id desc&$top=5`, undefined, ok('Read_check')),
      Row_text: { type: 'Select', runAfter: ok('Read_rows'), inputs: { from: `@${rows}`, select: `**@{formatDateTime(item()?['Created'], 'yyyy-MM-dd')}: @{item()?['Title']}**@{${NL}}@{take(coalesce(item()?['Detail'], ''), min(length(coalesce(item()?['Detail'], '')), 1500))}` } },
      // Old or missing results must never look like good news.
      Freshness: compose(`@if(equals(${last}, null), 'NOT CHECKED YET: no finished check is saved. Turn on the flow Blast Map - Breach watch.', concat(if(less(ticks(coalesce(${last}?['Created'], '2000-01-01T00:00:00Z')), ticks(addHours(utcNow(), -13))), 'WARNING, OLD RESULTS. ', ''), 'Last check: ', formatDateTime(coalesce(${last}?['Created'], '2000-01-01T00:00:00Z'), 'yyyy-MM-dd HH:mm'), ' UTC. ', coalesce(${last}?['Title'], ''), '. ', coalesce(${last}?['Detail'], '')))`, ok('Row_text')),
      Answer: compose(`@concat(outputs('Freshness'), ${NL}, ${NL}, if(equals(length(${rows}), 0), 'Nothing saved for this in the last 30 days. This does not prove that there was no breach.', join(body('Row_text'), concat(${NL}, ${NL})))${link ? `, ${NL}, ${NL}, 'Open Blast Map: ${link}'` : ''})`, ok('Freshness')),
      Respond_to_the_agent: {
        type: 'Response', kind: 'Skills', runAfter: { Answer: ['Succeeded', 'Failed', 'Skipped', 'TimedOut'] },
        inputs: { statusCode: 200, schema: { type: 'object', properties: { answer: { title: 'Answer', type: 'string', 'x-ms-content-hint': 'TEXT', 'x-ms-dynamically-added': true } }, additionalProperties: {} }, body: { answer: `@{coalesce(outputs('Answer'), 'The results could not be read. This does NOT mean that all is well. Tell your security team.')}` } },
      },
    },
  }
}
export const answerFiles = (site: string, appUrl: string) => packFiles(answerDefinition(site, appUrl), ANSWER_ID, 'BlastMapAnswers', 'BlastMapAnswers', 'Blast Map - Answers for the agent')

function packFiles(definition: A, ID: string, NAME: string, unique: string, title: string): Record<string, string> {
  const used = connectorsOf(definition), file = `${NAME}-${ID.toUpperCase()}.json`
  const connectionReferences = Object.fromEntries(used.map((c) => [CONNECTORS[c].api, { runtimeSource: 'embedded', connection: { connectionReferenceLogicalName: CONNECTORS[c].ref }, api: { name: CONNECTORS[c].api } }]))
  const names = (tag: string, text: string) => `<${tag}s><${tag} description="${text}" languagecode="1033" /></${tag}s>`
  const address = (n: number) => `<Address><AddressNumber>${n}</AddressNumber><AddressTypeCode>1</AddressTypeCode><ShippingMethodCode>1</ShippingMethodCode></Address>`
  return {
    '[Content_Types].xml': '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/octet-stream" /><Default Extension="json" ContentType="application/octet-stream" /></Types>',
    'solution.xml': `<?xml version="1.0" encoding="utf-8"?><ImportExportXml version="9.2.24014.198" SolutionPackageVersion="9.2" languagecode="1033" generatedBy="CrmLive" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><SolutionManifest><UniqueName>${unique}</UniqueName><LocalizedNames><LocalizedName description="${title}" languagecode="1033" /></LocalizedNames><Descriptions /><Version>1.0.0.0</Version><Managed>0</Managed><Publisher><UniqueName>ownershipcommandcenter</UniqueName>${names('LocalizedName', 'Ownership Command Center')}<Descriptions /><EMailAddress xsi:nil="true"></EMailAddress><SupportingWebsiteUrl xsi:nil="true"></SupportingWebsiteUrl><CustomizationPrefix>occ</CustomizationPrefix><CustomizationOptionValuePrefix>28471</CustomizationOptionValuePrefix><Addresses>${address(1)}${address(2)}</Addresses></Publisher><RootComponents><RootComponent type="29" id="{${ID}}" behavior="0" /></RootComponents><MissingDependencies /></SolutionManifest></ImportExportXml>`,
    'customizations.xml': `<?xml version="1.0" encoding="utf-8"?><ImportExportXml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Entities></Entities><Roles></Roles><Workflows><Workflow WorkflowId="{${ID}}" Name="${title}"><JsonFileName>/Workflows/${file}</JsonFileName><Type>1</Type><Subprocess>0</Subprocess><Category>5</Category><Mode>0</Mode><Scope>4</Scope><OnDemand>0</OnDemand><TriggerOnCreate>0</TriggerOnCreate><TriggerOnDelete>0</TriggerOnDelete><AsyncAutodelete>0</AsyncAutodelete><SyncWorkflowLogOnFailure>0</SyncWorkflowLogOnFailure><StateCode>0</StateCode><StatusCode>1</StatusCode><RunAs>1</RunAs><IsTransacted>1</IsTransacted><IntroducedVersion>1.0.0.0</IntroducedVersion><IsCustomizable>1</IsCustomizable><BusinessProcessType>0</BusinessProcessType><IsCustomProcessingStepAllowedForOtherPublishers>1</IsCustomProcessingStepAllowedForOtherPublishers><PrimaryEntity>none</PrimaryEntity>${names('LocalizedName', title)}</Workflow></Workflows><FieldSecurityProfiles></FieldSecurityProfiles><Templates /><EntityMaps /><EntityRelationships /><OrganizationSettings /><optionsets /><CustomControls /><EntityDataProviders /><connectionreferences>${used.map((c) => `<connectionreference connectionreferencelogicalname="${CONNECTORS[c].ref}"><connectionreferencedisplayname>${CONNECTORS[c].label}</connectionreferencedisplayname><connectorid>/providers/Microsoft.PowerApps/apis/${CONNECTORS[c].api}</connectorid><iscustomizable>1</iscustomizable><promptingbehavior>0</promptingbehavior><statecode>0</statecode><statuscode>1</statuscode></connectionreference>`).join('')}</connectionreferences><Languages><Language>1033</Language></Languages></ImportExportXml>`,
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
