import type { Asset, EnvRoleState, Person, RoleRef, RoleTier } from '../types'

/** Built-in Dataverse roles and what they can do. Custom roles are tiered by name heuristics (see tierOf). */
const BUILT_IN: { re: RegExp; tier: RoleTier; why: string }[] = [
  { re: /^system administrator$/i, tier: 'critical', why: 'Full control of every record, setting and customization in the environment.' },
  { re: /^system customizer$/i, tier: 'high', why: 'Can change tables, forms, apps and flows (schema) across the environment.' },
  { re: /^delegate$/i, tier: 'high', why: 'Can act on behalf of other users (impersonation).' },
  { re: /^service writer$/i, tier: 'high', why: 'Write access to all business data.' },
  { re: /^support user$/i, tier: 'high', why: 'Microsoft support access to customizations and data.' },
  { re: /^environment maker$/i, tier: 'elevated', why: 'Can create apps, flows, agents, connections and connectors.' },
  { re: /^(bot author|copilot studio maker|bot contributor)$/i, tier: 'elevated', why: 'Can build and publish Copilot Studio agents.' },
  { re: /^service reader$/i, tier: 'elevated', why: 'Read access to all business data.' },
  { re: /^(basic user|common data service user|app opener|bot transcript viewer)$/i, tier: 'standard', why: 'Day-to-day user access.' },
]

export const TIER_ORDER: RoleTier[] = ['critical', 'high', 'elevated', 'standard']
export const TIER_LABEL: Record<RoleTier, string> = { critical: 'Critical', high: 'High', elevated: 'Elevated', standard: 'Standard' }
const TIER_WEIGHT: Record<RoleTier, number> = { critical: 25, high: 12, elevated: 5, standard: 0.5 }

export function tierOf(name: string): { tier: RoleTier; why: string } {
  const hit = BUILT_IN.find((b) => b.re.test(name.trim()))
  if (hit) return hit
  if (/admin|administrator/i.test(name)) return { tier: 'high', why: 'Custom role whose name suggests administrative access – review its privileges.' }
  if (/customi[sz]er|maker|developer|author|owner|manager/i.test(name)) return { tier: 'elevated', why: 'Custom role whose name suggests build or management access.' }
  return { tier: 'standard', why: 'Custom role – review its privileges in the admin center.' }
}

/** Deduplicate a user's roles in one environment: a role held directly AND via a team is shown once, as direct. */
export function effectiveRoles(e: EnvRoleState): RoleRef[] {
  const m = new Map<string, RoleRef>()
  for (const r of e.roles) {
    const k = r.name.toLowerCase()
    const prev = m.get(k)
    if (!prev || (prev.via === 'team' && r.via === 'direct')) m.set(k, r)
  }
  return [...m.values()].sort((a, b) => TIER_ORDER.indexOf(tierOf(a.name).tier) - TIER_ORDER.indexOf(tierOf(b.name).tier) || a.name.localeCompare(b.name))
}

export const topTier = (e: EnvRoleState): RoleTier | null => {
  const t = effectiveRoles(e).map((r) => tierOf(r.name).tier)
  return TIER_ORDER.find((x) => t.includes(x)) ?? null
}

/** 0-100 privilege exposure score: weighted roles in every environment plus stale access, on a saturating curve (one System Administrator ≈ 27, many ≈ 90+). */
export function riskScore(states: EnvRoleState[]): number {
  let s = 0
  for (const e of states) {
    if (e.status !== 'ok') continue
    for (const r of effectiveRoles(e)) s += TIER_WEIGHT[tierOf(r.name).tier]
    if (e.disabled && e.roles.length) s += 6
  }
  return Math.round(100 * (1 - Math.exp(-s / 80)))
}

export const scoreBand = (n: number): { label: string; tone: 'ok' | 'warn' | 'bad' } =>
  n >= 60 ? { label: 'High', tone: 'bad' } : n >= 25 ? { label: 'Moderate', tone: 'warn' } : { label: 'Low', tone: 'ok' }

export interface Finding { level: 'bad' | 'warn' | 'info' | 'ok'; title: string; detail: string; envIds?: string[] }

const ACCESS_MODE: Record<number, string> = { 0: 'Read-Write', 1: 'Administrative', 2: 'Read', 3: 'Support user', 4: 'Non-interactive', 5: 'Delegated admin' }
export const accessModeLabel = (n?: number) => (n === undefined ? '—' : ACCESS_MODE[n] ?? String(n))

/** Plain-language findings for one user's role footprint (optionally in the context of the assets they own). */
export function findingsFor(states: EnvRoleState[], assets: Asset[] = []): Finding[] {
  const ok = states.filter((e) => e.status === 'ok')
  const out: Finding[] = []
  const withRole = (re: RegExp) => ok.filter((e) => effectiveRoles(e).some((r) => re.test(r.name)))
  const sa = withRole(/^system administrator$/i)
  if (sa.length) out.push({ level: 'bad', title: `System Administrator in ${sa.length} environment${sa.length > 1 ? 's' : ''}`, detail: sa.map((e) => e.envName).join(', '), envIds: sa.map((e) => e.envId) })
  const cust = withRole(/^system customizer$/i)
  if (cust.length) out.push({ level: 'warn', title: `System Customizer in ${cust.length} environment${cust.length > 1 ? 's' : ''}`, detail: 'Often granted temporarily for an agent transfer – remove it when the transfer is done. ' + cust.map((e) => e.envName).join(', '), envIds: cust.map((e) => e.envId) })
  const dis = ok.filter((e) => e.disabled && e.roles.length)
  if (dis.length) out.push({ level: 'warn', title: 'Disabled user still holds roles', detail: `Roles stay assigned after the account is disabled: ${dis.map((e) => e.envName).join(', ')}. Remove them as part of offboarding.`, envIds: dis.map((e) => e.envId) })
  const teamOnly = ok.filter((e) => e.roles.length && e.roles.every((r) => r.via === 'team'))
  if (teamOnly.length) out.push({ level: 'info', title: 'Access only through team membership', detail: `Removing direct roles will not remove this access: ${teamOnly.map((e) => e.envName).join(', ')}. Remove the user from the team (or the team's roles).`, envIds: teamOnly.map((e) => e.envId) })
  const custom = new Set(ok.flatMap((e) => effectiveRoles(e)).filter((r) => !BUILT_IN.some((b) => b.re.test(r.name)) && tierOf(r.name).tier !== 'standard').map((r) => r.name))
  if (custom.size) out.push({ level: 'info', title: `${custom.size} custom role${custom.size > 1 ? 's' : ''} that look privileged`, detail: [...custom].join(', ') })
  const noRoles = ok.filter((e) => !e.roles.length)
  if (noRoles.length) out.push({ level: 'info', title: 'Member without any role', detail: `${noRoles.map((e) => e.envName).join(', ')}: the user exists but cannot sign in to apps until a role is assigned.`, envIds: noRoles.map((e) => e.envId) })
  // Ownership context: owning makers' items in an environment without a maker role usually means access was trimmed after building.
  const ownedEnvs = new Map<string, number>()
  for (const a of assets) ownedEnvs.set(a.envId, (ownedEnvs.get(a.envId) ?? 0) + 1)
  const orphanRisk = ok.filter((e) => ownedEnvs.has(e.envId) && (e.disabled || !e.roles.length))
  if (orphanRisk.length) out.push({ level: 'bad', title: 'Owns items where they can no longer work', detail: orphanRisk.map((e) => `${e.envName} (${ownedEnvs.get(e.envId)} item(s))`).join(', ') + ' – transfer these items before the access is removed for good.', envIds: orphanRisk.map((e) => e.envId) })
  const unreadable = states.filter((e) => e.status === 'no-route' || e.status === 'error')
  if (unreadable.length) out.push({ level: 'info', title: `${unreadable.length} environment(s) could not be read`, detail: unreadable.map((e) => `${e.envName}: ${e.detail ?? e.status}`).join(' · ') })
  if (!out.some((f) => f.level === 'bad' || f.level === 'warn') && ok.length) out.unshift({ level: 'ok', title: 'No privileged access found', detail: `Read ${ok.length} environment(s).` })
  return out
}

/** Per environment: is `target` ready to receive ownership of `source`'s items there? */
export interface Readiness { envId: string; envName: string; items: number; state: 'ready' | 'needs-member' | 'needs-role' | 'blocked' | 'unknown'; text: string }

const MAKER = /^(environment maker|system customizer|system administrator|bot author|copilot studio maker)$/i
export function readinessFor(target: EnvRoleState[], assets: Asset[]): Readiness[] {
  const byEnv = new Map<string, Asset[]>()
  for (const a of assets) (byEnv.get(a.envId) ?? byEnv.set(a.envId, []).get(a.envId)!).push(a)
  return [...byEnv.entries()].map(([envId, list]) => {
    const t = target.find((e) => e.envId === envId)
    const base = { envId, envName: list[0]!.envName, items: list.length }
    const agents = list.some((a) => a.kind === 'agent')
    if (!t || t.status === 'no-route' || t.status === 'error') return { ...base, state: 'unknown' as const, text: t?.detail ?? 'Could not read Dataverse here – check membership in the admin center.' }
    if (t.status === 'not-member') return { ...base, state: 'needs-member' as const, text: agents ? 'Not a member: agents cannot be reassigned until the user is added to the environment.' : 'Not a member yet: add the user to the environment (apps and flows can still be re-owned).' }
    if (t.disabled) return { ...base, state: 'blocked' as const, text: 'The user is DISABLED in this environment.' }
    if (t.accessMode === 3 || t.accessMode === 4) return { ...base, state: 'blocked' as const, text: `Access mode ${accessModeLabel(t.accessMode)} cannot own items.` }
    if (!effectiveRoles(t).some((r) => MAKER.test(r.name))) return { ...base, state: 'needs-role' as const, text: 'Member, but has no maker role – they will own the items but cannot edit them. Consider Environment Maker.' }
    return { ...base, state: 'ready' as const, text: 'Member with a maker role.' }
  })
}

/** Role-by-role comparison of two users across the environments both were read in. */
export interface DiffRow { envId: string; envName: string; role: string; tier: RoleTier; a: boolean; b: boolean }
export function diffRoles(a: EnvRoleState[], b: EnvRoleState[]): DiffRow[] {
  const rows: DiffRow[] = []
  for (const ea of a) {
    const eb = b.find((x) => x.envId === ea.envId)
    if (!eb || ea.status !== 'ok' || (eb.status !== 'ok' && eb.status !== 'not-member')) continue
    const ra = new Set(effectiveRoles(ea).map((r) => r.name))
    const rb = new Set(effectiveRoles(eb).map((r) => r.name))
    for (const role of new Set([...ra, ...rb])) rows.push({ envId: ea.envId, envName: ea.envName, role, tier: tierOf(role).tier, a: ra.has(role), b: rb.has(role) })
  }
  return rows.sort((x, y) => x.envName.localeCompare(y.envName) || TIER_ORDER.indexOf(x.tier) - TIER_ORDER.indexOf(y.tier) || x.role.localeCompare(y.role))
}

/** Matrix columns: every role seen, most privileged first, then by how many environments hold it. */
export function matrixColumns(states: EnvRoleState[]): string[] {
  const count = new Map<string, number>()
  for (const e of states) for (const r of effectiveRoles(e)) count.set(r.name, (count.get(r.name) ?? 0) + 1)
  return [...count.keys()].sort((x, y) => TIER_ORDER.indexOf(tierOf(x).tier) - TIER_ORDER.indexOf(tierOf(y).tier) || count.get(y)! - count.get(x)! || x.localeCompare(y))
}

export const roleCsvRows = (user: Person, states: EnvRoleState[]) =>
  states.flatMap((e) => {
    const base = { User: user.email, Environment: e.envName, EnvironmentId: e.envId, Status: e.status, Disabled: e.disabled ? 'yes' : 'no', AccessMode: accessModeLabel(e.accessMode), BusinessUnit: e.businessUnit ?? '' }
    const roles = effectiveRoles(e)
    if (!roles.length) return [{ ...base, Role: '', Tier: '', Via: '', Team: '', Note: e.detail ?? '' }]
    return roles.map((r) => ({ ...base, Role: r.name, Tier: TIER_LABEL[tierOf(r.name).tier], Via: r.via, Team: r.team ?? '', Note: '' }))
  })

const one = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ') // names from the tenant must not break out of a comment line
const psq = (s: string) => `'${one(s).replace(/'/g, "''")}'`

/**
 * PowerShell for a change ticket. Grants use `pac admin assign-user` (Power Platform CLI);
 * removals use Microsoft.Xrm.Data.PowerShell because pac has no "remove role" command. Always starts in -WhatIf style (commented).
 */
export function rolesScript(kind: 'grant' | 'copy' | 'offboard', user: Person, states: EnvRoleState[], opts: { role?: string; from?: Person; fromStates?: EnvRoleState[] } = {}): string {
  const L = ['# Generated by Ownership Command Center – Security Roles', `# ${new Date().toISOString()}`, '# Review every line before running. Run in a PowerShell session signed in as a Power Platform admin.', '']
  if (kind === 'grant' || kind === 'copy') {
    L.push('# Requires the Power Platform CLI (pac): https://aka.ms/PowerPlatformCLI', 'pac auth create   # sign in once', '')
    const plan: { env: EnvRoleState; role: string }[] = []
    if (kind === 'grant' && opts.role) for (const e of states) plan.push({ env: e, role: opts.role })
    if (kind === 'copy' && opts.fromStates) {
      for (const src of opts.fromStates.filter((e) => e.status === 'ok')) {
        const have = new Set(effectiveRoles(states.find((x) => x.envId === src.envId) ?? { ...src, roles: [] }).map((r) => r.name))
        for (const r of effectiveRoles(src).filter((r) => r.via === 'direct' && !have.has(r.name))) plan.push({ env: src, role: r.name })
      }
      L.push(`# Copy direct roles of ${one(opts.from?.email ?? 'source user')} to ${one(user.email)} (team-inherited roles are not copied).`)
    }
    if (!plan.length) L.push('# Nothing to grant.')
    for (const p of plan) L.push(`pac admin assign-user --environment ${psq(p.env.envId)} --user ${psq(user.email)} --role ${psq(p.role)}   # ${one(p.env.envName)}`)
    return L.join('\n')
  }
  // offboard: remove every direct role. Team-inherited access is listed for manual follow-up.
  L.push('Install-Module Microsoft.Xrm.Data.PowerShell -Scope CurrentUser', '$WhatIf = $true   # set to $false to really remove the roles', '')
  for (const e of states.filter((x) => x.status === 'ok' && x.systemUserId)) {
    const direct = effectiveRoles(e).filter((r) => r.via === 'direct')
    const team = effectiveRoles(e).filter((r) => r.via === 'team')
    if (!direct.length && !team.length) continue
    L.push(`# ---- ${one(e.envName)} (${one(e.envId)})`)
    if (direct.length) {
      L.push(`$conn = Get-CrmConnection -InteractiveMode   # pick ${one(e.envName)}`)
      for (const r of direct) L.push(`if ($WhatIf) { Write-Host ${psq('Would remove ' + r.name)} } else { Remove-CrmSecurityRoleFromUser -conn $conn -UserId ${psq(e.systemUserId!)} -SecurityRoleId ${psq(r.id)} }`)
    }
    for (const r of team) L.push(`# Inherited from team '${one(r.team ?? '?')}': ${one(r.name)} – remove the user from that team in the admin center.`)
    L.push('')
  }
  return L.join('\n')
}

/** Admin center deep link to an environment's users page (where roles are managed by hand). */
export const adminUsersUrl = (envId: string) => `https://admin.powerplatform.microsoft.com/manage/environments/${encodeURIComponent(envId)}/users`
