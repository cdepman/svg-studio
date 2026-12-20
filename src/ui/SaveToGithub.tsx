// "Save to GitHub" for the open design. Drafts stay on this device; pressing this is what
// puts a design in the repo (after which "Sync now" keeps it up to date too).
import { useState } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { loadConfig, needsName, saveDesign } from "../io/githubSync";
import { saveCurrent } from "../io/saveCurrent";
import { loadDoc } from "../io/persist";
import { penInProgress, finishPen } from "../tools/penTool";
import { Icon } from "./icons";
import { IconButton } from "./controls";

export function SaveToGithub() {
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const ui = useUiStore.getState();
    const cfg = loadConfig();
    if (!cfg) return;
    setBusy(true);
    ui.showToast("Saving to GitHub…");
    try {
      if (penInProgress()) finishPen(false);
      useDocStore.getState().endGesture();
      await saveCurrent();
      const { docId, revision } = useDocStore.getState();
      const r = await saveDesign(cfg, docId);
      // If GitHub had a newer copy of the open design, show it, unless it was edited meanwhile.
      const ds = useDocStore.getState();
      if (r.updatedIds.includes(docId) && ds.docId === docId && ds.revision === revision) {
        const doc = await loadDoc(docId);
        if (doc) ds.load(docId, doc);
      }
      const extra = r.pushed > 1 ? ` (and updated ${r.pushed - 1} other${r.pushed === 2 ? "" : "s"})` : "";
      if (r.conflicts) ui.showToast("It changed on GitHub too, so both versions were kept. Check the gallery.");
      else ui.showToast(r.pushed ? `Saved to GitHub${extra}.` : "Already saved: GitHub has this version.");
    } catch (e) {
      ui.showToast(`Couldn't save to GitHub: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const press = () => {
    const ui = useUiStore.getState();
    if (!loadConfig()) {
      ui.togglePanel("galleryOpen", true);
      ui.showToast("Connect GitHub first: choose Sync with GitHub here.");
      return;
    }
    const current = useDocStore.getState().doc.name;
    if (needsName(current)) {
      setName("");
      setAsking(true);
    } else void save();
  };

  const confirmName = () => {
    const n = name.trim();
    if (needsName(n)) return;
    useDocStore.getState().commit((d) => ({ ...d, name: n }));
    setAsking(false);
    void save();
  };

  return (
    <div className="menu">
      <IconButton icon={<Icon.cloudUp />} label={busy ? "Saving…" : "Save"} title="Save this design to GitHub" disabled={busy} onClick={press} active={asking} />
      {asking && (
        <>
          <div className="menu-scrim" onClick={() => setAsking(false)} />
          <form
            className="menu-pop name-pop"
            onSubmit={(e) => {
              e.preventDefault();
              confirmName();
            }}
          >
            <b>Name this design</b>
            <span>It becomes the file name on GitHub.</span>
            <input autoFocus type="text" value={name} placeholder="e.g. Sunflower mandala" onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="primary" disabled={needsName(name)}>
              Save to GitHub
            </button>
          </form>
        </>
      )}
    </div>
  );
}
