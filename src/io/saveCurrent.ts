// Save the open document to this device now.
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { rememberCurrent, saveDoc } from "./persist";
import { thumbnailSvg } from "./exportSvg";

export async function saveCurrent(opts?: { commitGesture?: boolean }): Promise<void> {
  const s = useDocStore.getState();
  if (s.gestureBase) {
    if (!opts?.commitGesture) return; // mid-gesture: wait for the commit
    s.endGesture();
  }
  const cur = useDocStore.getState();
  try {
    await saveDoc(cur.docId, cur.doc, thumbnailSvg(cur.doc));
    rememberCurrent(cur.docId);
  } catch {
    useUiStore.getState().showToast("Couldn't save to this device's storage.");
  }
}
