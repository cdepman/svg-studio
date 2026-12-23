import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App";
import { ErrorBoundary } from "./ErrorBoundary";
import { currentDocId, listDocs, loadDoc, rememberCurrent, saveDoc } from "../io/persist";
import { newDoc } from "../model/defaults";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import type { Doc } from "../model/types";

const broken = {
  ...newDoc("Broken"),
  children: [{ id: "b", type: "path", name: "x", visible: true, locked: false, opacity: 1, transform: [1, 0, 0, 1, 0, 0], modifiers: [], paths: null, style: null }],
} as unknown as Doc;

let root: Root;

function button(text: string) {
  return [...document.querySelectorAll("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text)!;
}

function start() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.spyOn(console, "error").mockImplementation(() => {});
  useUiStore.setState({ galleryOpen: false, booted: false });
  await saveDoc("good", newDoc("Good"), "<svg/>");
  await saveDoc("broken", broken, "<svg/>");
});

afterEach(() => {
  root.unmount();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("crash screen", () => {
  it("gets from a design that crashes on open to another one, leaving no blank design behind", async () => {
    rememberCurrent("broken");
    start();
    await vi.waitFor(() => expect(button("Go to Home")).toBeTruthy());
    button("Go to Home").click();
    await vi.waitFor(() => expect(button("Open Good")).toBeTruthy());
    expect(currentDocId()).toBeNull();
    expect(useUiStore.getState().toast).toBeNull(); // no false "couldn't save" warning

    button("Open Good").click();
    await vi.waitFor(() => expect(useDocStore.getState().docId).toBe("good"));
    expect(currentDocId()).toBe("good");
    expect(document.querySelector(".crash-screen")).toBeNull();
    expect((await listDocs()).map((d) => d.id).sort()).toEqual(["broken", "good"]);
  });

  it("keeps an edit made just before the crash", async () => {
    rememberCurrent("good");
    start();
    await vi.waitFor(() => expect(useDocStore.getState().docId).toBe("good"));
    await vi.waitFor(() => expect(useUiStore.getState().booted).toBe(true));
    useDocStore.getState().commit((d) => ({ ...d, name: "Edited" }));
    // Something other than the design breaks the screen, before the autosave delay is up.
    useUiStore.setState({ toast: {} as string });
    await vi.waitFor(() => expect(button("Go to Home")).toBeTruthy());
    useUiStore.setState({ toast: null });
    button("Go to Home").click();
    await vi.waitFor(async () => expect((await loadDoc("good"))?.name).toBe("Edited"));
  });
});
