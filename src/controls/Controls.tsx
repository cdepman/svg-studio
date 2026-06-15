// Right inspector (design re-skin). Swaps by mode:
//   Design  → Repeat + Orientation + Seam + Secondary
//   Animate → Motion + Playback, with a collapsible "Layer properties" (repeat).
//
// Continuous sliders apply a RELATIVE DELTA and stay uncontrolled during a drag
// (native input/change listeners) so a slider drag triggers ZERO React renders.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/icons";
import { ANIMATION_PRESETS, cloneEffects } from "../motion/presets";
import type { CenterPathAnimation, DesignView, EditorMode, Layer, LayerEffects, OrientationMode, RepeatParams } from "../types";
import type { NumericParamKey } from "../canvas/useScene";
import type { MotifLibraryItem } from "../motifLibrary";

const DEFAULT_EFFECTS: LayerEffects = {
  individualSpin: { enabled: false, periodSeconds: 6, direction: "cw", stagger: false },
  compositeSpin: { enabled: false, periodSeconds: 12, direction: "cw" },
  scalePulse: { enabled: false, periodSeconds: 3, amount: 0.2, stagger: false },
  radialPulse: { enabled: false, periodSeconds: 3, amount: 40, stagger: false },
  wave: { enabled: false, periodSeconds: 4, amount: 40, frequency: 3, direction: "cw", stagger: false },
};

interface ControlsProps {
  mode: EditorMode;
  designView: DesignView;
  onSetDesignView: (v: DesignView) => void;
  primary: Layer | null;
  selectionCount: number;
  allSelected: boolean;
  editable: boolean;
  primaryParamsRef: React.MutableRefObject<RepeatParams | null>;
  applyParamDelta: (key: NumericParamKey, delta: number) => void;
  onCommitDelta: (key: NumericParamKey, delta: number) => void;
  onCommitAbsolute: (partial: Partial<RepeatParams>) => void;
  setDragging: (d: boolean) => void;
  onToggleVisible: () => void;
  onToggleLocked: () => void;
  animationEditable: boolean;
  drawingMotionPath: boolean;
  animationPlaying: boolean;
  onBeginAnimateCenter: () => void;
  onTogglePlayback: () => void;
  onDeleteAnimation: () => void;
  /** Remove every animation (motion path + effects) from the editable selection. */
  onClearAnimations: () => void;
  /** How many selected layers currently have an animation (for the Clear label). */
  clearableCount: number;
  onUpdateAnimation: (patch: (animation: CenterPathAnimation) => CenterPathAnimation) => void;
  onUpdateEffects: (patch: (e: LayerEffects) => LayerEffects) => void;
  // Fill & border (Design mode "Style" panel).
  styleEditable: boolean;
  fillValue: string;
  /** Whether the selection's fill is currently transparent ("no fill"). */
  fillTransparent: boolean;
  onSetFillTransparent: (transparent: boolean) => void;
  borderColorValue: string;
  borderWidthValue: number;
  onSetFill: (color: string) => void;
  onSetBorderColor: (color: string) => void;
  onSetBorderWidth: (width: number) => void;
  motifLibrary: MotifLibraryItem[];
  onApplyLibraryMotif: (item: MotifLibraryItem) => void | Promise<void>;
  onAddLibraryMotif: (item: MotifLibraryItem) => void | Promise<void>;
}

const pct = (v: number, min: number, max: number) => ((v - min) / (max - min)) * 100;
const fillStyle = (v: number, min: number, max: number) =>
  ({ ["--fill" as string]: `${pct(v, min, max)}%` } as React.CSSProperties);

interface SliderDef {
  k: NumericParamKey;
  label: string;
  min: number;
  max: number;
  step: number;
  fmt: (v: number) => string;
}

/** Relative-delta slider (uncontrolled during drag). */
function DeltaSlider({
  def,
  primaryParamsRef,
  applyParamDelta,
  onCommitDelta,
  setDragging,
}: {
  def: SliderDef;
  primaryParamsRef: React.MutableRefObject<RepeatParams | null>;
  applyParamDelta: (key: NumericParamKey, delta: number) => void;
  onCommitDelta: (key: NumericParamKey, delta: number) => void;
  setDragging: (d: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const outRef = useRef<HTMLSpanElement>(null);
  const startRef = useRef(0);
  const initial = primaryParamsRef.current ? primaryParamsRef.current[def.k] : 0;

  useEffect(() => {
    const el = inputRef.current!;
    const setFill = (v: number) => el.style.setProperty("--fill", `${pct(v, def.min, def.max)}%`);
    const onDown = () => {
      startRef.current = primaryParamsRef.current ? primaryParamsRef.current[def.k] : parseFloat(el.value);
      setDragging(true);
    };
    const onInput = () => {
      const v = parseFloat(el.value);
      setFill(v);
      if (outRef.current) outRef.current.textContent = def.fmt(v);
      applyParamDelta(def.k, v - startRef.current);
    };
    const onChange = () => {
      onCommitDelta(def.k, parseFloat(el.value) - startRef.current);
      setDragging(false);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("input", onInput);
    el.addEventListener("change", onChange);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("input", onInput);
      el.removeEventListener("change", onChange);
    };
  }, [def, primaryParamsRef, applyParamDelta, onCommitDelta, setDragging]);

  return (
    <div className="ctl">
      <div className="ctl-row">
        <label className="ctl-label">{def.label}</label>
        <span className="ctl-val" ref={outRef}>{def.fmt(initial)}</span>
      </div>
      <input ref={inputRef} type="range" min={def.min} max={def.max} step={def.step} defaultValue={initial} style={fillStyle(initial, def.min, def.max)} />
    </div>
  );
}

/** Controlled (absolute) slider with a mono value chip. */
function ValueSlider({
  label, value, min, max, step, fmt, disabled, onChange, dim,
}: {
  label: string; value: number; min: number; max: number; step: number;
  fmt?: (v: number) => string; disabled?: boolean; dim?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <div className="ctl">
      <div className="ctl-row">
        <label className="ctl-label">{label}</label>
        <span className="ctl-val">{dim ? "—" : (fmt ? fmt(value) : value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        style={fillStyle(value, min, max)} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}

function RadioGroup<T extends string>({ value, options, onChange }: {
  value: T; options: [T, string][]; onChange: (v: T) => void;
}) {
  return (
    <div>
      {options.map(([v, label]) => (
        <div key={v} className={`radio-row${value === v ? " on" : ""}`} onClick={() => onChange(v)}>
          <span className="radio-dot" />
          <span className="radio-label">{label}</span>
        </div>
      ))}
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="toggle" onClick={() => onChange(!checked)}>
      <span className="toggle-label">{label}</span>
      <span className={`toggle-track${checked ? " is-on" : ""}`}><span className="toggle-knob" /></span>
    </button>
  );
}

const CORE: SliderDef[] = [
  { k: "angleOffset", label: "Angle offset", min: -180, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°` },
  { k: "radiusOffset", label: "Radius offset", min: 0, max: 600, step: 1, fmt: (v) => `${Math.round(v)}` },
  { k: "sourceRotation", label: "Source rotation", min: -180, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°` },
];
const SECONDARY: SliderDef[] = [
  { k: "scaleStep", label: "Scale step", min: -0.2, max: 0.2, step: 0.005, fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(3) },
  { k: "opacityStep", label: "Opacity step", min: -0.2, max: 0.2, step: 0.005, fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(3) },
];

export function Controls(props: ControlsProps) {
  const { mode, primary, selectionCount, allSelected, editable } = props;

  if (!primary) {
    return (
      <aside className="inspector">
        <div className="insp-head"><span className="insp-mode-pill"><span className="dot" />{mode}</span></div>
        <div className="empty-note" style={{ paddingTop: 40 }}>Select a layer to edit its settings.</div>
      </aside>
    );
  }

  const title = allSelected ? `All layers (${selectionCount})` : selectionCount > 1 ? `${selectionCount} layers` : primary.name;

  return (
    <aside className="inspector">
      <div className="insp-head">
        <span className="insp-mode-pill"><span className="dot" />{mode}</span>
        <span className="insp-sub"><b>{title}</b></span>
        <div className="panel-head-spacer" />
        <button className="iconbtn" onClick={props.onToggleVisible} title="Toggle visibility">
          {primary.visible ? Icon.eye({ size: 15 }) : Icon.eyeOff({ size: 15 })}
        </button>
        <button className="iconbtn" onClick={props.onToggleLocked} title="Toggle lock">
          {primary.locked ? Icon.lock({ size: 15 }) : Icon.unlock({ size: 15 })}
        </button>
      </div>
      {mode === "design" ? (
        <DesignInspector {...props} editable={editable} />
      ) : mode === "arrange" ? (
        <ArrangeInspector {...props} editable={editable} />
      ) : (
        <AnimateInspector {...props} editable={editable} />
      )}
    </aside>
  );
}

function RepeatGroups({ collapsibleSecondary, ...props }: ControlsProps & { collapsibleSecondary?: boolean }) {
  const { primary, editable, primaryParamsRef, applyParamDelta, onCommitDelta, onCommitAbsolute, setDragging } = props;
  const p = primary!.params;
  const sliderProps = { primaryParamsRef, applyParamDelta, onCommitDelta, setDragging };
  const bodyKey = props.allSelected ? "__all__" : primary!.id;
  const [secOpen, setSecOpen] = useState(false);

  const secondary = SECONDARY.map((def) => <DeltaSlider key={def.k} def={def} {...sliderProps} />);

  // Radius offset is an absolute world distance, so its useful range scales with
  // the motif's own size — a fixed cap "pops out too quickly" for big imported
  // SVGs and overshoots for tiny ones. Range it off the motif's half-diagonal.
  const motifReach = 0.5 * Math.hypot(primary!.motif.box.width, primary!.motif.box.height);
  const radiusMax = Math.max(480, Math.round(motifReach * 12));
  const core = CORE.map((def) => (def.k === "radiusOffset" ? { ...def, max: radiusMax } : def));

  return (
    <fieldset className="repeat-groups" disabled={!editable} key={bodyKey} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <section className="group">
        <h2 className="group-title">Repeat <span className="gt-line" /></h2>
        {/* Count is a discrete absolute: a multi-selection sets every selected
            layer to the same count (shown = the primary's). */}
        <ValueSlider label="Count" value={p.count} min={1} max={128} step={1}
          onChange={(v) => onCommitAbsolute({ count: Math.round(v) })} />
        {core.map((def) => <DeltaSlider key={def.k} def={def} {...sliderProps} />)}
      </section>

      <section className="group">
        <h2 className="group-title">Orientation <span className="gt-line" /></h2>
        <RadioGroup<OrientationMode> value={p.orientationMode}
          options={[["rotateWithCircle", "Rotate with circle"], ["keepUpright", "Keep upright"]]}
          onChange={(v) => onCommitAbsolute({ orientationMode: v })} />
      </section>

      <section className="group">
        <h2 className="group-title">Seam <span className="gt-line" /></h2>
        <Toggle label="Hide seam (automatic)" checked={p.tuck} onChange={(v) => onCommitAbsolute({ tuck: v })} />
        <div style={{ height: 12 }} />
        <ValueSlider label="Seam position" value={Math.min(p.paintOffset, Math.max(0, p.count - 1))} min={0} max={Math.max(0, p.count - 1)} step={1}
          disabled={!p.tuck} onChange={(v) => onCommitAbsolute({ paintOffset: Math.round(v) })} />
      </section>

      {collapsibleSecondary ? (
        <section className={`group collapsible${secOpen ? "" : " collapsed"}`}>
          <button className="col-head" onClick={() => setSecOpen((o) => !o)}>
            {Icon.chevron({ className: "chev" })}<span className="gt">Secondary</span><span className="gt-line" />
          </button>
          <div className="col-body">{secondary}</div>
        </section>
      ) : (
        <section className="group">
          <h2 className="group-title">Secondary <span className="gt-line" /></h2>
          {secondary}
        </section>
      )}
    </fieldset>
  );
}

// Arrange = lay out the repeat (count / offsets / rotation / seam / scaling).
function ArrangeInspector(props: ControlsProps) {
  return (
    <div className="insp-scroll scroll">
      <RepeatGroups {...props} />
    </div>
  );
}

// Design = edit the atomic unit (the motif), with the repeat as a live preview.
function ColorSwatch({ value, onChange, none }: { value: string; onChange: (c: string) => void; none?: boolean }) {
  const hex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000";
  return (
    <label className={`part-swatch${none ? " is-none" : ""}`} style={none ? undefined : { background: value }}>
      <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function DesignInspector(props: ControlsProps) {
  return (
    <div className="insp-scroll scroll">
      <section className="group">
        <h2 className="group-title">Canvas <span className="gt-line" /></h2>
        <RadioGroup<DesignView>
          value={props.designView}
          options={[["context", "Context preview"], ["isolated", "Isolated"], ["full", "Full repeat"]]}
          onChange={props.onSetDesignView}
        />
      </section>
      {props.styleEditable && (
        <section className="group">
          <h2 className="group-title">Style <span className="gt-line" /></h2>
          <div className="style-row">
            <span className="style-label">Fill</span>
            <span className="style-end">
              <button className={`none-btn${props.fillTransparent ? " is-on" : ""}`} title="Transparent — no fill"
                onClick={() => props.onSetFillTransparent(!props.fillTransparent)}>none</button>
              <ColorSwatch value={props.fillValue} onChange={props.onSetFill} none={props.fillTransparent} />
            </span>
          </div>
          <div className="style-row">
            <span className="style-label">Border</span>
            <ColorSwatch value={props.borderColorValue} onChange={props.onSetBorderColor} />
          </div>
          <ValueSlider label="Border thickness" value={props.borderWidthValue} min={0} max={20} step={0.5}
            fmt={(v) => (v === 0 ? "none" : v.toFixed(1))} onChange={props.onSetBorderWidth} />
          <FxLabel>Selected part(s), or the whole motif when none is picked. Fill = none or border = 0 → transparent.</FxLabel>
        </section>
      )}
      <section className="group">
        <h2 className="group-title">Motif <span className="gt-line" /></h2>
        <div className="empty-note" style={{ textAlign: "left", padding: "2px 2px 6px" }}>
          Edit the atomic unit. The pencil draws a smoothed path; double-click the artwork to select its parts, then
          drag to move, use the corner handles to resize, the knob to rotate, recolor with the swatch, or
          <b> Alt-drag to copy</b>. Every copy in the repeat updates live.
        </div>
      </section>
      <section className="group">
        <h2 className="group-title">Library <span className="gt-line" /></h2>
        {props.motifLibrary.length === 0 ? (
          <div className="empty-note" style={{ textAlign: "left", padding: "2px" }}>
            Drop SVGs into motif-seed-library/svg, then restart the dev server.
          </div>
        ) : (
          <div className="motif-library">
            {props.motifLibrary.map((item) => (
              <div key={item.id} className="motif-card" title={item.filename}>
                <button className="motif-thumb" onClick={() => void props.onApplyLibraryMotif(item)} title={`Use ${item.name}`}>
                  <img src={item.previewUrl} alt="" loading="lazy" />
                </button>
                <div className="motif-meta">
                  <div className="motif-actions">
                    <button className="mini-btn" onClick={() => void props.onApplyLibraryMotif(item)} disabled={!props.editable}>Use</button>
                    <button className="mini-btn" onClick={() => void props.onAddLibraryMotif(item)}>Add</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** One animation effect as a self-contained card: bold name + enable toggle in
 *  the header, its controls grouped in the body when on. */
function EffectCard({ name, hint, enabled, onToggle, children }: {
  name: string;
  hint?: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={`fx-card${enabled ? " is-on" : ""}`}>
      <button className="fx-head" onClick={() => onToggle(!enabled)}>
        <span className="fx-meta">
          <span className="fx-name">{name}</span>
          {hint && <span className="fx-hint">{hint}</span>}
        </span>
        <span className={`toggle-track${enabled ? " is-on" : ""}`}><span className="toggle-knob" /></span>
      </button>
      {enabled && <div className="fx-body">{children}</div>}
    </div>
  );
}

const FxLabel = ({ children }: { children: React.ReactNode }) => <div className="fx-sublabel">{children}</div>;

function EffectsSection({
  effects,
  onCommitAbsolute,
  onUpdateEffects,
}: {
  effects: LayerEffects;
  onCommitAbsolute: ControlsProps["onCommitAbsolute"];
  onUpdateEffects: ControlsProps["onUpdateEffects"];
}) {
  const dirOpts: [LayerEffects["individualSpin"]["direction"], string][] = [["cw", "Clockwise"], ["ccw", "Counter-cw"]];
  return (
    <section className="group">
      <h2 className="group-title">Motion recipes <span className="gt-line" /></h2>
      <div className="preset-grid">
        {ANIMATION_PRESETS.map((preset) => (
          <button
            key={preset.id}
            className="preset-btn"
            onClick={() => {
              onUpdateEffects(() => cloneEffects(preset.effects));
              if (preset.params) onCommitAbsolute(preset.params);
            }}
            title={preset.hint}
          >
            <span>{preset.name}</span>
          </button>
        ))}
      </div>

      <div style={{ height: 18 }} />
      <h2 className="group-title">Fine tune <span className="gt-line" /></h2>

      <EffectCard name="Individual spin" hint="Each copy turns in place, on its own center." enabled={effects.individualSpin.enabled}
        onToggle={(v) => onUpdateEffects((e) => ({ ...e, individualSpin: { ...e.individualSpin, enabled: v } }))}>
        <ValueSlider label="Period" value={effects.individualSpin.periodSeconds} min={0.5} max={30} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, individualSpin: { ...e.individualSpin, periodSeconds: v } }))} />
        <FxLabel>Direction</FxLabel>
        <RadioGroup value={effects.individualSpin.direction} options={dirOpts}
          onChange={(d) => onUpdateEffects((e) => ({ ...e, individualSpin: { ...e.individualSpin, direction: d } }))} />
        <Toggle label="Stagger around ring" checked={effects.individualSpin.stagger}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, individualSpin: { ...e.individualSpin, stagger: v } }))} />
      </EffectCard>

      <EffectCard name="Composite rotation" hint="The whole design turns around its center." enabled={effects.compositeSpin.enabled}
        onToggle={(v) => onUpdateEffects((e) => ({ ...e, compositeSpin: { ...e.compositeSpin, enabled: v } }))}>
        <ValueSlider label="Period" value={effects.compositeSpin.periodSeconds} min={1} max={60} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, compositeSpin: { ...e.compositeSpin, periodSeconds: v } }))} />
        <FxLabel>Direction</FxLabel>
        <RadioGroup value={effects.compositeSpin.direction} options={dirOpts}
          onChange={(d) => onUpdateEffects((e) => ({ ...e, compositeSpin: { ...e.compositeSpin, direction: d } }))} />
      </EffectCard>

      <EffectCard name="Grow & shrink" hint="Each copy scales up and down in place." enabled={effects.scalePulse.enabled}
        onToggle={(v) => onUpdateEffects((e) => ({ ...e, scalePulse: { ...e.scalePulse, enabled: v } }))}>
        <ValueSlider label="Period" value={effects.scalePulse.periodSeconds} min={0.5} max={20} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, scalePulse: { ...e.scalePulse, periodSeconds: v } }))} />
        <ValueSlider label="Amount" value={effects.scalePulse.amount} min={0.05} max={1} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, scalePulse: { ...e.scalePulse, amount: v } }))} />
        <Toggle label="Stagger around ring" checked={effects.scalePulse.stagger}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, scalePulse: { ...e.scalePulse, stagger: v } }))} />
      </EffectCard>

      <EffectCard name="Radiate from center" hint="Each copy slides outward and back toward the center." enabled={effects.radialPulse.enabled}
        onToggle={(v) => onUpdateEffects((e) => ({ ...e, radialPulse: { ...e.radialPulse, enabled: v } }))}>
        <ValueSlider label="Period" value={effects.radialPulse.periodSeconds} min={0.5} max={20} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, radialPulse: { ...e.radialPulse, periodSeconds: v } }))} />
        <ValueSlider label="Amount" value={effects.radialPulse.amount} min={5} max={300} step={5} fmt={(v) => `${Math.round(v)}px`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, radialPulse: { ...e.radialPulse, amount: v } }))} />
        <Toggle label="Stagger around ring" checked={effects.radialPulse.stagger}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, radialPulse: { ...e.radialPulse, stagger: v } }))} />
      </EffectCard>

      <EffectCard name="Ripple around ring" hint="A wave travels around the ring, copy to copy." enabled={effects.wave.enabled}
        onToggle={(v) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, enabled: v } }))}>
        <ValueSlider label="Period" value={effects.wave.periodSeconds} min={0.5} max={20} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, periodSeconds: v } }))} />
        <ValueSlider label="Width" value={effects.wave.amount} min={5} max={220} step={5} fmt={(v) => `${Math.round(v)}px`}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, amount: v } }))} />
        <ValueSlider label="Waves" value={effects.wave.frequency} min={1} max={16} step={1} fmt={(v) => String(Math.round(v))}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, frequency: Math.round(v) } }))} />
        <FxLabel>Direction</FxLabel>
        <RadioGroup value={effects.wave.direction} options={dirOpts}
          onChange={(d) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, direction: d } }))} />
        <Toggle label="Organic variation" checked={effects.wave.stagger}
          onChange={(v) => onUpdateEffects((e) => ({ ...e, wave: { ...e.wave, stagger: v } }))} />
      </EffectCard>
    </section>
  );
}

function AnimateInspector(props: ControlsProps) {
  const { primary, animationEditable, drawingMotionPath, animationPlaying, onBeginAnimateCenter, onTogglePlayback, onDeleteAnimation, onClearAnimations, clearableCount, onUpdateAnimation, onUpdateEffects } = props;
  const animation = primary!.animation?.type === "centerPath" ? primary!.animation : null;
  const effects = { ...DEFAULT_EFFECTS, ...(primary!.effects ?? {}) };

  return (
    <div className="insp-scroll scroll">
      <section className="group">
        <button className="play-btn" onClick={onTogglePlayback} disabled={!animationEditable}>
          {animationPlaying ? Icon.pause() : Icon.play()} {animationPlaying ? "Pause" : "Play"}
        </button>
        {clearableCount > 0 && (
          <button className="btn btn-ghost anim-clear" onClick={onClearAnimations} style={{ width: "100%", marginTop: 9, justifyContent: "center" }}>
            {Icon.trash({ size: 14 })} Clear {clearableCount > 1 ? `${clearableCount} animations` : "animation"}
          </button>
        )}
      </section>

      {animation || drawingMotionPath ? (
        <>
          <section className="group">
            <h2 className="group-title">Motion path <span className="gt-line" /></h2>
            <div className="anim-actions" style={{ marginBottom: animation ? 15 : 0 }}>
              <button className={`btn${drawingMotionPath ? " btn-accent" : ""}`} onClick={onBeginAnimateCenter}>
                {Icon.pen({ size: 15 })} {drawingMotionPath ? "Drawing… draw on canvas" : animation ? "Redraw path" : "Draw path"}
              </button>
            </div>
            {drawingMotionPath && (
              <div className="empty-note" style={{ padding: "10px 2px 4px", textAlign: "left" }}>
                Draw a stroke on the canvas, starting from the highlighted petal. Every copy will follow it relative to the center.
              </div>
            )}
            {animation && <>
            <ValueSlider label="Duration" value={animation.durationSeconds} min={0.5} max={20} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
              onChange={(v) => onUpdateAnimation((a) => ({ ...a, durationSeconds: v }))} />
            <ValueSlider label="Delay" value={animation.delaySeconds} min={0} max={10} step={0.5} fmt={(v) => `${v.toFixed(1)}s`}
              onChange={(v) => onUpdateAnimation((a) => ({ ...a, delaySeconds: v }))} />
            <div className="ctl">
              <div className="ctl-row"><label className="ctl-label">Easing</label></div>
              <div className="field-select">
                <select value={animation.easing} onChange={(e) => onUpdateAnimation((a) => ({ ...a, easing: e.target.value as CenterPathAnimation["easing"] }))}>
                  <option value="linear">Linear</option>
                  <option value="ease-in">Ease in</option>
                  <option value="ease-out">Ease out</option>
                  <option value="ease-in-out">Ease in-out</option>
                </select>
                {Icon.chevron({ className: "fs-chev" })}
              </div>
            </div>
            <div style={{ height: 12 }} />
            <RadioGroup<CenterPathAnimation["direction"]> value={animation.direction}
              options={[["out", "Out"], ["out-and-back", "Out and back"], ["loop", "Loop"]]}
              onChange={(value) => onUpdateAnimation((a) => {
                const closed = value === "loop" ? true : a.closed;
                return { ...a, direction: value, closed, path: { ...a.path, closed } };
              })} />
            <div style={{ height: 12 }} />
            <div className="group-title" style={{ marginBottom: 8 }}>Orientation <span className="gt-line" /></div>
            <RadioGroup<CenterPathAnimation["orientationMode"]> value={animation.orientationMode}
              options={[["fixed", "Fixed"], ["followPath", "Follow path"]]}
              onChange={(value) => onUpdateAnimation((a) => ({ ...a, orientationMode: value }))} />
            <div style={{ height: 12 }} />
            <button className="danger-link" onClick={onDeleteAnimation}>Delete motion path</button>
            </>}
          </section>
        </>
      ) : (
        <section className="group">
          <button className="btn" onClick={onBeginAnimateCenter} disabled={!animationEditable}>
            {Icon.add({ size: 16 })} Add motion path
          </button>
        </section>
      )}

      <EffectsSection effects={effects} onCommitAbsolute={props.onCommitAbsolute} onUpdateEffects={onUpdateEffects} />

      <RepeatGroups {...props} collapsibleSecondary />
    </div>
  );
}
