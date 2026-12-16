import { useSyncExternalStore } from 'react'

/** Minimal external store: module-level state that React components can subscribe to. */
export interface Store<T> {
  get: () => T
  set: (next: T | ((prev: T) => T)) => void
  subscribe: (f: () => void) => () => void
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set: (next) => {
      const v = typeof next === 'function' ? (next as (p: T) => T)(state) : next
      if (v === state) return
      state = v
      subs.forEach((f) => f())
    },
    subscribe: (f) => { subs.add(f); return () => { subs.delete(f) } },
  }
}

export const useStore = <T,>(s: Store<T>): T => useSyncExternalStore(s.subscribe, s.get, s.get)
