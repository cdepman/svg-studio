import "fake-indexeddb/auto";

// jsdom has no 2D canvas. paper.js only probes a context at load time (for
// blend-mode support); geometry never draws, so a do-nothing context suffices.
const noop = () => {};
const fakeCtx: object = new Proxy(
  {},
  {
    get: (_t, key) => {
      if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (key === "canvas") return undefined;
      if (key === "getContext") return () => fakeCtx;
      return noop;
    },
    set: () => true,
  }
);
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value: () => fakeCtx, configurable: true });
