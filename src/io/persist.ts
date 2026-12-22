// Local-first storage on IndexedDB: documents autosave here and the gallery
// lists from here. Metadata (with a small SVG thumbnail) is stored apart from
// the full document so the gallery opens fast.
import type { Doc } from "../model/types";
import type { LibraryItem } from "./library";

const DB_NAME = "radial-repeat-studio-v2";
const META = "meta";
const DATA = "data";
const LIBRARY = "library";
const CURRENT = "rrs2.currentDoc";

export interface DocMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnail: string;
}

let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(META)) d.createObjectStore(META, { keyPath: "id" });
        if (!d.objectStoreNames.contains(DATA)) d.createObjectStore(DATA, { keyPath: "id" });
        if (!d.objectStoreNames.contains(LIBRARY)) d.createObjectStore(LIBRARY, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

function txStores(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => void): Promise<void> {
  return db().then(
    (d) =>
      new Promise<void>((resolve, reject) => {
        const t = d.transaction(stores, mode);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
        fn(t);
      })
  );
}

export async function saveDoc(id: string, doc: Doc, thumbnail: string, createdAt?: number): Promise<DocMeta> {
  const now = Date.now();
  const prev = await tx<DocMeta | undefined>(META, "readonly", (s) => s.get(id));
  const meta: DocMeta = { id, name: doc.name, createdAt: prev?.createdAt ?? createdAt ?? now, updatedAt: now, thumbnail };
  await txStores([DATA, META], "readwrite", (t) => {
    t.objectStore(DATA).put({ id, doc });
    t.objectStore(META).put(meta);
  });
  return meta;
}

export async function loadDoc(id: string): Promise<Doc | null> {
  const rec = await tx<{ id: string; doc: Doc } | undefined>(DATA, "readonly", (s) => s.get(id));
  return rec?.doc ?? null;
}

export async function listDocs(): Promise<DocMeta[]> {
  const all = await tx<DocMeta[]>(META, "readonly", (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteDoc(id: string): Promise<void> {
  await txStores([DATA, META], "readwrite", (t) => {
    t.objectStore(DATA).delete(id);
    t.objectStore(META).delete(id);
  });
}

// --- Monad library: shared by every document on this device ---------------

export async function listLibrary(): Promise<LibraryItem[]> {
  const all = await tx<LibraryItem[]>(LIBRARY, "readonly", (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getLibraryItem(id: string): Promise<LibraryItem | null> {
  return (await tx<LibraryItem | undefined>(LIBRARY, "readonly", (s) => s.get(id))) ?? null;
}

/** Store an item, stamping updatedAt (and createdAt the first time). */
export async function putLibraryItem(item: LibraryItem): Promise<LibraryItem> {
  const prev = await getLibraryItem(item.id);
  const saved = { ...item, createdAt: prev?.createdAt ?? item.createdAt, updatedAt: Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1) };
  await tx(LIBRARY, "readwrite", (s) => s.put(saved));
  return saved;
}

export async function deleteLibraryItem(id: string): Promise<void> {
  await tx(LIBRARY, "readwrite", (s) => s.delete(id));
}

export function rememberCurrent(id: string) {
  try {
    localStorage.setItem(CURRENT, id);
  } catch {
    /* ignore */
  }
}

/** Start the next launch without reopening any design. */
export function forgetCurrent() {
  try {
    localStorage.removeItem(CURRENT);
  } catch {
    /* ignore */
  }
}

export function currentDocId(): string | null {
  try {
    return localStorage.getItem(CURRENT);
  } catch {
    return null;
  }
}

/** Ask the browser to keep our storage even under pressure (Safari honors this for home-screen apps). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** Documents from version 1 of the app, which used a different database. */
export async function readLegacyDocs(): Promise<{ id: string; name: string; doc: unknown }[]> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open("radial-repeat-studio");
    } catch {
      resolve([]);
      return;
    }
    req.onupgradeneeded = () => {
      // The legacy DB doesn't exist; don't create it.
      req.transaction?.abort();
      resolve([]);
    };
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("docData") || !d.objectStoreNames.contains("docMeta")) {
        d.close();
        resolve([]);
        return;
      }
      const t = d.transaction(["docData", "docMeta"], "readonly");
      const dataReq = t.objectStore("docData").getAll();
      const metaReq = t.objectStore("docMeta").getAll();
      t.oncomplete = () => {
        const metas = new Map((metaReq.result as { id: string; name: string }[]).map((m) => [m.id, m.name]));
        resolve((dataReq.result as { id: string; doc?: unknown }[]).map((r) => ({ id: r.id, name: metas.get(r.id) ?? "Old document", doc: r.doc ?? r })));
        d.close();
      };
      t.onerror = () => resolve([]);
    };
  });
}
