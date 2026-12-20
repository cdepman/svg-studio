// Small touch-friendly controls. Sliders and color pickers turn a drag into a
// single undo step: the gesture begins on touch, previews while moving, and
// commits once on release.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDocStore } from "../store/docStore";
import type { Doc } from "../model/types";

export function Section({ title, children, right, defaultOpen = true }: { title: string; children: ReactNode; right?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="section">
      <header onClick={() => setOpen(!open)}>
        <span className={open ? "chev open" : "chev"}>›</span>
        <h3>{title}</h3>
        <div className="section-right" onClick={(e) => e.stopPropagation()}>
          {right}
        </div>
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

/** A slider bound to a document edit. `apply(base, v)` returns the edited doc. */
export function DocSlider({
  label,
  value,
  min,
  max,
  step = 1,
  apply,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  apply: (doc: Doc, v: number) => Doc;
  format?: (v: number) => string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const dragging = useRef(false);
  // Keep the thumb in sync with outside changes (undo, other edits) unless the user is dragging.
  useEffect(() => {
    if (ref.current && !dragging.current) ref.current.value = String(value);
  }, [value]);

  const begin = () => {
    if (!dragging.current) {
      dragging.current = true;
      useDocStore.getState().beginGesture();
    }
  };
  const end = () => {
    if (dragging.current) {
      dragging.current = false;
      useDocStore.getState().endGesture();
    }
  };
  const [text, setText] = useState<string | null>(null);
  const shown = format ? format(value) : String(Math.round(value * 100) / 100);
  return (
    <label className="slider">
      <span className="slider-label">{label}</span>
      <input
        ref={ref}
        type="range"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        onPointerDown={begin}
        onInput={(e) => {
          begin();
          const v = Number((e.target as HTMLInputElement).value);
          useDocStore.getState().live((d) => apply(d, v));
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onChange={end}
        onBlur={end}
      />
      <input
        className="slider-num"
        inputMode="decimal"
        value={text ?? shown}
        onFocus={(e) => {
          setText(String(Math.round(value * 1000) / 1000));
          e.target.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = parseFloat(text ?? "");
          if (Number.isFinite(v)) useDocStore.getState().commit((d) => apply(d, v));
          setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function DocColor({ value, apply, title }: { value: string; apply: (doc: Doc, c: string) => Doc; title?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  // One visit to the color picker is one undo step. React's onChange fires on every tick of the
  // picker, so the real "picker closed" event has to be listened for directly.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const done = () => useDocStore.getState().endGesture();
    el.addEventListener("change", done);
    el.addEventListener("blur", done);
    return () => {
      el.removeEventListener("change", done);
      el.removeEventListener("blur", done);
      done();
    };
  }, []);
  return (
    <input
      ref={ref}
      type="color"
      className="color"
      title={title}
      value={value}
      onInput={(e) => {
        const ds = useDocStore.getState();
        // Undo may have closed the step while the picker is still open: start a new one.
        if (!ds.gestureBase) ds.beginGesture();
        const c = (e.target as HTMLInputElement).value;
        ds.live((d) => apply(d, c));
      }}
      onChange={() => {}}
    />
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <button type="button" className={value ? "switch on" : "switch"} onClick={() => onChange(!value)} aria-pressed={value}>
        <i />
      </button>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A plain (non-document) slider, e.g. for tool settings. */
export function Slider({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <label className="slider compact">
      <span className="slider-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-val">{Math.round(value * 10) / 10}</span>
    </label>
  );
}

export function IconButton({ icon, label, onClick, active, disabled, title }: { icon: ReactNode; label?: string; onClick: () => void; active?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" className={`icon-btn${active ? " active" : ""}`} onClick={onClick} disabled={disabled} title={title ?? label}>
      {icon}
      {label && <span>{label}</span>}
    </button>
  );
}
