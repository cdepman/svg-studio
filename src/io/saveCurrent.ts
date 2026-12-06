// Save the open document to this device now.
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { rememberCurrent, saveDoc } from "./persist";
import { thumbnailSvg } from "./exportSvg";

export async function saveCurrent(): Promise<void> {
  const s = useDocStore.getState();
  if (s.gestureBase) return; // mid-gesture: wait for the commit
  try {
    await saveDoc(s.docId, s.doc, thumbnailSvg(s.doc));
    rememberCurrent(s.docId);
  } catch {
    useUiStore.getState().showToast("Couldn't save to this device's storage.");
  }
}
