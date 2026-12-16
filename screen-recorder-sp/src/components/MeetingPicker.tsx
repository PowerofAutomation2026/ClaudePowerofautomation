import { useEffect, useState } from 'react'
import type { MeetingInfo } from '../types'
import { useStore } from '../lib/store'
import { clearContext, contextStore } from '../lib/ui'
import { calendarAvailable, todaysMeetings } from '../services/cloud'
import { libraryStore } from '../services/library'
import { Icon } from './Icon'

const time = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }

/**
 * What the next recording is for. "Record for a meeting" lists today's calendar events through the Office 365
 * Outlook connector (the user's own connection) - it is hidden when that connector is not bound. A reply started
 * from the player shows up here as well.
 */
export function RecordFor() {
  const ctx = useStore(contextStore)
  const recs = useStore(libraryStore).items
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<{ loading: boolean; error: string; items: MeetingInfo[] | null }>({ loading: false, error: '', items: null })
  const parent = ctx.replyTo ? recs.find((r) => r.id === ctx.replyTo) : undefined
  const load = () => {
    setState({ loading: true, error: '', items: null })
    todaysMeetings().then((items) => setState({ loading: false, error: '', items }), (e) => setState({ loading: false, error: String((e as Error)?.message ?? e), items: null }))
  }
  useEffect(() => { if (open && !state.items && !state.loading && !state.error) load() })   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ctx.replyTo && !parent && recs.length) contextStore.set((c) => ({ ...c, replyTo: null })) }, [ctx.replyTo, parent, recs.length])
  if (!calendarAvailable && !parent) return null
  const pick = (m: MeetingInfo) => { contextStore.set((c) => ({ ...c, meeting: m })); setOpen(false) }
  return (
    <div className="card record-for" data-testid="record-for">
      {parent && <div className="rf-chip"><Icon name="reply" size={16} /><span className="grow">Replying to <b>{parent.title}</b> - the title, tags and collection are prefilled.</span><button className="link" onClick={() => contextStore.set((c) => ({ ...c, replyTo: null }))}>Cancel reply</button></div>}
      {calendarAvailable && (ctx.meeting ? (
        <div className="rf-chip"><Icon name="calendar" size={16} /><span className="grow">For <b>{ctx.meeting.subject}</b> ({time(ctx.meeting.start)}) - title, tag and {ctx.meeting.attendees.length} attendee{ctx.meeting.attendees.length === 1 ? '' : 's'} are prefilled.</span>
          <button className="link" onClick={() => setOpen(true)}>Change</button><button className="link" onClick={() => (parent ? contextStore.set((c) => ({ ...c, meeting: null })) : clearContext())}>Clear</button></div>
      ) : !open && <button className="btn" onClick={() => setOpen(true)}><Icon name="calendar" />Record for a meeting</button>)}
      {calendarAvailable && open && (
        <div className="rf-list">
          <div className="row between"><b>Today's meetings</b><button className="icon-btn sm" aria-label="Close the meeting list" onClick={() => setOpen(false)}><Icon name="x" size={14} /></button></div>
          {state.loading && <><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></>}
          {state.error && <p className="note err" role="alert"><Icon name="alert" size={15} /><span className="grow">Your calendar could not be read: {state.error}</span><button className="btn sm" onClick={load}>Try again</button></p>}
          {state.items && state.items.length === 0 && <p className="hint">No meetings in your calendar today.</p>}
          {state.items?.map((m, i) => (
            <button key={`${m.start}-${i}`} className="rf-meeting" onClick={() => pick(m)}>
              <span className="rf-time num">{time(m.start)}<small>{time(m.end)}</small></span>
              <span><b>{m.subject}</b><small>{m.attendees.length} attendee{m.attendees.length === 1 ? '' : 's'}{m.organizer ? ` · organised by ${m.organizer}` : ''}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
