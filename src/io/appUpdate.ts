// App updates. A new deploy used to reload the page on its own as soon as the
// service worker took over, wiping a pen path in progress, the undo history and
// anything drawn since the last autosave. Now a new version waits: it is
// applied when the app goes to the background (after saving), when you tap
// "Update", or at once if the app has only just opened and nothing has changed.
import { registerSW } from "virtual:pwa-register";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { finishPen, penInProgress } from "../tools/penTool";
import { saveCurrent } from "./saveCurrent";

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let applying = false;

const JUST_OPENED_MS = 10_000;
const AUTO_KEY = "rrs2.autoUpdated";
const CHECK_MS = 10 * 60_000;
const RETURN_GAP_MS = 60_000;

export function initAppUpdates() {
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      useUiStore.getState().setUpdateReady(true);
      if (untouched()) void applyUpdate();
    },
    onRegisteredSW(_url, reg) {
      if (reg) keepChecking(reg);
    },
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && useUiStore.getState().updateReady) void applyUpdate();
  });
}

/** Just opened, nothing changed yet: a reload now loses nothing, so take the new version straight away. */
function untouched(): boolean {
  const d = useDocStore.getState();
  if (performance.now() > JUST_OPENED_MS || d.past.length || d.gestureBase || penInProgress()) return false;
  // Once per window: if a reload doesn't bring the new version in, don't keep reloading.
  try {
    if (sessionStorage.getItem(AUTO_KEY)) return false;
    sessionStorage.setItem(AUTO_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

/** Browsers look for a new version only when a page loads, so a window left open for days would never hear of one. */
function keepChecking(reg: ServiceWorkerRegistration) {
  let last = Date.now();
  const check = (gap: number) => {
    if (document.visibilityState !== "visible" || !navigator.onLine || Date.now() - last < gap) return;
    last = Date.now();
    reg.update().catch(() => {});
  };
  setInterval(() => check(0), CHECK_MS);
  document.addEventListener("visibilitychange", () => check(RETURN_GAP_MS));
  window.addEventListener("focus", () => check(RETURN_GAP_MS));
}

/** Resolves true once `p` settles, or false after `ms` if it hasn't. */
function settledWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([p.then(() => true, () => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
}

/** Keep the work, then reload into the new version. */
export async function applyUpdate() {
  if (applying) return;
  applying = true;
  const ui = useUiStore.getState();
  ui.showToast("Updating…");
  try {
    if (penInProgress()) finishPen(false);
    // Saving a very large design can take a while; don't let it hold the update hostage.
    await settledWithin(saveCurrent(), 8000);
    // The usual path: tell the waiting version to take over, which reloads the page.
    if (updateSW) void updateSW(true).catch(() => {});
    await new Promise((r) => setTimeout(r, 2500));
    // Still here, so that didn't take (the waiting version can go missing, or another tab holds the old one).
    // Ask again directly, then reload regardless: a reload is what picks the new version up.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.waiting) {
      const taken = new Promise<void>((r) => navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true }));
      reg.waiting.postMessage({ type: "SKIP_WAITING" });
      await settledWithin(taken, 3000);
    } else if (reg) {
      await settledWithin(reg.update(), 5000);
    }
    window.location.reload();
  } finally {
    // If the reload was blocked for any reason, let the button work again.
    setTimeout(() => (applying = false), 4000);
  }
}
