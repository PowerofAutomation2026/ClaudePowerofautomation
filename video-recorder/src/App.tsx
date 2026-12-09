import { useEffect, useMemo, useRef, useState } from 'react'
import type { Page } from './types'
import { exportAuditCsv } from './lib/audit'
import { fmtDuration, initials } from './lib/format'
import { settingsStore } from './lib/settings'
import { useStore } from './lib/store'
import { confirmStore, go, uiStore } from './lib/ui'
import { cloudAvailable } from './services/cloud'
import { displayUser, initLibrary, libraryStore, refreshLibrary, userStore } from './services/library'
import { recorderStore, startRecording, stopRecording, togglePause } from './services/recorder'
import { Icon, type IconName } from './components/Icon'
import { ConfirmHost, Modal, Toasts } from './components/common'
import { PlayerModal } from './components/PlayerModal'
import { Dashboard } from './pages/Dashboard'
import { Diagnostics } from './pages/Diagnostics'
import { Library } from './pages/Library'
import { RecordPage } from './pages/Record'
import { SettingsPage } from './pages/Settings'

const NAV: { key: Page; label: string; icon: IconName; sub: string }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'home', sub: 'Your recordings at a glance' },
  { key: 'record', label: 'Record', icon: 'record', sub: 'Camera, screen, or both' },
  { key: 'library', label: 'Library', icon: 'library', sub: 'Find, play, share and manage recordings' },
  { key: 'settings', label: 'Settings', icon: 'settings', sub: 'Security & storage' },
  { key: 'diagnostics', label: 'Diagnostics', icon: 'pulse', sub: 'Connectors, devices and logs' },
]
const SHORTCUTS: [string, string][] = [
  ['R', 'Start a recording / stop the running one'],
  ['P', 'Pause or resume'],
  ['Ctrl + K', 'Quick actions'],
  ['1 – 5', 'Dashboard, Record, Library, Settings, Diagnostics'],
  ['?', 'Show this list'],
  ['Esc', 'Close dialogs'],
]

const toggleTheme = () => settingsStore.set((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))
function recordKey() {
  const ph = recorderStore.get().phase
  if (ph === 'idle') { go('record'); void startRecording() }
  else if (ph === 'recording' || ph === 'paused') void stopRecording()
  else go('record')
}

function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const rec = useStore(recorderStore)
  const theme = useStore(settingsStore).theme
  const actions = useMemo(() => {
    const active = rec.phase === 'recording' || rec.phase === 'paused'
    const a: { label: string; icon: IconName; hint?: string; run: () => void }[] = [
      active ? { label: 'Stop recording', icon: 'stop', hint: 'R', run: () => void stopRecording() } : { label: 'New recording', icon: 'record', hint: 'R', run: () => go('record') },
      ...(active ? [{ label: rec.phase === 'paused' ? 'Resume recording' : 'Pause recording', icon: (rec.phase === 'paused' ? 'play' : 'pause') as IconName, hint: 'P', run: togglePause }] : []),
      ...NAV.map((n, i) => ({ label: `Go to ${n.label}`, icon: n.icon, hint: String(i + 1), run: () => go(n.key) })),
      { label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: theme === 'dark' ? 'sun' : 'moon', run: toggleTheme },
      ...(cloudAvailable ? [{ label: 'Refresh library from OneDrive', icon: 'refresh' as IconName, run: () => void refreshLibrary(true) }] : []),
      { label: 'Export audit log (CSV)', icon: 'download', run: exportAuditCsv },
      { label: 'Keyboard shortcuts', icon: 'keyboard', hint: '?', run: () => uiStore.set((s) => ({ ...s, shortcuts: true })) },
    ]
    const needle = q.trim().toLowerCase()
    return needle ? a.filter((x) => x.label.toLowerCase().includes(needle)) : a
  }, [q, rec.phase, theme])
  const pick = (i: number) => { const a = actions[i]; if (!a) return; onClose(); a.run() }
  const cur = Math.min(idx, Math.max(0, actions.length - 1))
  return (
    <div className="overlay top" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Quick actions">
        <div className="search big">
          <Icon name="search" />
          <input autoFocus value={q} placeholder="Type an action…" aria-label="Search actions" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={actions[cur] ? `pa-${cur}` : undefined}
            onChange={(e) => { setQ(e.target.value); setIdx(0) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((cur + 1) % Math.max(1, actions.length)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((cur - 1 + actions.length) % Math.max(1, actions.length)) }
              else if (e.key === 'Enter') { e.preventDefault(); pick(cur) }
              else if (e.key === 'Escape') { e.preventDefault(); onClose() }
            }} />
          <kbd>Esc</kbd>
        </div>
        <ul id="palette-list" role="listbox" aria-label="Actions">
          {actions.map((a, i) => (
            <li key={a.label} id={`pa-${i}`} role="option" aria-selected={i === cur} className={i === cur ? 'on' : ''} onMouseEnter={() => setIdx(i)} onClick={() => pick(i)}>
              <Icon name={a.icon} /><span>{a.label}</span>{a.hint && <kbd>{a.hint}</kbd>}
            </li>
          ))}
          {!actions.length && <li className="none">No matching action</li>}
        </ul>
      </div>
    </div>
  )
}

export default function App() {
  const ui = useStore(uiStore)
  const lib = useStore(libraryStore)
  const rec = useStore(recorderStore)
  const settings = useStore(settingsStore)
  useStore(userStore)
  const mainRef = useRef<HTMLElement>(null)
  const who = displayUser()

  useEffect(() => { void initLibrary() }, [])
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }) }, [ui.page])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); uiStore.set((s) => ({ ...s, palette: !s.palette })); return }
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      const st = uiStore.get()
      if (typing || e.ctrlKey || e.metaKey || e.altKey || st.palette || st.shortcuts || st.openId || confirmStore.get()) return
      const k = e.key
      if (k === '?') { e.preventDefault(); uiStore.set((s) => ({ ...s, shortcuts: true })) }
      else if (k === 'r' || k === 'R') { e.preventDefault(); recordKey() }
      else if (k === 'p' || k === 'P') { const ph = recorderStore.get().phase; if (ph === 'recording' || ph === 'paused') { e.preventDefault(); togglePause() } }
      else if (/^[1-5]$/.test(k)) { e.preventDefault(); go(NAV[Number(k) - 1].key) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const nav = NAV.find((n) => n.key === ui.page)!
  const live = rec.phase === 'recording' || rec.phase === 'paused' || rec.phase === 'countdown' || rec.phase === 'starting'
  const modeLabel = lib.mode === 'cloud' ? 'OneDrive' : lib.mode === 'offline' ? 'Offline' : 'Local mode'
  const modeTitle = lib.mode === 'cloud' ? 'Recordings are saved to your OneDrive for Business' : lib.mode === 'offline' ? `OneDrive is not reachable - recordings stay on this device. ${lib.cloudError}` : 'No cloud connection in this build - recordings are stored in this browser'

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <nav className="rail" aria-label="Main">
        <div className="brand"><span className="brand-mark"><span /></span><span className="brand-name">Video Recorder</span></div>
        <ul>
          {NAV.map((n, i) => (
            <li key={n.key}>
              <button className={`nav${ui.page === n.key ? ' on' : ''}`} aria-current={ui.page === n.key ? 'page' : undefined} onClick={() => go(n.key)} title={`${n.label} (${i + 1})`}>
                <Icon name={n.icon} size={20} /><span>{n.label}</span>
                {n.key === 'record' && live && <i className="rec-dot" aria-label="Recording in progress" />}
              </button>
            </li>
          ))}
        </ul>
        <div className="rail-foot">
          <button className="nav" onClick={() => uiStore.set((s) => ({ ...s, shortcuts: true }))}><Icon name="keyboard" size={20} /><span>Shortcuts</span></button>
          <div className="build">{__BUILD__}</div>
        </div>
      </nav>

      <div className="content">
        <header className="topbar">
          <div className="top-title"><h1>{nav.label}</h1><p>{nav.sub}</p></div>
          <div className="top-right">
            {live && (
              <button className={`rec-indicator${rec.phase === 'paused' ? ' paused' : ''}`} onClick={() => go('record')} aria-label="Recording in progress - open the recorder">
                <span className="rec-dot" />{rec.phase === 'paused' ? 'Paused' : rec.phase === 'recording' ? 'Recording' : 'Starting'}<b>{fmtDuration(rec.elapsedMs)}</b>
              </button>
            )}
            <button className={`pill mode-${lib.mode} as-btn`} title={modeTitle} aria-label={`Storage: ${modeLabel}. Open settings`} onClick={() => go('settings')}>
              <Icon name={lib.mode === 'cloud' ? 'cloud' : lib.mode === 'offline' ? 'alert' : 'device'} size={15} className={lib.syncing ? 'pulse' : ''} />{modeLabel}
            </button>
            <button className="search-btn" onClick={() => uiStore.set((s) => ({ ...s, palette: true }))} aria-label="Quick actions (Ctrl+K)"><Icon name="search" size={15} /><span>Quick actions</span><kbd>Ctrl K</kbd></button>
            <button className="icon-btn" onClick={toggleTheme} aria-label={settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title="Toggle theme"><Icon name={settings.theme === 'dark' ? 'sun' : 'moon'} /></button>
            <div className="avatar" title={who.email ? `${who.name} · ${who.email}` : who.name} aria-label={`Signed in as ${who.name}`} role="img">{initials(who.name)}</div>
          </div>
        </header>
        <main id="main" ref={mainRef} tabIndex={-1}>
          {ui.page === 'dashboard' && <Dashboard />}
          {ui.page === 'record' && <RecordPage />}
          {ui.page === 'library' && <Library />}
          {ui.page === 'settings' && <SettingsPage />}
          {ui.page === 'diagnostics' && <Diagnostics />}
        </main>
      </div>

      {ui.openId && <PlayerModal key={ui.openId} id={ui.openId} />}
      {ui.palette && <Palette onClose={() => uiStore.set((s) => ({ ...s, palette: false }))} />}
      {ui.shortcuts && (
        <Modal title="Keyboard shortcuts" onClose={() => uiStore.set((s) => ({ ...s, shortcuts: false }))} labelId="sc-title">
          <dl className="shortcuts">{SHORTCUTS.map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl>
        </Modal>
      )}
      <ConfirmHost />
      <Toasts />
    </div>
  )
}
