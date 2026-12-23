// Small touch-friendly controls. Sliders and color pickers turn a drag into a
// single undo step: the gesture begins on touch, previews while moving, and
// commits once on release.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./icons";
import type { Doc } from "../model/types";

export function Section({ title, children, right, defaultOpen = true }: { title: string; children: ReactNode; right?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="section">
      <header onClick={() => setOpen(!open)}>
        <svg className={open ? "chev open" : "chev"} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M5.5 3 L11 8 L5.5 13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <h3>{title}</h3>
        <div className="section-right" onClick={(e) => e.stopPropagation()}>
          {right}
        </div>
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

/** Title row of a left panel, with a way to close it. */
export function PanelHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="panel-head">
      <h2>{title}</h2>
      {children}
      <button className="mini" title={`Close ${title}`} onClick={() => useUiStore.getState().togglePanel("layersOpen", false)}>
        <Icon.close />
      </button>
    </header>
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

  // One drag of the slider is one undo step. React's onChange fires on every tick, so the real
  // "let go" events are listened for directly. Holding an arrow key is one step too.
  const keyHeld = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Only ever close a step this slider opened: a drag on the canvas may be in progress.
    const end = () => {
      if (!dragging.current) return;
      dragging.current = false;
      useDocStore.getState().endGesture();
    };
    const onChange = () => {
      if (!keyHeld.current) end();
    };
    const onKeyDown = () => (keyHeld.current = true);
    const onKeyUp = () => {
      keyHeld.current = false;
      end();
    };
    el.addEventListener("change", onChange);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("keyup", onKeyUp);
    el.addEventListener("blur", onKeyUp);
    return () => {
      el.removeEventListener("change", onChange);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("keyup", onKeyUp);
      el.removeEventListener("blur", onKeyUp);
      if (dragging.current) end();
    };
  }, []);
  const [text, setText] = useState<string | null>(null);
  // Whether the number box holds something typed. Just visiting the box, or pressing Escape, changes nothing.
  const typed = useRef(false);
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
        onInput={(e) => {
          const ds = useDocStore.getState();
          dragging.current = true;
          // Undo may have closed the step mid-drag: start a new one.
          if (!ds.gestureBase) ds.beginGesture();
          const v = Number((e.target as HTMLInputElement).value);
          ds.live((d) => apply(d, v));
        }}
      />
      <input
        className="slider-num"
        inputMode="decimal"
        value={text ?? shown}
        onFocus={(e) => {
          typed.current = false;
          setText(String(Math.round(value * 1000) / 1000));
          e.target.select();
        }}
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
        }}
        onBlur={() => {
          const raw = parseFloat(text ?? "");
          if (typed.current && Number.isFinite(raw)) {
            const clamped = Math.max(min, Math.min(max, raw));
            useDocStore.getState().commit((d) => apply(d, clamped));
          }
          typed.current = false;
          setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          else if (e.key === "Escape") {
            typed.current = false;
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

export function DocColor({ value, apply, title }: { value: string; apply: (doc: Doc, c: string) => Doc; title?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  // One visit to the color picker is one undo step. React's onChange fires on every tick of the
  // picker, so the real "picker closed" event has to be listened for directly.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Only ever close a step this picker opened: a drag on the canvas may be in progress.
    const done = () => {
      if (!active.current) return;
      active.current = false;
      useDocStore.getState().endGesture();
    };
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
        active.current = true;
        const c = (e.target as HTMLInputElement).value;
        ds.live((d) => apply(d, c));
      }}
      onChange={() => {}}
    />
  );
}

export function Toggle({ label, value, onChange, ariaLabel }: { label: string; value: boolean; onChange: (v: boolean) => void; ariaLabel?: string }) {
  return (
    <label className="toggle">
      {label && <span>{label}</span>}
      <button type="button" className={value ? "switch on" : "switch"} onClick={() => onChange(!value)} aria-pressed={value} aria-label={ariaLabel ?? (label || undefined)}>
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
    <button type="button" className={`icon-btn${active ? " active" : ""}`} onClick={onClick} disabled={disabled} title={title ?? label} aria-label={title ?? label}>
      {icon}
      {label && <span>{label}</span>}
    </button>
  );
}
