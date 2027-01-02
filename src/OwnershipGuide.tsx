import { useState } from 'react'

/** What every function of the Ownership tab does, in plain words. */
export const GUIDE: [string, [string, string][]][] = [
  ['Find', [
    ['Scan', 'Type a person\'s email and press Scan. It lists every app, flow and Copilot Studio agent this person owns. It only reads.'],
    ['All environments', 'Choose one environment for a faster scan, or keep all of them.'],
    ['Scan report', 'Shows what could not be read, so you know if something may be missing from the list.'],
    ['Numbers and bars', 'Count the items per type and environment. "Stale" means not changed for 6 months. Click an environment to filter.'],
    ['Filters', 'Narrow the list by type, name, environment or state.'],
  ]],
  ['Transfer', [
    ['Transfer selected', 'Gives the ticked items to a new owner. Use it when somebody leaves or changes jobs.'],
    ['Transfer all', 'The same for everything in the list.'],
    ['Dry run', 'On by default. It shows what would happen and changes nothing. Turn it off only when you are sure.'],
    ['Replace owner or co-owner', 'Replace gives the item to the new person. Co-owner keeps the old owner too, and works for flows only.'],
    ['Undo last batch', 'Gives the items of the last transfer back to the old owner. Check them afterwards.'],
    ['Solutions', 'Picks all items of one solution together, so they move as a group.'],
  ]],
  ['Reports and help', [
    ['Report', 'Saves the list as CSV or PDF, for your manager or an audit.'],
    ['Schedules', 'Makes reports again and again and emails them. It runs only while this app is open.'],
    ['CSV and JSON', 'Download the list you see now.'],
    ['History', 'Shows every transfer made in this browser: who, what, when and the result.'],
    ['🩺 Diagnostics', 'Tests the connections. Open it first when something does not work.'],
    ['Ctrl K', 'Opens a search box for all commands, and switches Demo mode on or off.'],
  ]],
]
const KEY = 'occ.guide'
export function OwnershipGuide() {
  const [open] = useState(() => { try { return localStorage.getItem(KEY) !== 'closed' } catch { return true } })
  return <details className="card guide" open={open} onToggle={(e) => { try { localStorage.setItem(KEY, e.currentTarget.open ? 'open' : 'closed') } catch { /* ignore */ } }}>
    <summary>What each function does</summary>
    {GUIDE.map(([title, rows]) => <div key={title}><h3>{title}</h3><dl>{rows.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl></div>)}
  </details>
}
