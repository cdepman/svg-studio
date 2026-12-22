import { afterEach, describe, expect, it } from "vitest";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { DocSlider } from "./controls";
import { useDocStore } from "../store/docStore";
import { newDoc } from "../model/defaults";

const ds = () => useDocStore.getState();
const settle = () => new Promise((r) => setTimeout(r, 20));
let root: Root | null = null;

function WidthSlider() {
  const width = useDocStore((s) => s.doc.width);
  return <DocSlider label="Width" value={width} min={200} max={6000} apply={(d, v) => ({ ...d, width: v })} />;
}

async function openBox(width: number): Promise<HTMLInputElement> {
  ds().load("test", { ...newDoc(), width });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  flushSync(() => root!.render(<WidthSlider />));
  await settle();
  const box = host.querySelector<HTMLInputElement>(".slider-num")!;
  box.focus();
  await settle();
  return box;
}

async function type(box: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

async function press(box: HTMLInputElement, key: string) {
  box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  await settle();
}

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
});

describe("slider number box", () => {
  it("leaves an out-of-range value alone when nothing was typed", async () => {
    for (const width of [150, 8000]) {
      const box = await openBox(width);
      box.blur();
      await settle();
      expect(ds().doc.width).toBe(width);
      expect(ds().past.length).toBe(0);
    }
  });

  it("Escape cancels what was typed", async () => {
    const box = await openBox(1000);
    await type(box, "3000");
    await press(box, "Escape");
    expect(ds().doc.width).toBe(1000);
    expect(ds().past.length).toBe(0);
    expect(box.value).toBe("1000");
  });

  it("Enter applies what was typed, within the slider's range", async () => {
    const box = await openBox(1000);
    await type(box, "3000");
    await press(box, "Enter");
    expect(ds().doc.width).toBe(3000);
    box.focus();
    await settle();
    await type(box, "9000");
    await press(box, "Enter");
    expect(ds().doc.width).toBe(6000);
  });
});
