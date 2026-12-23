// The start screen: ways to begin, then every design saved on this device and the archive.
import { useEffect, useState } from "react";
import { deleteDoc, listDocs, loadDoc, readLegacyDocs, rememberCurrent, saveDoc, type DocMeta } from "../io/persist";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { migrateV1 } from "../io/rrsFile";
import { thumbnailSvg } from "../io/exportSvg";
import type { LibraryItem } from "../io/library";
import { newDoc } from "../model/defaults";
import { uid } from "../model/ids";
import { Icon } from "./icons";
import { openAsNew, openDocumentFile, ringDoc } from "./fileActions";
import { RingPicker } from "./RingPicker";
import { GithubSyncPanel } from "./GithubSyncPanel";
import { ArchiveView } from "./ArchiveView";
import { loadConfig } from "../io/githubSync";
import { applyUpdate } from "../io/appUpdate";

function when(t: number): string {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Date(t).toLocaleDateString([], { month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : null) });
}

export function Gallery() {
  const open = useUiStore((s) => s.galleryOpen);
  const currentId = useDocStore((s) => s.docId);
  const name = useDocStore((s) => s.doc.name);
  const drawn = useDocStore((s) => s.doc.children.length > 0);
  const updateReady = useUiStore((s) => s.updateReady);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [legacy, setLegacy] = useState(0);
  const [syncOpen, setSyncOpen] = useState(false);
  const [tab, setTab] = useState<"mine" | "archive">("mine");
  const ui = useUiStore.getState();

  const refresh = () => {
    listDocs().then(setDocs).catch(() => setDocs([]));
    readLegacyDocs().then((l) => setLegacy(l.length));
  };
  useEffect(() => {
    if (!open) return;
    refresh();
    // The last edits may still be on their way to storage (see useAutosave): pick up their thumbnail.
    const t = setTimeout(refresh, 1000);
    return () => clearTimeout(t);
  }, [open]);
  if (!open) return null;

  const openDoc = async (id: string) => {
    const doc = await loadDoc(id);
    if (!doc) return;
    useDocStore.getState().load(id, doc);
    rememberCurrent(id);
    ui.setGalleryOpen(false);
    ui.requestFit();
  };

  const create = async () => {
    // The open design is still blank: use it, so blank designs don't pile up.
    const cur = useDocStore.getState();
    if (docs.some((d) => d.id === cur.docId) && !cur.doc.children.length && !cur.doc.monads.length) {
      ui.setGalleryOpen(false);
      ui.requestFit();
      return;
    }
    const id = uid("d");
    const doc = newDoc(`Radial ${docs.length + 1}`);
    await saveDoc(id, doc, thumbnailSvg(doc));
    await openDoc(id);
  };

  const beginRing = async (item: LibraryItem) => {
    const doc = ringDoc(item, `${item.name} ring`);
    await openAsNew(doc);
    useDocStore.getState().select([doc.children[0].id]);
    ui.setPanel("style");
  };

  const migrate = async () => {
    const old = await readLegacyDocs();
    let n = 0;
    for (const o of old) {
      try {
        const doc = migrateV1(o.doc, o.name);
        if (!doc.children.length) continue;
        await saveDoc(uid("d"), doc, thumbnailSvg(doc));
        n++;
      } catch {
        /* skip documents that don't convert */
      }
    }
    ui.showToast(`Brought over ${n} document${n === 1 ? "" : "s"} from the old app.`);
    refresh();
  };

  return (
    <div className="gallery">
      <header>
        <h1>Radial Repeat Studio</h1>
        <div className="spacer" />
        {updateReady && (
          <button className="primary update-btn" title="A new version is ready. Your work is saved first." onClick={() => void applyUpdate()}>
            Update
          </button>
        )}
        <button className="text-btn" onClick={() => setSyncOpen((v) => !v)}>
          {loadConfig() ? "Sync" : "Back up to GitHub"}
        </button>
        {drawn && (
          <button className="secondary" onClick={() => ui.setGalleryOpen(false)}>
            Back to {name}
          </button>
        )}
      </header>
      {syncOpen && <GithubSyncPanel onClose={() => setSyncOpen(false)} onSynced={refresh} />}
      <section className="start">
        <h2>Start something new</h2>
        <div className="start-row">
          <button className="start-card" onClick={() => void create()}>
            <Icon.plus />
            <b>Blank canvas</b>
          </button>
          <button className="start-card" onClick={() => void openDocumentFile()}>
            <Icon.folder />
            <b>Open a file</b>
          </button>
          <div className="start-rings">
            <p>Or begin with a ring and make it yours</p>
            <RingPicker onPick={(item) => void beginRing(item)} />
          </div>
        </div>
      </section>
      <div className="gallery-bar">
        <div className="gallery-tabs">
          <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>
            Your designs{docs.length ? ` (${docs.length})` : ""}
          </button>
          <button className={tab === "archive" ? "on" : ""} onClick={() => setTab("archive")}>
            Archive
          </button>
        </div>
        {legacy > 0 && (
          <button className="text-btn" onClick={migrate}>
            Bring over {legacy} old document{legacy === 1 ? "" : "s"}
          </button>
        )}
      </div>
      {tab === "archive" ? (
        <ArchiveView key={syncOpen ? "a" : "b"} onConnect={() => setSyncOpen(true)} />
      ) : (
      <div className="gallery-grid">
        {docs.map((d) => (
          <div key={d.id} className={d.id === currentId ? "doc-card current" : "doc-card"}>
            <button className="doc-thumb" onClick={() => openDoc(d.id)} aria-label={`Open ${d.name}`}>
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.thumbnail)}`} alt="" loading="lazy" />
            </button>
            <div className="doc-meta">
              <b>{d.name}</b>
              <span>{when(d.updatedAt)}</span>
              <button
                className="mini"
                title="Delete"
                onClick={async () => {
                  if (!confirm(`Delete "${d.name}"? This can't be undone.`)) return;
                  await deleteDoc(d.id);
                  if (d.id === currentId) {
                    const doc = newDoc();
                    useDocStore.getState().load(uid("d"), doc);
                  }
                  refresh();
                }}
              >
                <Icon.trash />
              </button>
            </div>
          </div>
        ))}
        {!docs.length && <p className="empty">Nothing here yet. What you make is saved on this device as you go.</p>}
      </div>
      )}
    </div>
  );
}
