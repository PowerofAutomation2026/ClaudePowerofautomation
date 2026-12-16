/**
 * First-run helper: "Where should recordings be saved?" - three small steps, no SharePoint knowledge needed.
 *   1. what this is about (and prepared libraries that were found)
 *   2. pick the SharePoint site (search, recent sites, or paste its address)
 *   3. use an existing library or let the app create "Camera Recordings"
 */
import { useEffect, useMemo, useState } from 'react'
import { cleanSiteUrl } from '../lib/spUrl'
import { useStore } from '../lib/store'
import { initLibrary, userStore } from '../services/library'
import { chooseLocation, chooseOrgLocation, libraryName, locationStore, recentSites, suggestedSite, type Location } from '../services/location'
import { ENV_VARS, OrgPermissionError, orgStore } from '../services/orgconfig'
import * as sp from '../services/sp'
import { BrandLogo } from './Brand'
import { Icon } from './Icon'

const errText = (e: unknown) => String((e as Error)?.message ?? e)
const explain = (e: unknown) => (e instanceof OrgPermissionError
  ? `Your account may not save the setting for everyone (this needs the System Administrator or System Customizer role in this environment). Ask your Power Platform administrator to open the app once. Details: ${errText(e).slice(0, 160)}`
  : errText(e))

/** `org`: the one-time ADMIN setup - the choice is stored for everyone (Dataverse environment variables). */
export function StorageWizard({ onLater, onDone, org = false }: { onLater: () => void; onDone: () => void; org?: boolean }) {
  const orgState = useStore(orgStore)
  const presetLibrary = libraryName()
  const changing = org && orgState.status === 'configured'
  const [label, setLabel] = useState(org ? orgState.cfg?.label ?? '' : '')
  const loc = useStore(locationStore)
  const user = useStore(userStore)
  const who = user.upn || user.name || user.id
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [sites, setSites] = useState<{ loading: boolean; error: string; items: sp.Site[] }>({ loading: false, error: '', items: [] })
  const [q, setQ] = useState(org ? (changing ? orgState.cfg?.site ?? '' : suggestedSite) : '')
  const [site, setSite] = useState<sp.Site | null>(null)
  const [libs, setLibs] = useState<{ loading: boolean; error: string; items: sp.Library[] }>({ loading: false, error: '', items: [] })
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [done, setDone] = useState<Location | null>(null)
  const recent = useMemo(() => recentSites(), [])

  const loadSites = () => {
    setSites({ loading: true, error: '', items: [] })
    sp.listSites().then((items) => setSites({ loading: false, error: '', items }), (e) => setSites({ loading: false, error: errText(e), items: [] }))
  }
  useEffect(() => { if (step === 2 && !sites.items.length && !sites.loading && !sites.error) loadSites() }, [step])   // eslint-disable-line react-hooks/exhaustive-deps
  const openSite = (s: sp.Site) => {
    setSite(s); setStep(3); setProblem(''); setPick('')
    setLibs({ loading: true, error: '', items: [] })
    sp.listLibraries(s.url).then((items) => {
      setLibs({ loading: false, error: '', items })
      const ready = items.find((l) => l.title.toLowerCase() === presetLibrary.toLowerCase())
      if (ready) setPick(ready.path)
    }, (e) => setLibs({ loading: false, error: errText(e), items: [] }))
  }
  const finish = async (s: sp.Site, lib: sp.Library) => {
    const l = org ? await chooseOrgLocation(s, lib, label.trim(), who) : await chooseLocation(s, lib, who)
    setDone(l); setStep(4)
  }
  const useExisting = async () => {
    const lib = libs.items.find((l) => l.path === pick)
    if (!site || !lib) return
    setBusy('use'); setProblem('')
    try { await finish(site, lib) } catch (e) { setProblem(explain(e)) } finally { setBusy('') }
  }
  const create = async () => {
    if (!site) return
    setBusy('create'); setProblem('')
    try { await finish(site, await sp.createLibrary(site.url, presetLibrary)) }
    catch (e) { setProblem(explain(e)) } finally { setBusy('') }
  }
  const useFound = async (f: Location) => {
    setBusy(f.site); setProblem('')
    try { await finish({ url: f.site, title: f.siteTitle }, { title: f.library, path: f.libraryPath, id: f.libraryId }) } catch (e) { setProblem(errText(e)) } finally { setBusy('') }
  }
  const pasted = cleanSiteUrl(q)
  const needle = q.trim().toLowerCase()
  const shown = sites.items.filter((s) => !needle || s.title.toLowerCase().includes(needle) || s.url.toLowerCase().includes(needle))
  const hasReady = libs.items.some((l) => l.title.toLowerCase() === presetLibrary.toLowerCase())

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="wiz-title" data-testid="wizard" data-org={org ? '1' : undefined}>
      <div className="wizard card">
        <div className="wiz-head">
          <BrandLogo size={36} />
          <div><span className="ver-chip">Step {Math.min(step, 3)} of 3</span><h2 id="wiz-title">{step === 4 ? 'All set' : org ? (changing ? 'Change where everyone\'s recordings are saved' : 'Admin setup: where should recordings be saved?') : 'Where should recordings be saved?'}</h2></div>
          <div className="wiz-dots" aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} className={n <= Math.min(step, 3) ? 'on' : ''} />)}</div>
        </div>

        {step === 1 && (
          <div className="wiz-body">
            {org
              ? <p className="lead" data-testid="wiz-admin-lead"><b>One-time setup for the whole organisation.</b> Choose the SharePoint site once - it is then used for <b>every user</b> of this app, and nobody is asked again.{changing && orgState.cfg ? <> Currently: <b>{orgState.cfg.site}</b> › {orgState.cfg.library}. Recordings that are already saved stay where they are.</> : ''}</p>
              : <p className="lead">Your recordings are kept in a SharePoint library, so they are safe, backed up and easy to share. You only choose this once.</p>}
            {org && <p className="note"><Icon name="info" size={15} /><span>The setting is stored in this environment as the environment variable <code>{ENV_VARS.site}</code>{orgState.definitions.includes(ENV_VARS.site) ? '' : ' (it does not exist yet - this setup creates it; add it to your solution afterwards so that it travels with the app)'}. You need the System Administrator or System Customizer role.</span></p>}
            {loc.status === 'error' && <p className="note err" role="alert"><Icon name="alert" size={15} />{loc.error}</p>}
            {loc.found.length > 0 && (
              <div className="wiz-found">
                <b>We found libraries that are already prepared for recordings:</b>
                {loc.found.map((f) => (
                  <button key={f.site} className="wiz-row" disabled={!!busy} onClick={() => void useFound(f)} data-testid="wiz-found"><Icon name="site" size={20} /><span><b>{f.siteTitle || f.site}</b><small>{f.site} › {f.library}</small></span><span className="btn sm primary">{busy === f.site ? 'Saving…' : 'Use this'}</span></button>
                ))}
              </div>
            )}
            <ul className="wiz-points">
              <li><Icon name="users" size={18} /><span><b>Your own folder.</b> Everyone records into their own folder of the library.</span></li>
              <li><Icon name="lock" size={18} /><span><b>Permanent records.</b> Saved recordings can't be changed or deleted from the app.</span></li>
              <li><Icon name="shield" size={18} /><span><b>Your own sign-in.</b> The app uses your SharePoint access - never a shared account.</span></li>
            </ul>
            <div className="row between">
              <button className="btn" onClick={onLater} data-testid="wiz-later">Not now</button>
              <button className="btn primary xl" autoFocus onClick={() => setStep(2)} data-testid="wiz-next">{loc.found.length ? 'Choose another site' : 'Choose a SharePoint site'}<Icon name="skip" size={15} /></button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="wiz-body">
            <p className="lead">{org ? 'Pick the SharePoint site that will hold everyone\'s recordings, or paste its address.' : 'Pick the SharePoint site of your team. Not sure? Ask the person who gave you this app.'}</p>
            <div className="search"><Icon name="search" /><input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, or paste the site address (https://…)" aria-label="Search sites" data-testid="wiz-search" /></div>
            {pasted && !shown.some((s) => s.url.toLowerCase() === pasted.toLowerCase()) && (
              <button className="wiz-row" onClick={() => openSite({ url: pasted, title: pasted.split('/').pop() || pasted })} data-testid="wiz-pasted"><Icon name="link" size={20} /><span><b>Use this address</b><small>{pasted}</small></span><Icon name="skip" size={15} /></button>
            )}
            {recent.length > 0 && !needle && <>
              <span className="label">Recently used</span>
              {recent.map((s) => <button key={`r-${s.url}`} className="wiz-row" onClick={() => openSite(s)}><Icon name="clock" size={20} /><span><b>{s.title || s.url}</b><small>{s.url}</small></span><Icon name="skip" size={15} /></button>)}
            </>}
            <span className="label">{needle ? 'Matching sites' : 'Your sites'}</span>
            <div className="wiz-list" data-testid="wiz-sites">
              {sites.loading && <><div className="sk-line skeleton" /><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></>}
              {sites.error && <p className="note err" role="alert"><Icon name="alert" size={15} /><span className="grow">The list of sites could not be read: {sites.error} You can still paste the site address above.</span><button className="btn sm" onClick={loadSites}>Try again</button></p>}
              {shown.map((s) => <button key={s.url} className="wiz-row" onClick={() => openSite(s)} data-site={s.url}><Icon name="site" size={20} /><span><b>{s.title || s.url}</b><small>{s.url}</small></span><Icon name="skip" size={15} /></button>)}
              {!sites.loading && !sites.error && !shown.length && <p className="hint">No site matches. Paste the full address of the site (it starts with https://).</p>}
            </div>
            <div className="row between"><button className="btn" onClick={() => setStep(1)}>Back</button><button className="btn" onClick={onLater}>Not now</button></div>
          </div>
        )}

        {step === 3 && site && (
          <div className="wiz-body">
            <p className="lead">Recordings will go to <b>{site.title || site.url}</b>. Choose the library:</p>
            {org && (
              <div className="field">
                <label htmlFor="wiz-label">Retention label <span className="hint">(optional)</span></label>
                <input id="wiz-label" className="input" value={label} maxLength={120} placeholder="Name of a published Purview retention label, e.g. Record 7 years" onChange={(e) => setLabel(e.target.value)} data-testid="wiz-label" />
              </div>
            )}
            {!hasReady && (
              <button className="wiz-create" disabled={!!busy || libs.loading} onClick={() => void create()} data-testid="wiz-create">
                <span className="wiz-create-ic"><Icon name="plus" size={22} /></span>
                <span><b>{busy === 'create' ? 'Creating the library…' : `Create a "${presetLibrary}" library for me`}</b><small>Recommended. One click - needs owner rights on this site.</small></span>
              </button>
            )}
            {problem && <div className="note err" role="alert" data-testid="wiz-problem"><Icon name="alert" size={15} /><span>{problem}</span></div>}
            <span className="label">{hasReady ? 'Ready to use' : 'Or use an existing library'}</span>
            <div className="wiz-list" role="radiogroup" aria-label="Libraries" data-testid="wiz-libs">
              {libs.loading && <><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></>}
              {libs.error && <p className="note err" role="alert"><Icon name="alert" size={15} />The libraries of this site could not be read: {libs.error}</p>}
              {libs.items.map((l) => (
                <button key={l.path} role="radio" aria-checked={pick === l.path} className={`wiz-row${pick === l.path ? ' on' : ''}`} onClick={() => setPick(l.path)} data-lib={l.title}><Icon name="folder" size={20} /><span><b>{l.title}</b><small>{l.path}{l.title.toLowerCase() === presetLibrary.toLowerCase() ? ' · made for recordings' : ''}</small></span>{pick === l.path && <Icon name="check" size={16} />}</button>
              ))}
              {!libs.loading && !libs.error && !libs.items.length && <p className="hint">This site has no document library you can use.</p>}
            </div>
            <div className="row between">
              <button className="btn" onClick={() => { setStep(2); setProblem('') }}>Back</button>
              <button className="btn primary xl" disabled={!pick || !!busy} onClick={() => void useExisting()} data-testid="wiz-use">{busy === 'use' ? 'Saving…' : org ? 'Save for everyone' : 'Save recordings here'}</button>
            </div>
          </div>
        )}

        {step === 4 && done && (
          <div className="wiz-body center-text">
            <div className="saved-check" aria-hidden="true"><Icon name="check" size={46} /></div>
            <p className="lead">Recordings are saved to <b>{done.siteTitle || done.site}</b> › <b>{done.library}</b>.<br />{org ? 'This now applies to every user of the app. Nobody else is asked. You can change it in Settings › Storage › Admin.' : 'You can change this later in Settings › Storage.'}</p>
            <div className="row center"><button className="btn primary xl" autoFocus data-testid="wiz-done" onClick={() => { onDone(); void initLibrary() }}>{org ? 'Done' : 'Start recording'}</button></div>
          </div>
        )}
      </div>
    </div>
  )
}
