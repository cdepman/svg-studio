// Two-way sync between this device's documents and a folder in a GitHub repo.
//
// Each design is one studio SVG (see studioSvg.ts) in `<folder>/`. A sync:
//   1. pulls files that changed on GitHub since the last sync,
//   2. pushes every design already on GitHub that was edited since, as one commit.
// A design gets onto GitHub in the first place only through "Save to GitHub"
// (saveDesign below), so drafts stay on this device until they are worth keeping.
// If a design changed in both places, the GitHub version comes in as a copy
// and the local one is pushed, so nothing is lost. Deleting a design here does
// not delete it on GitHub; the repo is the archive.
//
// Auth is a personal access token kept in this browser's localStorage. A
// fine-grained token limited to one repo with "Contents: read and write" is all
// it needs.
import type { Doc } from "../model/types";
import { getLibraryItem, listDocs, listLibrary, loadDoc, putLibraryItem, saveDoc } from "./persist";
import { libraryItemSvg, parseLibraryItemSvg, type LibraryItem } from "./library";
import { studioSvg, extractDoc } from "./studioSvg";
import { thumbnailSvg } from "./exportSvg";
import { safeName } from "./files";
import { uid } from "../model/ids";

export interface GithubConfig {
  token: string;
  /** "owner/name" */
  repo: string;
  branch: string;
  folder: string;
}

interface Synced {
  docId: string;
  /** Git blob sha of the file as last pushed or pulled. */
  sha: string;
  /** The document's updatedAt at that moment. */
  syncedAt: number;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  conflicts: number;
  /** Local documents whose contents were replaced by a pull (reload if open). */
  updatedIds: string[];
  commitUrl: string | null;
}

const CONFIG_KEY = "rrs2.github";
const API = "https://api.github.com";

export function loadConfig(): GithubConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "null");
    return c?.token && c?.repo ? { branch: "main", folder: "studio", ...c } : null;
  } catch {
    return null;
  }
}

export function saveConfig(c: GithubConfig | null) {
  try {
    if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
    else localStorage.removeItem(CONFIG_KEY);
  } catch {
    /* private mode or blocked storage */
  }
}

function stateKey(c: GithubConfig) {
  return `rrs2.githubSync:${c.repo}@${c.branch}/${c.folder}`;
}

function loadState(c: GithubConfig): Record<string, Synced> {
  try {
    return JSON.parse(localStorage.getItem(stateKey(c)) ?? "{}");
  } catch {
    return {};
  }
}

function saveState(c: GithubConfig, s: Record<string, Synced>) {
  try {
    localStorage.setItem(stateKey(c), JSON.stringify(s));
  } catch {
    /* private mode or blocked storage */
  }
}

export function lastSyncTime(c: GithubConfig): number | null {
  try {
    const t = Number(localStorage.getItem(stateKey(c) + ":at"));
    return t || null;
  } catch {
    return null;
  }
}

class GithubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function gh<T>(c: GithubConfig, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${c.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).message ?? msg;
    } catch {
      /* not JSON */
    }
    if (res.status === 401) msg = "GitHub didn't accept the token. It may have expired.";
    if (res.status === 404) msg = `Can't see ${c.repo}. Check the name, and that the token can access it.`;
    throw new GithubError(res.status, msg);
  }
  return (await res.json()) as T;
}

/** Git's blob id for a text file, so we know what GitHub will call it without asking. */
export async function gitBlobSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  const hash = await crypto.subtle.digest("SHA-1", all);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function decodeBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");

async function headCommit(c: GithubConfig): Promise<string> {
  try {
    const ref = await gh<{ object: { sha: string } }>(c, `/repos/${c.repo}/git/ref/heads/${enc(c.branch)}`);
    return ref.object.sha;
  } catch (e) {
    // A brand-new empty repo has no branch yet; give it a first commit.
    if (e instanceof GithubError && (e.status === 409 || e.status === 404)) {
      try {
        await gh(c, `/repos/${c.repo}/contents/README.md`, {
          method: "PUT",
          body: JSON.stringify({ message: "Start design archive", content: btoa("# Designs\n\nSynced from Radial Repeat Studio.\n"), branch: c.branch }),
        });
      } catch {
        throw e;
      }
      const ref = await gh<{ object: { sha: string } }>(c, `/repos/${c.repo}/git/ref/heads/${enc(c.branch)}`);
      return ref.object.sha;
    }
    throw e;
  }
}

/** Quick check that the token and repo work; returns the repo's visibility. */
export async function testConnection(c: GithubConfig): Promise<{ private: boolean }> {
  const r = await gh<{ private: boolean; permissions?: { push?: boolean } }>(c, `/repos/${c.repo}`);
  if (r.permissions && !r.permissions.push) throw new Error("The token can read this repo but not write to it.");
  return { private: r.private };
}

/** The files under the branch's head commit (paths, blob ids, sizes). */
export async function repoSnapshot(c: GithubConfig) {
  const head = await headCommit(c);
  const commit = await gh<{ tree: { sha: string } }>(c, `/repos/${c.repo}/git/commits/${head}`);
  const tree = await gh<{ tree: { path: string; type: string; sha: string; size?: number }[] }>(c, `/repos/${c.repo}/git/trees/${commit.tree.sha}?recursive=1`);
  const files = new Map(tree.tree.filter((t) => t.type === "blob").map((t) => [t.path, { sha: t.sha, size: t.size ?? 0 }]));
  return { head, treeSha: commit.tree.sha, files };
}

/** One file's text, straight from GitHub (works up to 100 MB). */
export async function fetchRaw(c: GithubConfig, path: string): Promise<string> {
  const res = await fetch(`${API}/repos/${c.repo}/contents/${enc(path)}?ref=${encodeURIComponent(c.branch)}`, {
    headers: { Accept: "application/vnd.github.raw", Authorization: `Bearer ${c.token}`, "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!res.ok) throw new GithubError(res.status, res.status === 404 ? `${path} isn't in ${c.repo}.` : res.statusText);
  return await res.text();
}

/**
 * A kind of thing that syncs to one folder: designs to studio/, library
 * monads to monads/. Each local record becomes one SVG file.
 */
export interface Collection<P> {
  folder: string;
  noun: string;
  list(): Promise<{ id: string; name: string; updatedAt: number }[]>;
  /** The file to upload for a record, or null if it's gone. */
  toFile(id: string): Promise<string | null>;
  /** Parse a downloaded file; null when it isn't one of ours. */
  fromFile(text: string): { payload: P; id: string | null } | null;
  /** Store a downloaded record under an id; resolves to its new updatedAt. */
  save(id: string, payload: P): Promise<number>;
  /** Store a downloaded record as a new copy (used when both sides changed). */
  saveCopy(payload: P): Promise<void>;
  newId(): string;
  /** When set, this sync touches that one record and nothing else, in either direction. */
  only?: string;
  /** Whether a record that has never been on GitHub should be uploaded. Left out: always. */
  uploadsNew?(id: string): boolean;
}

/**
 * Designs. Ones already on GitHub are kept up to date; a design that isn't there yet is
 * uploaded only when it is named in `adding` ("all" uploads every one).
 */
export const docCollection = (folder: string, adding: ReadonlySet<string> | "all" = new Set(), only?: string): Collection<Doc> => ({
  folder,
  only,
  noun: "design",
  uploadsNew: (id) => adding === "all" || adding.has(id),
  list: listDocs,
  async toFile(id) {
    const doc = await loadDoc(id);
    return doc && studioSvg(doc, id);
  },
  fromFile(text) {
    const f = extractDoc(text);
    return f && { payload: f.doc, id: f.id };
  },
  async save(id, doc) {
    return (await saveDoc(id, doc, thumbnailSvg(doc))).updatedAt;
  },
  async saveCopy(doc) {
    const copy = { ...doc, name: `${doc.name} (from GitHub)` };
    await saveDoc(uid("d"), copy, thumbnailSvg(copy));
  },
  newId: () => uid("d"),
});

export const libraryCollection: Collection<LibraryItem> = {
  folder: "monads",
  noun: "monad",
  list: listLibrary,
  async toFile(id) {
    const item = await getLibraryItem(id);
    return item && libraryItemSvg(item);
  },
  fromFile(text) {
    const item = parseLibraryItemSvg(text);
    return item && { payload: item, id: item.id };
  },
  async save(id, item) {
    return (await putLibraryItem({ ...item, id })).updatedAt;
  },
  async saveCopy(item) {
    await putLibraryItem({ ...item, id: uid("lib"), name: `${item.name} (from GitHub)` });
  },
  newId: () => uid("lib"),
};

interface Upload {
  path: string;
  content: string;
  id: string;
  updatedAt: number;
  state: Record<string, Synced>;
}

async function pullAndPlan<P>(
  c: GithubConfig,
  col: Collection<P>,
  remoteAll: Map<string, { sha: string }>,
  result: SyncResult,
  onProgress: (msg: string) => void
): Promise<{ uploads: Upload[]; state: Record<string, Synced>; key: GithubConfig }> {
  const key = { ...c, folder: col.folder };
  const state = loadState(key);
  const prefix = col.folder.replace(/^\/+|\/+$/g, "") + "/";
  const remote = new Map([...remoteAll].filter(([p]) => p.startsWith(prefix) && p.endsWith(".svg")).map(([p, f]) => [p, f.sha]));

  // Pull
  let metas = new Map((await col.list()).map((m) => [m.id, m]));
  const changed = [...remote].filter(([path, sha]) => state[path]?.sha !== sha && (!col.only || state[path]?.docId === col.only));
  let i = 0;
  for (const [path, sha] of changed) {
    onProgress(`Downloading ${col.noun}s: ${++i} of ${changed.length}…`);
    const blob = await gh<{ content: string }>(c, `/repos/${c.repo}/git/blobs/${sha}`);
    let found: { payload: P; id: string | null } | null = null;
    try {
      found = col.fromFile(decodeBase64(blob.content));
    } catch {
      found = null;
    }
    if (!found) continue; // not one of ours; leave it alone
    const known = state[path];
    const id = known?.docId ?? (found.id && !metas.has(found.id) ? found.id : col.newId());
    const local = metas.get(id);
    if (known && local && local.updatedAt > known.syncedAt) {
      // Changed in both places: keep both. The local one is pushed over this path below.
      await col.saveCopy(found.payload);
      result.conflicts++;
      state[path] = { ...known, sha };
      continue;
    }
    const updatedAt = await col.save(id, found.payload);
    state[path] = { docId: id, sha, syncedAt: updatedAt };
    result.pulled++;
    if (local) result.updatedIds.push(id);
  }
  saveState(key, state);

  // Plan the push
  metas = new Map((await col.list()).map((m) => [m.id, m]));
  const pathOf = new Map(Object.entries(state).map(([p, s]) => [s.docId, p]));
  const taken = new Set([...remote.keys(), ...Object.keys(state)]);
  const uploads: Upload[] = [];
  for (const meta of metas.values()) {
    let path = pathOf.get(meta.id);
    if (col.only && meta.id !== col.only) continue;
    if (!path && col.uploadsNew && !col.uploadsNew(meta.id)) continue; // a draft: stays on this device
    const s = path ? state[path] : undefined;
    if (path && s && meta.updatedAt <= s.syncedAt && remote.has(path)) continue;
    const content = await col.toFile(meta.id);
    if (!content) continue;
    if (!path) {
      const base = `${prefix}${safeName(meta.name)}`;
      path = taken.has(`${base}.svg`) ? `${base}-${meta.id.slice(-5)}.svg` : `${base}.svg`;
      taken.add(path);
    }
    uploads.push({ path, content, id: meta.id, updatedAt: meta.updatedAt, state });
  }
  return { uploads, state, key };
}

export async function sync(c: GithubConfig, onProgress: (msg: string) => void = () => {}, collections: Collection<any>[] = [docCollection(c.folder), libraryCollection]): Promise<SyncResult> {
  const result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, updatedIds: [], commitUrl: null };

  onProgress("Checking GitHub…");
  const snap = await repoSnapshot(c);
  const plans = [];
  for (const col of collections) plans.push(await pullAndPlan(c, col, snap.files, result, onProgress));
  const uploads = plans.flatMap((p) => p.uploads);

  if (uploads.length) {
    onProgress(`Uploading ${uploads.length} file${uploads.length === 1 ? "" : "s"}…`);
    const newTree = await gh<{ sha: string }>(c, `/repos/${c.repo}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: snap.treeSha, tree: uploads.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })) }),
    });
    const names = uploads.map((f) => f.path.replace(/\.svg$/, ""));
    const message = uploads.length === 1 ? `Update ${names[0]}` : `Update ${uploads.length} files\n\n${names.map((n) => `- ${n}`).join("\n")}`;
    const newCommit = await gh<{ sha: string; html_url: string }>(c, `/repos/${c.repo}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message, tree: newTree.sha, parents: [snap.head] }),
    });
    try {
      await gh(c, `/repos/${c.repo}/git/refs/heads/${enc(c.branch)}`, { method: "PATCH", body: JSON.stringify({ sha: newCommit.sha }) });
    } catch (e) {
      if (e instanceof GithubError && e.status === 422) throw new Error("GitHub changed while syncing. Sync again.");
      throw e;
    }
    for (const f of uploads) f.state[f.path] = { docId: f.id, sha: await gitBlobSha(f.content), syncedAt: f.updatedAt };
    result.pushed = uploads.length;
    result.commitUrl = newCommit.html_url;
  }

  for (const p of plans) saveState(p.key, p.state);
  try {
    localStorage.setItem(stateKey(c) + ":at", String(Date.now()));
  } catch {
    /* private mode or blocked storage */
  }
  return result;
}

/** Put one design on GitHub, or update it there. Nothing else is uploaded or downloaded. */
export function saveDesign(c: GithubConfig, docId: string, onProgress: (msg: string) => void = () => {}): Promise<SyncResult> {
  return sync(c, onProgress, [docCollection(c.folder, new Set([docId]), docId)]);
}

/** Ids of the designs on this device that are on GitHub. */
export function designsOnGithub(c: GithubConfig): Set<string> {
  return new Set(Object.values(loadState(c)).map((s) => s.docId));
}

/** A name still worth asking about before it becomes a file name. */
export function needsName(name: string): boolean {
  return !name.trim() || /^untitled(\s*\d+)?$/i.test(name.trim());
}
