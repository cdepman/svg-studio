// Gallery: every document saved on this device, plus migration of v1 documents.
import { useEffect, useState } from "react";
import { deleteDoc, listDocs, loadDoc, readLegacyDocs, rememberCurrent, saveDoc, type DocMeta } from "../io/persist";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { migrateV1 } from "../io/rrsFile";
import { thumbnailSvg } from "../io/exportSvg";
import { newDoc } from "../model/defaults";
import { uid } from "../model/ids";
import { Icon } from "./icons";
import { openDocumentFile } from "./fileActions";
import { GithubSyncPanel } from "./GithubSyncPanel";
import { ArchiveView } from "./ArchiveView";
import { loadConfig } from "../io/githubSync";

export function Gallery() {
  const open = useUiStore((s) => s.galleryOpen);
  const currentId = useDocStore((s) => s.docId);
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
    ui.togglePanel("galleryOpen", false);
    ui.requestFit();
  };

  const create = async () => {
    const id = uid("d");
    const doc = newDoc(`Radial ${docs.length + 1}`);
    await saveDoc(id, doc, thumbnailSvg(doc));
    await openDoc(id);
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
        <h2>Your work</h2>
        <div className="gallery-tabs">
          <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>
            Designs
          </button>
          <button className={tab === "archive" ? "on" : ""} onClick={() => setTab("archive")}>
            Archive
          </button>
        </div>
        <div className="spacer" />
        {legacy > 0 && (
          <button className="text-btn" onClick={migrate}>
            Bring over {legacy} old document{legacy === 1 ? "" : "s"}
          </button>
        )}
        <button className="text-btn" onClick={() => setSyncOpen((v) => !v)}>
          {loadConfig() ? "Sync" : "Back up to GitHub"}
        </button>
        <button className="text-btn" onClick={openDocumentFile}>
          Open file…
        </button>
        <button className="primary" onClick={create}>
          <Icon.plus /> New
        </button>
        {currentId && (
          <button className="mini" onClick={() => ui.togglePanel("galleryOpen", false)} title="Close">
            <Icon.close />
          </button>
        )}
      </header>
      {syncOpen && <GithubSyncPanel onClose={() => setSyncOpen(false)} onSynced={refresh} />}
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
              <span>{new Date(d.updatedAt).toLocaleDateString()}</span>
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
        {!docs.length && <p className="empty">No documents yet. Tap New to start.</p>}
      </div>
      )}
    </div>
  );
}
