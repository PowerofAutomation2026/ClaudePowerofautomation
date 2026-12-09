import type { AuditAction, AuditEntry } from '../types'
import { createStore } from './store'
import { downloadBlob } from './format'

const KEY = 'vr.audit.v1'
const MAX = 2000

function load(): AuditEntry[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as AuditEntry[] } catch { return [] } }
export const auditStore = createStore<AuditEntry[]>(load())
let currentUser = 'Me'
export const setAuditUser = (u: string) => { currentUser = u }

export function audit(action: AuditAction, target: string, detail = '') {
  const entry: AuditEntry = { at: new Date().toISOString(), action, user: currentUser, target, detail }
  auditStore.set((a) => [entry, ...a].slice(0, MAX))
  try { localStorage.setItem(KEY, JSON.stringify(auditStore.get())) } catch { /* storage full / blocked */ }
}

export function clearAudit() {
  auditStore.set([])
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}

const csvCell = (s: string) => {
  // Neutralise spreadsheet formulas and quote everything.
  const v = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${v.replace(/"/g, '""')}"`
}

export function exportAuditCsv() {
  const rows = [['Time (UTC)', 'Action', 'User', 'Recording', 'Detail'], ...auditStore.get().map((e) => [e.at, e.action, e.user, e.target, e.detail])]
  const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `video-recorder-audit-${new Date().toISOString().slice(0, 10)}.csv`)
}
