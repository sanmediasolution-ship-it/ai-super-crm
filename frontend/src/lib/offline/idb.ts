/** Tiny promise wrapper over IndexedDB: the offline edition's database lives only on this device. */
export const STORES = ['customers', 'leads', 'appointments', 'services', 'activities'] as const;
export type Store = (typeof STORES)[number];

let name = ''; let dbp: Promise<IDBDatabase> | null = null;

export function useDatabase(tenantId: string) {
  const n = `asc-offline-${tenantId}`;
  if (n !== name) { name = n; dbp = null; }
}

function db(): Promise<IDBDatabase> {
  if (!name) throw new Error('Offline database is not selected');
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const run = <T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  db().then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction(store, mode); const r = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(r.result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  }));

export const all = <T>(s: Store) => run<T[]>(s, 'readonly', (o) => o.getAll() as IDBRequest<T[]>);
export const get = <T>(s: Store, id: string) => run<T | undefined>(s, 'readonly', (o) => o.get(id) as IDBRequest<T | undefined>);
export const put = <T extends { id: string }>(s: Store, v: T) => run(s, 'readwrite', (o) => o.put(v)).then(() => v);
export const del = (s: Store, id: string) => run(s, 'readwrite', (o) => o.delete(id)).then(() => undefined);

/** Replaces the whole database in one transaction (used by "restore from backup" and "erase this device"). */
export async function replaceAll(data: Partial<Record<Store, any[]>>) {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction([...STORES], 'readwrite');
    for (const s of STORES) { const o = tx.objectStore(s); o.clear(); for (const v of data[s] ?? []) o.put(v); }
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}
export async function dumpAll() {
  const out: Partial<Record<Store, any[]>> = {};
  for (const s of STORES) out[s] = await all(s);
  return out as Record<Store, any[]>;
}
