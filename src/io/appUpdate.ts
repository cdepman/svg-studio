// App updates. A new deploy used to reload the page on its own as soon as the
// service worker took over, wiping a pen path in progress, the undo history and
// anything drawn since the last autosave. Now a new version waits: it is
// applied when the app goes to the background (after saving), or when you tap
// "Update" in the top bar.
import { registerSW } from "virtual:pwa-register";
import { useUiStore } from "../store/uiStore";
import { finishPen, penInProgress } from "../tools/penTool";
import { saveCurrent } from "./saveCurrent";

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let applying = false;

export function initAppUpdates() {
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      useUiStore.getState().setUpdateReady(true);
    },
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && useUiStore.getState().updateReady) void applyUpdate();
  });
}

/** Keep the work, then reload into the new version. */
export async function applyUpdate() {
  if (!updateSW || applying) return;
  applying = true;
  if (penInProgress()) finishPen(false);
  await saveCurrent();
  await updateSW(true);
}
