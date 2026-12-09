/** IndexedDB: recording metadata (store "meta") and video blobs (store "blobs"), both keyed by recording id. */
import type { Recording } from '../types'

const NAME = 'video-recorder'
let dbp: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { dbp = null; reject(req.error ?? new Error('IndexedDB is not available')) }
    req.onblocked = () => { dbp = null; reject(new Error('IndexedDB is blocked by another tab')) }
  }))
}

async function tx<T>(store: 'meta' | 'blobs', mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = run(t.objectStore(store))
    let result: T
    req.onsuccess = () => { result = req.result }
    t.oncomplete = () => resolve(result)
    t.onerror = () => reject(t.error ?? req.error)
    t.onabort = () => reject(t.error ?? new Error('Storage transaction aborted (disk quota?)'))
  })
}

export const db = {
  allMeta: () => tx<Recording[]>('meta', 'readonly', (s) => s.getAll() as IDBRequest<Recording[]>),
  putMeta: (r: Recording) => tx('meta', 'readwrite', (s) => s.put(r)),
  delMeta: (id: string) => tx('meta', 'readwrite', (s) => s.delete(id)),
  getBlob: (id: string) => tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>),
  putBlob: (id: string, b: Blob) => tx('blobs', 'readwrite', (s) => s.put(b, id)),
  delBlob: (id: string) => tx('blobs', 'readwrite', (s) => s.delete(id)),
}
