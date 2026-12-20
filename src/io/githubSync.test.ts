import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { designsOnGithub, docCollection, gitBlobSha, libraryCollection, needsName, saveDesign, sync, type GithubConfig } from "./githubSync";
import { deleteDoc, deleteLibraryItem, listDocs, listLibrary, loadDoc, putLibraryItem, saveDoc } from "./persist";
import { itemFromMonad, libraryItemSvg } from "./library";
import { studioSvg } from "./studioSvg";
import { newDoc } from "../model/defaults";

/** A tiny in-memory GitHub: just the git-data endpoints sync uses. */
class FakeGithub {
  blobs = new Map<string, string>();
  trees = new Map<string, Record<string, string>>();
  commits = new Map<string, string>();
  head = "";
  n = 0;
  constructor() {
    this.trees.set("t0", {});
    this.commits.set("c0", "t0");
    this.head = "c0";
  }
  async put(path: string, content: string) {
    const sha = await gitBlobSha(content);
    this.blobs.set(sha, content);
    const t = { ...this.trees.get(this.commits.get(this.head)!)!, [path]: sha };
    const tid = `t${++this.n}`, cid = `c${this.n}`;
    this.trees.set(tid, t);
    this.commits.set(cid, tid);
    this.head = cid;
  }
  files(): Record<string, string> {
    const t = this.trees.get(this.commits.get(this.head)!)!;
    return Object.fromEntries(Object.entries(t).map(([p, s]) => [p, this.blobs.get(s)!]));
  }
  fetch = async (url: string, init: RequestInit = {}) => {
    const path = url.replace("https://api.github.com/repos/me/designs", "");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body as string) : null;
    const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200 });
    let m: RegExpMatchArray | null;
    if (path === "") return ok({ private: true, permissions: { push: true } });
    if (path === "/git/ref/heads/main") return ok({ object: { sha: this.head } });
    if ((m = path.match(/^\/git\/commits\/(\w+)$/))) return ok({ tree: { sha: this.commits.get(m[1]) } });
    if ((m = path.match(/^\/git\/trees\/(\w+)\?recursive=1$/))) return ok({ tree: Object.entries(this.trees.get(m[1])!).map(([p, sha]) => ({ path: p, type: "blob", sha })) });
    if ((m = path.match(/^\/git\/blobs\/(\w+)$/))) return ok({ content: btoa(String.fromCharCode(...new TextEncoder().encode(this.blobs.get(m[1])!))) });
    if (path === "/git/trees" && method === "POST") {
      const t = { ...this.trees.get(body.base_tree)! };
      for (const e of body.tree) {
        const sha = await gitBlobSha(e.content);
        this.blobs.set(sha, e.content);
        t[e.path] = sha;
      }
      const tid = `t${++this.n}`;
      this.trees.set(tid, t);
      return ok({ sha: tid });
    }
    if (path === "/git/commits" && method === "POST") {
      const cid = `c${++this.n}`;
      this.commits.set(cid, body.tree);
      return ok({ sha: cid, html_url: `https://github.com/me/designs/commit/${cid}` });
    }
    if (path === "/git/refs/heads/main" && method === "PATCH") {
      this.head = body.sha;
      return ok({});
    }
    return new Response(JSON.stringify({ message: `unhandled ${method} ${path}` }), { status: 500 });
  };
}

const cfg: GithubConfig = { token: "t", repo: "me/designs", branch: "main", folder: "studio" };
/** Sync with every design on the device allowed up, as when each was saved to GitHub. */
const syncAll = () => sync(cfg, undefined, [docCollection("studio", "all"), libraryCollection]);
let gh: FakeGithub;

beforeEach(async () => {
  localStorage.clear();
  for (const d of await listDocs()) await deleteDoc(d.id);
  for (const d of await listLibrary()) await deleteLibraryItem(d.id);
  gh = new FakeGithub();
  vi.stubGlobal("fetch", gh.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const tick = () => new Promise((r) => setTimeout(r, 2));

describe("GitHub sync", () => {
  it("computes git blob ids", async () => {
    expect(await gitBlobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("pushes local designs once, then has nothing to do", async () => {
    await saveDoc("d1", newDoc("Sunflower"), "");
    await saveDoc("d2", newDoc("Mandala 2"), "");
    const r = await syncAll();
    expect(r.pushed).toBe(2);
    expect(Object.keys(gh.files()).sort()).toEqual(["studio/mandala-2.svg", "studio/sunflower.svg"]);
    const again = await syncAll();
    expect(again).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
  });

  it("leaves drafts on the device until they are saved to GitHub", async () => {
    await saveDoc("d1", newDoc("Keeper"), "");
    await saveDoc("d2", newDoc("Untitled"), "");
    expect((await sync(cfg)).pushed).toBe(0);
    expect(Object.keys(gh.files())).toEqual([]);

    expect((await saveDesign(cfg, "d1")).pushed).toBe(1);
    expect(Object.keys(gh.files())).toEqual(["studio/keeper.svg"]);
    expect([...designsOnGithub(cfg)]).toEqual(["d1"]);

    // From then on a plain sync keeps the saved design up to date, and still skips the draft.
    await saveDoc("d1", { ...newDoc("Keeper"), width: 999 }, "");
    await saveDoc("d2", { ...newDoc("Untitled"), width: 5 }, "");
    expect((await sync(cfg)).pushed).toBe(1);
    expect(Object.keys(gh.files())).toEqual(["studio/keeper.svg"]);
  });

  it("saves only the one design, leaving other edits for a sync", async () => {
    await saveDoc("d1", newDoc("One"), "");
    await saveDoc("d2", newDoc("Two"), "");
    await saveDesign(cfg, "d1");
    await saveDesign(cfg, "d2");
    const before = gh.files()["studio/two.svg"];

    await saveDoc("d1", { ...newDoc("One"), width: 111 }, "");
    await saveDoc("d2", { ...newDoc("Two"), width: 222 }, "");
    const m = { id: "mo1", name: "Petal", createdAt: 1, children: [] };
    await putLibraryItem({ ...itemFromMonad({ ...newDoc("Garden"), monads: [m] }, m), id: "lib1", tags: [] });
    expect((await saveDesign(cfg, "d1")).pushed).toBe(1);
    expect(gh.files()["studio/two.svg"]).toBe(before);
    expect(Object.keys(gh.files()).sort()).toEqual(["studio/one.svg", "studio/two.svg"]);

    // The other edit and the monad are still waiting, and a sync picks them up.
    expect((await sync(cfg)).pushed).toBe(2);
  });

  it("asks for a name only when there isn't a real one", () => {
    expect(["", "  ", "Untitled", "untitled 3"].map(needsName)).toEqual([true, true, true, true]);
    expect(["Sunflower", "Untitled-125", "Untitled dream"].map(needsName)).toEqual([false, false, false]);
  });

  it("pushes edits to the same file", async () => {
    await saveDoc("d1", newDoc("Sunflower"), "");
    await syncAll();
    await tick();
    await saveDoc("d1", { ...newDoc("Sunflower"), width: 1234 }, "");
    const r = await syncAll();
    expect(r.pushed).toBe(1);
    expect(gh.files()["studio/sunflower.svg"]).toContain("1234");
  });

  it("pulls designs made or changed on another device", async () => {
    await saveDoc("d1", newDoc("Sunflower"), "");
    await syncAll();
    await gh.put("studio/sunflower.svg", studioSvg({ ...newDoc("Sunflower"), width: 777 }, "d1"));
    await gh.put("studio/from-desktop.svg", studioSvg(newDoc("From desktop"), "dX"));
    await gh.put("studio/notes.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const r = await syncAll();
    expect(r).toMatchObject({ pulled: 2, pushed: 0, conflicts: 0 });
    expect(r.updatedIds).toEqual(["d1"]);
    expect((await loadDoc("d1"))!.width).toBe(777);
    expect((await loadDoc("dX"))!.name).toBe("From desktop");
    expect((await syncAll()).pushed).toBe(0);
  });

  it("keeps both versions when a design changed in both places", async () => {
    await saveDoc("d1", newDoc("Sunflower"), "");
    await syncAll();
    await tick();
    await saveDoc("d1", { ...newDoc("Sunflower"), width: 111 }, "");
    await gh.put("studio/sunflower.svg", studioSvg({ ...newDoc("Sunflower"), width: 222 }, "d1"));
    const r = await syncAll();
    expect(r).toMatchObject({ conflicts: 1, pulled: 0 });
    const docs = await listDocs();
    expect(docs.map((d) => d.name).sort()).toEqual(["Sunflower", "Sunflower (from GitHub)"]);
    expect(gh.files()["studio/sunflower.svg"]).toContain('"width":111');
    // The rescued copy goes up as its own file.
    expect(Object.keys(gh.files())).toContain("studio/sunflower-from-github.svg");
  });

  it("syncs the monad library to monads/", async () => {
    const doc = newDoc("Garden");
    const m = { id: "mo1", name: "Petal", createdAt: 1, children: [] };
    await putLibraryItem({ ...itemFromMonad({ ...doc, monads: [m] }, m), id: "lib1", tags: ["flowers"] });
    expect((await syncAll()).pushed).toBe(1);
    expect(Object.keys(gh.files())).toEqual(["monads/petal.svg"]);
    // A monad added on another device comes down.
    const other = { ...itemFromMonad({ ...doc, monads: [m] }, m), id: "lib2", name: "Leaf" };
    await gh.put("monads/leaf.svg", libraryItemSvg(other));
    const r = await syncAll();
    expect(r).toMatchObject({ pulled: 1, pushed: 0 });
    expect((await listLibrary()).map((i) => i.name).sort()).toEqual(["Leaf", "Petal"]);
  });
});
