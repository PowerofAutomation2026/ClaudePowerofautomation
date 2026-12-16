import { useMemo } from 'react'
import type { Bookmark, TranscriptLine } from '../types'
import { fmtDuration } from '../lib/format'
import { suggest } from '../lib/smart'
import { Icon } from './Icon'

/** One-click title, tag and chapter suggestions from the transcript (computed on the device, see lib/smart.ts). */
export function SmartSuggest({ transcript, durationMs, title, tags, bookmarks, onTitle, onTag, onChapters }: {
  transcript: TranscriptLine[] | undefined; durationMs: number; title: string; tags: string[]; bookmarks: Bookmark[]
  onTitle: (t: string) => void; onTag: (t: string) => void; onChapters: (c: Bookmark[]) => void
}) {
  const s = useMemo(() => suggest(transcript ?? [], durationMs, tags), [transcript, durationMs, tags])
  const titles = s.titles.filter((t) => t !== title)
  const newChapters = s.chapters.filter((c) => !bookmarks.some((b) => b.label === c.label))
  if (!titles.length && !s.tags.length && !newChapters.length) return null
  return (
    <div className="smart" data-testid="smart">
      <div className="smart-head"><Icon name="sparkle" size={15} /><b>Suggestions from what was said</b><span className="hint">worked out on this device</span></div>
      {titles.length > 0 && <div className="smart-row"><span className="label">Title</span><div className="smart-chips">{titles.map((t) => <button type="button" key={t} className="chip ghost smart-title" onClick={() => onTitle(t)}>{t}</button>)}</div></div>}
      {s.tags.length > 0 && <div className="smart-row"><span className="label">Tags</span><div className="smart-chips">{s.tags.map((t) => <button type="button" key={t} className="chip ghost smart-tag" onClick={() => onTag(t)}>+ {t}</button>)}
        {s.tags.length > 1 && <button type="button" className="link" onClick={() => s.tags.forEach(onTag)}>Add all</button>}</div></div>}
      {newChapters.length > 0 && <div className="smart-row"><span className="label">Chapters</span><div className="smart-chips">{newChapters.map((c) => <span key={c.t} className="chip mini"><span className="num">{fmtDuration(c.t)}</span> {c.label}</span>)}
        <button type="button" className="link smart-chapters" onClick={() => onChapters(newChapters)}>Add as bookmarks</button></div></div>}
    </div>
  )
}
