import { useMemo } from 'react'
import { CATEGORIES, type Category, type Sharing } from '../types'
import { libraryStore } from '../services/library'
import { useStore } from '../lib/store'
import { Icon } from './Icon'
import { TagInput } from './common'

export interface MetaValues { title: string; description: string; tags: string[]; category: Category; sharing: Sharing; collection: string }

export function MetaForm({ value, onChange, idPrefix }: { value: MetaValues; onChange: (v: MetaValues) => void; idPrefix: string }) {
  const lib = useStore(libraryStore)
  const known = useMemo(() => {
    const count = new Map<string, number>()
    lib.items.forEach((r) => r.tags.forEach((t) => count.set(t, (count.get(t) ?? 0) + 1)))
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)
  }, [lib.items])
  const collections = useMemo(() => [...new Set(lib.items.map((r) => r.collection ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b)), [lib.items])
  const set = <K extends keyof MetaValues>(k: K, v: MetaValues[K]) => onChange({ ...value, [k]: v })
  return (
    <div className="form">
      <div className="field">
        <label htmlFor={`${idPrefix}-title`}>Title</label>
        <input id={`${idPrefix}-title`} className="input" value={value.title} maxLength={120} onChange={(e) => set('title', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-desc`}>Description</label>
        <textarea id={`${idPrefix}-desc`} className="input" rows={3} value={value.description} maxLength={1000} placeholder="What is this recording about?" onChange={(e) => set('description', e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-tags`}>Tags</label>
        <TagInput id={`${idPrefix}-tags`} value={value.tags} onChange={(t) => set('tags', t)} suggestions={known} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-col`}>Collection</label>
        <input id={`${idPrefix}-col`} className="input" value={value.collection} maxLength={40} list={`${idPrefix}-cols`} placeholder="e.g. Onboarding, Project Atlas (optional)" onChange={(e) => set('collection', e.target.value)} />
        <datalist id={`${idPrefix}-cols`}>{collections.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <div className="field">
        <span className="label" id={`${idPrefix}-cat`}>Category</span>
        <div className="seg wrap" role="radiogroup" aria-labelledby={`${idPrefix}-cat`}>
          {CATEGORIES.map((c) => (
            <button type="button" key={c} role="radio" aria-checked={value.category === c} className={value.category === c ? 'on' : ''} onClick={() => set('category', c)}>{c}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="label" id={`${idPrefix}-share`}>Sharing</span>
        <div className="choice-row" role="radiogroup" aria-labelledby={`${idPrefix}-share`}>
          <button type="button" role="radio" aria-checked={value.sharing === 'private'} className={`choice${value.sharing === 'private' ? ' on' : ''}`} onClick={() => set('sharing', 'private')}>
            <Icon name="lock" /><span><b>Private</b><small>Only you</small></span>
          </button>
          <button type="button" role="radio" aria-checked={value.sharing === 'org'} className={`choice${value.sharing === 'org' ? ' on' : ''}`} onClick={() => set('sharing', 'org')}>
            <Icon name="users" /><span><b>My organization</b><small>People with the link</small></span>
          </button>
        </div>
      </div>
    </div>
  )
}
