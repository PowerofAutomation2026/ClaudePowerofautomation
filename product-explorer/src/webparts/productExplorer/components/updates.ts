import * as React from 'react';
import { fingerprint, type IFeatureRequest } from '../model';

type Seen = Record<string, string>;

function read(key: string): Seen | undefined {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) || 'null');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Seen : undefined;
  } catch {
    return undefined; // blocked or damaged storage counts as a first visit
  }
}

function write(key: string, seen: Seen): void {
  try { window.localStorage.setItem(key, JSON.stringify(seen)); } catch { /* not remembered: nothing is marked next time */ }
}

/**
 * Tells which of the person's own requests got another status or answer since they last saw them.
 * The browser keeps one small entry per site and person: request numbers with a fingerprint, never any text.
 * A request counts as seen once `markSeen` is called for it; its marker stays for the rest of the visit.
 */
export function useUpdates(key: string | undefined, own: IFeatureRequest[]): { updated: number[]; markSeen: (id: number) => void } {
  const [updated, setUpdated] = React.useState<number[]>([]);
  const state = React.useRef<{ key?: string; seen: Seen; now: Seen }>({ seen: {}, now: {} });
  const signature: string = own.map(r => `${r.id}:${fingerprint(r)}`).join(' ');

  React.useEffect(() => {
    if (!key) return;
    const current = state.current;
    const sameVisit: boolean = current.key === key;
    const saved: Seen = (sameVisit ? current.seen : read(key)) || {};
    const seen: Seen = {};
    const changed: number[] = [];
    current.now = {};
    own.forEach(r => {
      const print: string = fingerprint(r);
      current.now[r.id] = print;
      seen[r.id] = saved[r.id] || print; // a request that was not known yet starts as seen
      if (seen[r.id] !== print) changed.push(r.id);
    });
    current.key = key;
    current.seen = seen;
    write(key, seen);
    setUpdated(before => (sameVisit ? before : []).filter(id => current.now[id] && changed.indexOf(id) === -1).concat(changed));
  }, [key, signature]); // the signature stands for the requests

  const markSeen = React.useCallback((id: number): void => {
    const current = state.current;
    if (!current.key || !current.now[id] || current.seen[id] === current.now[id]) return;
    current.seen[id] = current.now[id];
    write(current.key, current.seen);
  }, []);

  return { updated, markSeen };
}

/** Calls `onSeen` once the element has really been on screen. */
export function useSeen(onSeen: (() => void) | undefined): React.RefObject<HTMLElement> {
  const ref = React.useRef<HTMLElement>(null);
  const active: boolean = !!onSeen;
  const latest = React.useRef(onSeen);
  latest.current = onSeen;
  React.useEffect(() => {
    const element: HTMLElement | null = ref.current;
    if (!active || !element) return undefined;
    if (typeof IntersectionObserver === 'undefined') { latest.current?.(); return undefined; }
    const observer: IntersectionObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !document.hidden) { latest.current?.(); observer.disconnect(); }
    }, { threshold: 0.6 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  return ref;
}
