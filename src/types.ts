export type AssetKind = 'app' | 'flow' | 'agent'
/** What an inventory "agent" row really is. Only 'agent' (a real Copilot Studio agent) is shown by default. */
export type AgentCategory = 'agent' | 'agentbuilder' | 'tool' | 'mcp' | 'cli' | 'bedrock' | 'other'

export interface Env {
  id: string
  name: string
  isDefault?: boolean
  region?: string
  orgUrl?: string // Dataverse org URL (needed for Copilot Studio agents)
}

export interface Person {
  id: string // Entra object id
  name: string
  email: string
}

export interface Asset {
  key: string // kind:env:id
  id: string
  kind: AssetKind
  name: string
  envId: string
  envName: string
  ownerId: string
  ownerName: string
  ownerEmail: string
  state: 'Started' | 'Stopped' | 'Suspended' | 'Published' | 'Unknown'
  createdTime?: string
  modifiedTime?: string
  inSolution?: boolean
  connections?: number
  orgHost?: string // Dataverse host, for agents
  category?: AgentCategory // agents only
  meta?: Record<string, string> // evidence used to classify (createdIn, model, ...)
}

export type TransferMode = 'replace' | 'coowner'

export interface TransferOptions {
  mode: TransferMode
  removeOldOwner: boolean
}

export type ItemStatus = 'pending' | 'running' | 'done' | 'failed' | 'dry' | 'skipped'

export interface AuditEntry {
  at: string
  assetKey: string
  name: string
  kind: AssetKind
  envName: string
  from: Person
  to: Person
  mode: TransferMode
  status: ItemStatus
  error?: string
  dryRun: boolean
  batch: string
  note?: string
}

export interface ScanNote {
  env: string
  kind: AssetKind | 'env' | 'user'
  level: 'info' | 'warn' | 'error'
  text: string
}

export interface ScanResult {
  assets: Asset[]
  notes: ScanNote[]
}

export interface Backend {
  readonly label: 'Demo' | 'Live'
  listEnvironments(): Promise<Env[]>
  resolveUser(emailOrId: string): Promise<Person>
  listAssets(
    user: Person,
    envs: Env[],
    onProgress: (done: number, total: number, env: string) => void,
  ): Promise<ScanResult>
  transfer(asset: Asset, to: Person, opts: TransferOptions): Promise<void | string>
  /** Make `to` a member (Dataverse user) of an environment WITHOUT assigning security roles. Returns a short status. */
  prepareOwner?(envId: string, to: Person): Promise<string>
  /** true = the user is a member of the environment, false = definitely not, null = cannot tell from here. */
  /** Returns a problem text when the new owner's Dataverse user cannot own agents (disabled / non-interactive), else null. Home environment only. */
  preflightTarget?(envId: string, to: Person): Promise<string | null | undefined>
  checkMember?(envId: string, to: Person): Promise<boolean | null>
  /** After a transfer: true = inventory shows `to` as owner, false = not (yet) reflected, null = cannot tell. */
  verifyOwner?(asset: Asset, to: Person): Promise<boolean | null>
  verifyOwnerRaw?(asset: Asset, to: Person): Promise<boolean | null>
  /** Manager of a user (Office 365 Users), or null. */
  getManager?(userId: string): Promise<Person | null>
  /** Send an email as the signed-in admin (Office 365 Outlook connector). */
  sendMail?(msg: MailMessage): Promise<void>
  /** Which solutions contain the given items (apps, flows, agents). Needs the Dataverse connector. */
  listSolutions?(assets: Asset[]): Promise<SolutionGroup[]>
  // ---- Blast Map (every method is optional: the UI says which connector is missing) ----
  /** Breaches for one address. Throws if the service could not answer: "no answer" must never look like "no breach". */
  checkBreaches?(email: string): Promise<LeakHit[]>
  /** Proves the breach service really answers (known test address) before a clean result is trusted. */
  testBreachService?(): Promise<void>
  /** Every breached address of a domain that was verified at Have I Been Pwned. Only the domain name is sent. */
  scanDomain?(domain: string): Promise<{ hits: LeakHit[]; notes: string[] }>
  /** Free check without a key (XposedOrNot). Throws NotChecked when the service gave no clear answer. */
  freeBreaches?(email: string): Promise<LeakHit[]>
  /** Free malware-log counts for a domain (Hudson Rock). Numbers only, never a list of addresses. */
  freeDomainStats?(domain: string): Promise<import('./free').DomainStats>
  /** Are these website names registered? Asked through the connector, because Power Apps blocks a direct question. */
  /** Companies newly in the public list of breaches (last 24 months). Throws NotChecked when the list could not be read. */
  recentBreaches?(): Promise<import('./supplier').ListedBreach[]>
  lookupSites?(names: string[]): Promise<import('./brand').Site[]>
  /** Live dashboard: public lists and news, asked through the free-checks connector. All throw NotChecked when the answer was not clear. */
  attackedHoles?(): Promise<import('./live-dash').AttackedHole[]>
  newHoles?(word: string): Promise<import('./live-dash').NewHole[]>
  securityNews?(topic: import('./results').TopicKind | 'brand', brand?: string): Promise<import('./live-dash').NewsItem[]>
  /** Public facts about one IP address. Only the address is sent. */
  checkIp?(ip: string): Promise<import('./trace').IpFacts>
  /** Web search results, used to find accounts that use the brand name. */
  searchWeb?(text: string): Promise<{ title?: string; url?: string }[]>
  /** Enabled staff addresses from the directory. */
  listStaff?(): Promise<{ emails: string[]; truncated: boolean }>
  listConnections?(user: Person, envs: Env[], onProgress: (env: string) => void): Promise<{ connections: ConnectionInfo[]; notes: string[] }>
  listBedrockAgents?(user: Person): Promise<{ assets: Asset[]; note: string }>
  /** Turn a flow on/off as admin. true = read back and confirmed, null = accepted but not confirmed. */
  setFlowState?(asset: Asset, on: boolean): Promise<boolean | null>
  /** Copilot Studio admin quarantine: users can no longer reach the agent; it is not deleted and no chat is started. Same answer as setFlowState. */
  setAgentQuarantine?(asset: Asset, on: boolean): Promise<boolean | null>
  revokeSessions?(user: Person): Promise<void>
  setAccountEnabled?(user: Person, on: boolean): Promise<void>
  /** Signed-in admin and the link parameters this app was opened with. */
  whoAmI?(): Promise<{ me: Person | null; params: Record<string, string>; appUrl?: string }>
  /** Which Blast Map features this build can use. */
  /** false = the results list is not connected to this build. */
  resultsReady?(): boolean
  /** Rows that the alert flow saved (staff, dark web, fakes, Azure / AWS / AI news). */
  readResults?(): Promise<import('./results').ResultRow[]>
  blastFeatures?(): Record<BlastFeature, boolean>
  /** Live dashboard: which public sources this build of the app can reach. Missing = all of them, when blastFeatures().live is true. */
  liveSources?(): Record<import('./live-dash').Source, boolean>
  diagnostics(): Promise<{ name: string; ok: boolean; detail: string }[]>
}

/** A solution that contains items owned by the scanned user (found via solution components). */
export interface SolutionGroup {
  key: string
  envId: string
  envName: string
  name: string
  uniqueName: string
  version?: string
  managed: boolean
  assetKeys: string[] // the user's apps / flows / agents inside this solution (these are what a transfer can move)
  totalComponents: number // everything in the solution (tables, roles, connection references... are not owner-transferable here)
}

export interface MailMessage {
  to: string // one or more addresses separated by ; or ,
  subject: string
  html: string
  attachments?: { name: string; contentBase64: string }[]
}

/** freeBreach, freeStats and dns come from the connector without a key (connector/free-checks.csx). breach, domain, ip and search need a key of their own. */
export type BlastFeature = 'breach' | 'domain' | 'ip' | 'search' | 'freeBreach' | 'freeStats' | 'dns' | 'breachList' | 'staff' | 'connections' | 'pause' | 'quarantine' | 'revoke' | 'account' | 'bedrock' | 'live'

/** One breach that contains one person's address. Passwords are never stored. */
export interface LeakHit {
  email: string
  source: string
  date?: string // YYYY-MM-DD
  exposed: string[] // data classes, e.g. "Passwords"
  malware?: boolean // password-stealing malware log
  manual?: boolean // typed in by the admin
}

export interface ConnectionInfo {
  id: string
  envId: string
  envName: string
  connector: string
  name: string
  broken: boolean
}
