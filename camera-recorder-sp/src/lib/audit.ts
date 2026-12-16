import type { AuditAction, AuditEntry } from '../types'
import { downloadBlob } from './format'
import { lsGet, lsSet, onScopeChange } from './scope'
import { createStore } from './store'

const MAX = 2000
let who = { id: '', label: 'Me' }
const mine = (a: AuditEntry[]) => a.filter((e) => !who.id || !e.userId || e.userId === who.id)
const load = (): AuditEntry[] => mine(lsGet<AuditEntry[]>('audit', []))

/** Only ever holds entries of the current user. */
export const auditStore = createStore<AuditEntry[]>(load())
export function setAuditUser(id: string, label: string) { who = { id, label }; auditStore.set(load()) }
onScopeChange(() => auditStore.set(load()))
const persist = () => lsSet('audit', auditStore.get())

/** Entries not yet written to SharePoint. Each flush becomes ONE new file (`_audit/<time>.json`) that is never rewritten. */
export const auditOutbox = {
  take: (): AuditEntry[] => lsGet<AuditEntry[]>('auditOutbox', []),
  drop: (n: number) => lsSet('auditOutbox', lsGet<AuditEntry[]>('auditOutbox', []).slice(n)),
}
const subs = new Set<() => void>()
export const onAudit = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export function audit(action: AuditAction, target: string, detail = '') {
  const entry: AuditEntry = { at: new Date().toISOString(), action, user: who.label, userId: who.id, target, detail }
  auditStore.set((a) => [entry, ...a].slice(0, MAX))
  persist()
  lsSet('auditOutbox', [...lsGet<AuditEntry[]>('auditOutbox', []), entry].slice(-500))
  subs.forEach((f) => f())
}

/** Merges entries loaded from SharePoint (other devices / earlier sessions) with what this session logged. */
export function mergeAudit(remote: AuditEntry[]) {
  const seen = new Set<string>()
  const all = [...auditStore.get(), ...mine(remote.filter((e) => e && typeof e.at === 'string'))]
    .filter((e) => { const k = `${e.at}|${e.action}|${e.target}`; if (seen.has(k)) return false; seen.add(k); return true })
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX)
  auditStore.set(all)
  persist()
}


const csvCell = (s: string) => {
  // Neutralise spreadsheet formulas and quote everything.
  const v = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${v.replace(/"/g, '""')}"`
}

export function exportAuditCsv() {
  const rows = [['Time (UTC)', 'Action', 'User', 'Recording', 'Detail'], ...auditStore.get().map((e) => [e.at, e.action, e.user, e.target, e.detail])]
  const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `screen-recorder-audit-${new Date().toISOString().slice(0, 10)}.csv`)
}
