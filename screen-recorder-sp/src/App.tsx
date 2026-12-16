import { useEffect, useMemo, useRef, useState } from 'react'
import type { Page } from './types'
import { exportAuditCsv } from './lib/audit'
import { devUser } from './lib/dev'
import { fmtDate, fmtDuration, initials } from './lib/format'
import { settingsStore } from './lib/settings'
import { useStore } from './lib/store'
import { confirmStore, contextStore, go, openOrgSetup, uiStore } from './lib/ui'
import { cloudAvailable } from './services/sp'
import { connectorProblem, spState, spSummary, useSpBroken } from './services/connector'
import { locationStore } from './services/location'
import { applyUser, resolveUser } from './services/identity'
import { displayUser, initLibrary, libraryStore, refreshLibrary, userStore } from './services/library'
import { popoutCommand, popoutStore, startPopout } from './services/popout'
import { addBookmark, canScreen, needsPopout, recorderStore, startRecording, stopRecording, togglePause } from './services/recorder'
import { toast } from './lib/toast'
import { Confetti, RELEASE, Tour, WhatsNew } from './components/Delight'
import { BrandLogo, BrandName } from './components/Brand'
import { brandStore } from './lib/brand'
import { Icon, type IconName } from './components/Icon'
import { ConfirmHost, Modal, Toasts } from './components/common'
import { PlayerModal } from './components/PlayerModal'
import { ShareSheet } from './components/ShareSheet'
import { Certificate } from './components/Certificate'
import { RequestDialog } from './components/RequestDialog'
import { Splash } from './components/Splash'
import { StorageWizard } from './components/StorageWizard'
import { loadOrgConfig, orgStore } from './services/orgconfig'
import { PlaylistPlayer } from './components/Playlists'
import { Dashboard } from './pages/Dashboard'
import { Diagnostics } from './pages/Diagnostics'
import { Library } from './pages/Library'
import { dismissSaved, RecordPage } from './pages/Record'
import { SettingsPage } from './pages/Settings'

const NAV: { key: Page; label: string; icon: IconName; sub: string }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'home', sub: 'Your recordings at a glance' },
  { key: 'record', label: 'Record', icon: 'record', sub: 'Your screen, saved to SharePoint' },
  { key: 'library', label: 'Library', icon: 'library', sub: 'Find, play, share and verify recordings' },
  { key: 'settings', label: 'Settings', icon: 'settings', sub: 'Storage & security' },
  { key: 'diagnostics', label: 'Diagnostics', icon: 'pulse', sub: 'Connectors, devices and logs' },
]
const SHORTCUTS: [string, string][] = [
  ['R', 'Start a recording / stop the running one'],
  ['P', 'Pause or resume'],
  ['B', 'Add a bookmark while recording'],
  ['Space  J K L  ← →  F', 'In the player: play/pause, seek, fullscreen'],
  ['Ctrl + K', 'Quick actions'],
  ['1 – 5', 'Dashboard, Record, Library, Settings, Diagnostics'],
  ['?', 'Show this list'],
  ['Esc', 'Close dialogs'],
]

const toggleTheme = () => settingsStore.set((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))
function recordKey() {
  const ph = recorderStore.get().phase
  if (ph === 'idle') { go('record'); dismissSaved(); if (!canScreen) return; if (needsPopout()) startPopout(); else void startRecording() }
  else if (ph === 'popout') { go('record'); if (popoutStore.get().phase === 'recording' || popoutStore.get().phase === 'paused') popoutCommand('stop') }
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
      ...(active ? [{ label: rec.phase === 'paused' ? 'Resume recording' : 'Pause recording', icon: (rec.phase === 'paused' ? 'play' : 'pause') as IconName, hint: 'P', run: () => togglePause() }] : []),
      ...NAV.map((n, i) => ({ label: `Go to ${n.label}`, icon: n.icon, hint: String(i + 1), run: () => go(n.key) })),
      { label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: theme === 'dark' ? 'sun' : 'moon', run: toggleTheme },
      ...(cloudAvailable ? [{ label: 'Refresh library from SharePoint', icon: 'refresh' as IconName, run: () => void refreshLibrary(true) }] : []),
      { label: 'Request a recording', icon: 'mail' as IconName, run: () => uiStore.set((s) => ({ ...s, requestOpen: true })) },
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
  const user = useStore(userStore)
  const pop = useStore(popoutStore)
  const brand = useStore(brandStore)
  const loc = useStore(locationStore)
  const [later, setLater] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const who = displayUser()

  // Who is signed in comes first: everything that is loaded afterwards is scoped to that person.
  useEffect(() => { void resolveUser().then(() => initLibrary()) }, [])
  // A recording request in the address opens the recorder.
  useEffect(() => { if (contextStore.get().request) go('record') }, [])
  useEffect(() => { if (loc.status === 'needed') setLater(false) }, [loc.status])
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }) }, [ui.page])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); uiStore.set((s) => ({ ...s, palette: !s.palette })); return }
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      const st = uiStore.get()
      if (typing || e.ctrlKey || e.metaKey || e.altKey || st.palette || st.shortcuts || st.openId || st.shareId || st.certId || st.requestOpen || st.playing || st.whatsNew || confirmStore.get() || document.querySelector('.tour, .whatsnew, .wizard, .splash')) return
      const k = e.key
      if (k === '?') { e.preventDefault(); uiStore.set((s) => ({ ...s, shortcuts: true })) }
      else if (k === 'r' || k === 'R') { e.preventDefault(); recordKey() }
      else if (k === 'p' || k === 'P') { const ph = recorderStore.get().phase; if (ph === 'recording' || ph === 'paused') { e.preventDefault(); togglePause() } else if (ph === 'popout') popoutCommand('pause') }
      else if (k === 'b' || k === 'B') { if (addBookmark() >= 0) { e.preventDefault(); toast('Bookmark added', 'ok', undefined, 1500) } }
      else if (/^[1-5]$/.test(k)) { e.preventDefault(); go(NAV[Number(k) - 1].key) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const nav = NAV.find((n) => n.key === ui.page)!
  // After an update: What's new first (once per user and version), then the tour (once per version, also for existing users).
  const spBroken = useSpBroken()
  const prob = useStore(connectorProblem)
  const [bannerMore, setBannerMore] = useState(false)
  const org = useStore(orgStore)
  // Central setup exists but is empty: an administrator sets it once for everyone; nobody chooses for themselves.
  const orgPending = cloudAvailable && !spBroken && user.resolved && !lib.loading && org.status === 'unconfigured' && loc.status === 'needed'
  const [orgLater, setOrgLater] = useState(false)
  const [orgBusy, setOrgBusy] = useState(false)
  useEffect(() => { if (orgPending && org.admin === true && !orgLater) openOrgSetup(true) }, [orgPending, org.admin, orgLater])
  const pendingScreen = orgPending && !orgLater && !ui.orgSetup && org.admin !== true
  const recheckOrg = async () => { setOrgBusy(true); try { const o = await loadOrgConfig(true, user.id, true); if (o.status === 'configured') { toast('Setup is finished - recordings are saved to SharePoint now.', 'ok'); setOrgLater(true) } else toast('Not set up yet. Ask your Power Platform administrator to open the app once.', 'info'); await initLibrary() } finally { setOrgBusy(false) } }
  const [orgNote, setOrgNote] = useState(() => { try { return localStorage.getItem('sr.orgNote') !== '1' } catch { return true } })
  const needWizard = cloudAvailable && !spBroken && org.status !== 'unconfigured' && org.status !== 'checking' && user.resolved && !lib.loading && (loc.status === 'needed' || loc.status === 'error')
  const wizard = needWizard && !later
  // The wizard stays open on its last step ("All set") although the location is ready by then.
  const [wizOpen, setWizOpen] = useState(false)
  useEffect(() => { if (wizard) setWizOpen(true) }, [wizard])
  const calm = user.resolved && !lib.loading && rec.phase === 'idle' && !ui.openId && !wizard && !wizOpen && !ui.orgSetup && !pendingScreen
  const newsDue = calm && settings.seenVersion !== RELEASE && ui.page === 'dashboard'
  const closeNews = (tour: boolean) => { settingsStore.set((s) => ({ ...s, seenVersion: RELEASE, ...(tour ? { tourVersion: '' } : {}) })); uiStore.set((s) => ({ ...s, whatsNew: false })); if (tour) go('dashboard') }
  const popLive = rec.phase === 'popout' && pop.stage === 'recording'
  const live = rec.phase === 'recording' || rec.phase === 'paused' || rec.phase === 'countdown' || rec.phase === 'starting' || rec.phase === 'region' || rec.phase === 'armed' || popLive
  const uploading = lib.items.some((r) => r.status === 'uploading')
  const modeLabel = spBroken ? 'SharePoint not usable' : lib.mode === 'cloud' ? (lib.syncing || uploading ? 'Saving…' : 'SharePoint') : lib.mode === 'setup' ? (org.status === 'unconfigured' ? 'Setup not finished' : 'Choose where to save') : lib.mode === 'offline' ? 'Offline' : lib.mode === 'error' ? 'SharePoint problem' : 'Local mode'
  const modeTitle = spBroken ? 'SharePoint is not usable in this app yet - recordings are kept on this device. See the notice below.' : lib.mode === 'cloud' ? `Recordings are saved to ${loc.loc ? `${loc.loc.siteTitle || loc.loc.site} > ${loc.loc.library}` : 'SharePoint'} as permanent records.${lib.lastSync ? ` Last synced ${fmtDate(lib.lastSync)}.` : ''}`
    : lib.mode === 'setup' ? 'No place to save has been chosen yet.'
    : lib.mode === 'offline' ? `SharePoint is not reachable - showing what is cached on this device. ${lib.cloudError}`
    : lib.mode === 'error' ? `SharePoint answered with an error - showing what is cached on this device. ${lib.cloudError}`
    : 'No SharePoint connection in this build - recordings are stored in this browser'
  const switchUser = (name: string) => {
    const id = name.toLowerCase().replace(/[^a-z0-9-]/g, '')
    if (!id || id === user.id) return
    try { const u = new URL(window.location.href); u.searchParams.set('user', id); window.history.replaceState(null, '', u) } catch { /* ignore */ }
    uiStore.set((s) => ({ ...s, openId: null }))
    applyUser({ id, upn: `${id}@contoso.example`, name: id.charAt(0).toUpperCase() + id.slice(1), source: 'dev user switcher' })
    void initLibrary()
  }

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <nav className="rail" aria-label="Main">
        <div className="brand"><BrandLogo /><BrandName /></div>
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
          {brand.packaged.footerText && <div className="brand-foot">{brand.packaged.footerText}</div>}
          <button className="build" onClick={() => uiStore.set((s) => ({ ...s, whatsNew: true }))} title="What's new in this version">{__BUILD__}</button>
        </div>
      </nav>

      <div className="content">
        <header className="topbar">
          <span className="top-brand"><BrandLogo kind="mark" size={30} /></span>
          <div className="top-title"><h1>{nav.label}</h1><p>{nav.sub}</p></div>
          <button className={`ver-badge${settings.seenVersion !== RELEASE ? ' fresh' : ''}`} onClick={() => uiStore.set((s) => ({ ...s, whatsNew: true }))} aria-label={`Version ${__VERSION__} - show what is new`} title="What's new in this version"><Icon name="gift" size={14} />v{RELEASE}<span>What's new</span></button>
          <div className="top-right">
            {live && (
              <button className={`rec-indicator${rec.phase === 'paused' ? ' paused' : ''}`} onClick={() => go('record')} aria-label="Recording in progress - open the recorder">
                <span className="rec-dot" />{rec.phase === 'paused' || (popLive && pop.phase === 'paused') ? 'Paused' : rec.phase === 'recording' || popLive ? 'Recording' : 'Starting'}<b>{fmtDuration(popLive ? pop.elapsedMs : rec.elapsedMs)}</b>
              </button>
            )}
            <button className={`pill mode-${lib.mode} as-btn`} title={modeTitle} aria-label={`Storage: ${modeLabel}. ${modeTitle} Open settings`} onClick={() => (orgPending ? (org.admin === true ? openOrgSetup(true) : setOrgLater(false)) : needWizard ? setLater(false) : go('settings'))} data-sync={modeLabel} data-testid="mode-pill">
              <Icon name={lib.mode === 'cloud' ? (lib.syncing || uploading ? 'refresh' : 'site') : lib.mode === 'local' ? 'device' : lib.mode === 'setup' ? 'site' : 'alert'} size={15} className={lib.syncing || uploading ? 'spin' : ''} />{modeLabel}
            </button>
            {import.meta.env.DEV && devUser && (
              <select className="input select sm dev-user" value={user.id} aria-label="Switch user (development only)" title="Development only: switch the signed-in user" onChange={(e) => switchUser(e.target.value)}>
                {[...new Set([user.id, 'alice', 'bob', 'carol'])].filter(Boolean).map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            )}
            <button className="search-btn" onClick={() => uiStore.set((s) => ({ ...s, palette: true }))} aria-label="Quick actions (Ctrl+K)"><Icon name="search" size={15} /><span>Quick actions</span><kbd>Ctrl K</kbd></button>
            <button className="icon-btn" onClick={toggleTheme} aria-label={settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title="Toggle theme"><Icon name={settings.theme === 'dark' ? 'sun' : 'moon'} /></button>
            <div className={`avatar${user.photo ? ' photo' : ''}`} title={`Signed in as ${who.name}${who.email ? ` (${who.email})` : ''}`} aria-label={`Signed in as ${who.name}`} role="img" data-user={user.id}>{user.photo ? <img src={user.photo} alt="" /> : initials(who.name)}</div>
          </div>
        </header>
        {cloudAvailable && !spBroken && org.status === 'unavailable' && orgNote && (
          <div className="sp-banner info" role="status" data-testid="org-banner">
            <Icon name="info" size={20} />
            <div>
              <b>Central setup is not available in this deployment</b>
              <p>The organisation-wide setting could not be read ({org.detail}). Each person chooses where recordings are saved instead. To set the site once for everyone, run <code>Deploy.cmd</code> again - it adds the Dataverse environment-variable tables to the app.</p>
            </div>
            <div className="sp-banner-actions"><button className="btn sm" data-testid="org-banner-hide" onClick={() => { setOrgNote(false); try { localStorage.setItem('sr.orgNote', '1') } catch { /* ignore */ } }}>Hide</button></div>
          </div>
        )}
        {spBroken && (
          <div className="sp-banner" role="alert" data-testid="sp-banner" data-state={spState === 'missing' ? 'missing' : 'unusable'}>
            <Icon name="alert" size={20} />
            <div>
              <b>{spState === 'missing' ? 'SharePoint is not connected to this app' : 'SharePoint is connected but its actions were not added to this app'}</b>
              <p>You can still record: recordings are kept in this browser on this device and can be saved to SharePoint once this is fixed. This is not Local mode - the app was deployed without a usable SharePoint data source.</p>
              {bannerMore && (
                <div className="sp-fix" data-testid="sp-fix">
                  <p><b>How to fix</b> (on the PC the app was deployed from):</p>
                  <ol>
                    <li>Run <code>Deploy.cmd</code> again. When it asks for a SharePoint site, paste the address of any site you can open (for example <code>https://yourtenant.sharepoint.com/sites/YourTeam</code>). The site is only used to attach SharePoint together with its actions; you still choose where recordings go inside the app.</li>
                    <li>Or, in the app folder, run <code>pac code add-data-source -a shared_sharepointonline -c &lt;connection id&gt; -d &lt;site url&gt; -t Documents</code> (or <code>npx power-apps add-data-source</code>), then <code>npm run build</code> and <code>pac code push</code>.</li>
                    <li>Open the app again. If this notice is still there, open Diagnostics, press <b>Copy diagnostics</b> and send it to the app owner.</li>
                  </ol>
                  <p className="mono dim">{prob.detail || `State: ${spSummary().state}.`} Data-source names tried: {spSummary().candidates.join(', ') || 'none'}.</p>
                </div>
              )}
            </div>
            <div className="sp-banner-actions">
              <button className="btn sm" onClick={() => setBannerMore((v) => !v)} aria-expanded={bannerMore} data-testid="sp-banner-more">{bannerMore ? 'Hide' : 'How to fix'}</button>
              <button className="btn sm" onClick={() => go('diagnostics')}>Diagnostics</button>
            </div>
          </div>
        )}
        <main id="main" ref={mainRef} tabIndex={-1}>
          {ui.page === 'dashboard' && <Dashboard />}
          {ui.page === 'record' && <RecordPage />}
          {ui.page === 'library' && <Library />}
          {ui.page === 'settings' && <SettingsPage />}
          {ui.page === 'diagnostics' && <Diagnostics />}
        </main>
      </div>

      {ui.openId && <PlayerModal key={ui.openId} id={ui.openId} />}
      {ui.playing && <PlaylistPlayer />}
      {ui.shareId && <ShareSheet key={ui.shareId} id={ui.shareId} />}
      {ui.certId && <Certificate key={ui.certId} id={ui.certId} />}
      {ui.requestOpen && <RequestDialog />}
      {ui.orgSetup && <StorageWizard org onLater={() => { openOrgSetup(false); setOrgLater(true) }} onDone={() => { openOrgSetup(false); setOrgLater(true) }} />}
      {pendingScreen && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pend-title" data-testid="setup-pending">
          <div className="wizard card">
            <div className="wiz-head"><BrandLogo size={36} /><div><span className="ver-chip">One-time setup</span><h2 id="pend-title">Setup not finished</h2></div></div>
            <div className="wiz-body">
              <p className="lead">This app has not been told yet where recordings are saved. <b>Ask your Power Platform administrator to open the app once</b> - they choose the SharePoint site, and it then works for everyone.</p>
              <ul className="wiz-points">
                <li><Icon name="record" size={18} /><span><b>You can record right now.</b> Recordings are kept on this device.</span></li>
                <li><Icon name="up" size={18} /><span><b>Nothing is lost.</b> They are uploaded to SharePoint automatically once the setup is done.</span></li>
              </ul>
              <div className="row between wrap gap6">
                <button className="link" data-testid="pend-admin" onClick={() => openOrgSetup(true)}>I am an administrator - set it up now</button>
                <span className="row gap6">
                  <button className="btn" disabled={orgBusy} data-testid="pend-check" onClick={() => void recheckOrg()}><Icon name="refresh" size={15} className={orgBusy ? 'spin' : ''} />Check again</button>
                  <button className="btn primary xl" autoFocus data-testid="pend-ok" onClick={() => setOrgLater(true)}>Record anyway</button>
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
      {(wizard || wizOpen) && !ui.orgSetup && <StorageWizard onLater={() => { setLater(true); setWizOpen(false) }} onDone={() => setWizOpen(false)} />}
      {ui.palette && <Palette onClose={() => uiStore.set((s) => ({ ...s, palette: false }))} />}
      {ui.shortcuts && (
        <Modal title="Keyboard shortcuts" onClose={() => uiStore.set((s) => ({ ...s, shortcuts: false }))} labelId="sc-title">
          <dl className="shortcuts">{SHORTCUTS.map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl>
        </Modal>
      )}
      {(newsDue || ui.whatsNew) ? <WhatsNew onClose={closeNews} /> : calm && ui.page === 'dashboard' && <Tour />}
      <Confetti />
      <Splash ready={user.resolved && !lib.loading} status={!user.resolved ? 'Signing you in…' : loc.status === 'checking' ? 'Finding where your recordings are saved…' : 'Loading your recordings…'} />
      <ConfirmHost />
      <Toasts />
    </div>
  )
}
