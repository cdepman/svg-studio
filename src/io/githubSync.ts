// Two-way sync between this device's documents and a folder in a GitHub repo.
//
// Each design is one studio SVG (see studioSvg.ts) in `<folder>/`. A sync:
//   1. pulls files that changed on GitHub since the last sync,
//   2. pushes every local document edited since the last sync, as one commit.
// If a design changed in both places, the GitHub version comes in as a copy
// and the local one is pushed, so nothing is lost. Deleting a design here does
// not delete it on GitHub; the repo is the archive.
//
// Auth is a personal access token kept in this browser's localStorage. A
// fine-grained token limited to one repo with "Contents: read and write" is all
// it needs.
import type { Doc } from "../model/types";
import { listDocs, loadDoc, saveDoc } from "./persist";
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
  if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  else localStorage.removeItem(CONFIG_KEY);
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
  localStorage.setItem(stateKey(c), JSON.stringify(s));
}

export function lastSyncTime(c: GithubConfig): number | null {
  const t = Number(localStorage.getItem(stateKey(c) + ":at"));
  return t || null;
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

export async function sync(c: GithubConfig, onProgress: (msg: string) => void = () => {}): Promise<SyncResult> {
  const state = loadState(c);
  const result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, updatedIds: [], commitUrl: null };
  const prefix = c.folder.replace(/^\/+|\/+$/g, "") + "/";

  onProgress("Checking GitHub…");
  const head = await headCommit(c);
  const commit = await gh<{ tree: { sha: string } }>(c, `/repos/${c.repo}/git/commits/${head}`);
  const tree = await gh<{ tree: { path: string; type: string; sha: string }[] }>(c, `/repos/${c.repo}/git/trees/${commit.tree.sha}?recursive=1`);
  const remote = new Map(tree.tree.filter((t) => t.type === "blob" && t.path.startsWith(prefix) && t.path.endsWith(".svg")).map((t) => [t.path, t.sha]));

  // --- Pull -----------------------------------------------------------------
  let metas = new Map((await listDocs()).map((m) => [m.id, m]));
  const changed = [...remote].filter(([path, sha]) => state[path]?.sha !== sha);
  let i = 0;
  for (const [path, sha] of changed) {
    onProgress(`Downloading ${++i} of ${changed.length}…`);
    const blob = await gh<{ content: string }>(c, `/repos/${c.repo}/git/blobs/${sha}`);
    let found: { doc: Doc; id: string | null } | null = null;
    try {
      found = extractDoc(decodeBase64(blob.content));
    } catch {
      found = null;
    }
    if (!found) continue; // not a studio file; leave it alone
    const known = state[path];
    const docId = known?.docId ?? (found.id && !metas.has(found.id) ? found.id : uid("d"));
    const local = metas.get(docId);
    if (known && local && local.updatedAt > known.syncedAt) {
      // Edited in both places: keep both.
      const copy = { ...found.doc, name: `${found.doc.name} (from GitHub)` };
      await saveDoc(uid("d"), copy, thumbnailSvg(copy));
      result.conflicts++;
      // The local version will be pushed over this path below.
      state[path] = { ...known, sha };
      continue;
    }
    const meta = await saveDoc(docId, found.doc, thumbnailSvg(found.doc));
    state[path] = { docId, sha, syncedAt: meta.updatedAt };
    result.pulled++;
    if (local) result.updatedIds.push(docId);
  }
  saveState(c, state);

  // --- Push -----------------------------------------------------------------
  metas = new Map((await listDocs()).map((m) => [m.id, m]));
  const pathOf = new Map(Object.entries(state).map(([p, s]) => [s.docId, p]));
  const taken = new Set([...remote.keys(), ...Object.keys(state)]);
  const files: { path: string; content: string; docId: string; updatedAt: number }[] = [];
  for (const meta of metas.values()) {
    let path = pathOf.get(meta.id);
    const s = path ? state[path] : undefined;
    const needs = !path || !s || meta.updatedAt > s.syncedAt || !remote.has(path);
    if (!needs) continue;
    const doc = await loadDoc(meta.id);
    if (!doc) continue;
    if (!path) {
      const base = `${prefix}${safeName(meta.name)}`;
      path = taken.has(`${base}.svg`) ? `${base}-${meta.id.slice(-5)}.svg` : `${base}.svg`;
      taken.add(path);
    }
    files.push({ path, content: studioSvg(doc, meta.id), docId: meta.id, updatedAt: meta.updatedAt });
  }

  if (files.length) {
    onProgress(`Uploading ${files.length} design${files.length === 1 ? "" : "s"}…`);
    const newTree = await gh<{ sha: string }>(c, `/repos/${c.repo}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: commit.tree.sha, tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })) }),
    });
    const names = files.map((f) => f.path.slice(prefix.length).replace(/\.svg$/, ""));
    const message = files.length === 1 ? `Update ${names[0]}` : `Update ${files.length} designs\n\n${names.map((n) => `- ${n}`).join("\n")}`;
    const newCommit = await gh<{ sha: string; html_url: string }>(c, `/repos/${c.repo}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message, tree: newTree.sha, parents: [head] }),
    });
    try {
      await gh(c, `/repos/${c.repo}/git/refs/heads/${enc(c.branch)}`, { method: "PATCH", body: JSON.stringify({ sha: newCommit.sha }) });
    } catch (e) {
      if (e instanceof GithubError && e.status === 422) throw new Error("GitHub changed while syncing. Sync again.");
      throw e;
    }
    for (const f of files) state[f.path] = { docId: f.docId, sha: await gitBlobSha(f.content), syncedAt: f.updatedAt };
    result.pushed = files.length;
    result.commitUrl = newCommit.html_url;
  }

  saveState(c, state);
  localStorage.setItem(stateKey(c) + ":at", String(Date.now()));
  return result;
}
