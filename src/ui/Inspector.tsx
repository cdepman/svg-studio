// Right-hand inspector: appearance, repeat modifiers and motion for the
// selection, or document settings when nothing is selected.
import { useMemo } from "react";
import { useDocStore } from "../store/docStore";
import type { Doc, EchoModifier, EchoMotion, GradientStop, MirrorModifier, Modifier, ModifierKind, Motion, Paint, PathNode, RadialModifier, ScatterModifier, SceneNode } from "../model/types";
import { findNode, scopeChildren, walk } from "../model/tree";
import { updateInScope } from "../store/sceneOps";
import { DocColor, DocSlider, Section, Segmented, Toggle, IconButton } from "./controls";
import { Icon } from "./icons";
import { defaultEchoMotion, defaultMotion } from "../model/defaults";
import { countCopies } from "../model/modifiers";
import { paintSwatch } from "../render/paint";

const MOD_LABEL: Record<ModifierKind, string> = { radial: "Radial repeat", echo: "Echo stack", mirror: "Mirror", scatter: "Scatter" };
const MOD_ICON: Record<ModifierKind, () => JSX.Element> = { radial: Icon.radial, echo: Icon.echo, mirror: Icon.mirror, scatter: Icon.scatter };

function scopeOf() {
  return useDocStore.getState().scope;
}

/** Edit every selected path (including paths inside selected groups). */
function editPaths(doc: Doc, ids: string[], fn: (p: PathNode) => PathNode): Doc {
  const scope = scopeOf();
  let out = doc;
  for (const id of ids) {
    const n = findNode(scopeChildren(out, scope), id);
    if (!n) continue;
    const targets: string[] = [];
    walk([n], (x) => {
      if (x.type === "path") targets.push(x.id);
    });
    for (const t of targets) out = updateInScope(out, scope, t, (x) => (x.type === "path" ? fn(x) : x));
  }
  return out;
}

function editNode(doc: Doc, id: string, fn: (n: SceneNode) => SceneNode): Doc {
  return updateInScope(doc, scopeOf(), id, fn);
}

function editMod<M extends Modifier>(doc: Doc, id: string, modId: string, patch: (m: M) => Partial<M>): Doc {
  return editNode(doc, id, (n) => ({ ...n, modifiers: n.modifiers.map((m) => (m.id === modId ? ({ ...m, ...patch(m as M) } as Modifier) : m)) }));
}

function editMotion(doc: Doc, id: string, patch: (m: Motion) => Partial<Motion>): Doc {
  return editNode(doc, id, (n) => {
    const cur = n.motion ?? defaultMotion();
    return { ...n, motion: { ...cur, ...patch(cur) } };
  });
}

// --- Paint ------------------------------------------------------------------

function linearFromAngle(deg: number) {
  const r = (deg * Math.PI) / 180;
  return { x1: 0.5 - Math.cos(r) / 2, y1: 0.5 - Math.sin(r) / 2, x2: 0.5 + Math.cos(r) / 2, y2: 0.5 + Math.sin(r) / 2 };
}

function toKind(p: Paint, kind: Paint["kind"]): Paint {
  const c = paintSwatch(p) ?? "#e0607e";
  const stops: GradientStop[] =
    p.kind === "linear" || p.kind === "radial"
      ? p.stops
      : [
          { offset: 0, color: c, opacity: 1 },
          { offset: 1, color: "#ffffff", opacity: 1 },
        ];
  switch (kind) {
    case "none":
      return { kind: "none" };
    case "solid":
      return { kind: "solid", color: c };
    case "linear":
      return { kind: "linear", units: "box", stops, ...linearFromAngle(90) };
    case "radial":
      return { kind: "radial", units: "box", stops, cx: 0.5, cy: 0.5, r: 0.5 };
  }
}

const MAX_SWATCHES = 14;

/** Solid colors already in the design, most used first. */
function designColors(doc: Doc): string[] {
  const uses = new Map<string, number>();
  const count = (n: SceneNode) => {
    if (n.type !== "path") return;
    for (const p of [n.style.fill, n.style.stroke]) {
      if (p.kind !== "solid") continue;
      const c = p.color.toLowerCase();
      uses.set(c, (uses.get(c) ?? 0) + 1);
    }
  };
  walk(doc.children, count);
  for (const m of doc.monads) walk(m.children, count);
  return [...uses].sort((a, b) => b[1] - a[1]).slice(0, MAX_SWATCHES).map(([c]) => c);
}

function DesignColors({ current, label, onPick }: { current: string; label: string; onPick: (c: string) => void }) {
  // While a color is being dragged in the picker, keep the row still.
  const doc = useDocStore((s) => s.gestureBase ?? s.doc);
  const colors = useMemo(() => designColors(doc), [doc]);
  if (colors.length < 2) return null;
  return (
    <div className="design-colors" role="group" aria-label={`${label}: colors in this design`}>
      {colors.map((c) => (
        <button key={c} className={c === current.toLowerCase() ? "on" : ""} style={{ background: c }} title={c} aria-label={c} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

function PaintEditor({ label, paint, apply }: { label: string; paint: Paint; apply: (d: Doc, p: Paint) => Doc }) {
  const set = (p: Paint) => useDocStore.getState().commit((d) => apply(d, p));
  return (
    <div className="paint">
      <div className="row">
        <span className="row-label">{label}</span>
        <Segmented
          value={paint.kind}
          onChange={(k) => set(toKind(paint, k))}
          options={[
            { value: "none", label: "None" },
            { value: "solid", label: "Solid" },
            { value: "linear", label: "Linear" },
            { value: "radial", label: "Radial" },
          ]}
        />
      </div>
      {paint.kind === "solid" && (
        <div className="row">
          <DocColor value={paint.color} apply={(d, c) => apply(d, { kind: "solid", color: c })} />
          <span className="mono">{paint.color}</span>
        </div>
      )}
      {paint.kind === "solid" && (
        <DesignColors current={paint.color} label={label} onPick={(c) => set({ kind: "solid", color: c })} />
      )}
      {(paint.kind === "linear" || paint.kind === "radial") && (
        <>
          <div className="stops">
            {paint.stops.map((s, i) => (
              <div className="stop" key={i}>
                <DocColor value={s.color} apply={(d, c) => apply(d, { ...paint, stops: paint.stops.map((x, j) => (j === i ? { ...x, color: c } : x)) })} />
                <DocSlider
                  label=""
                  value={s.offset * 100}
                  min={0}
                  max={100}
                  apply={(d, v) => apply(d, { ...paint, stops: paint.stops.map((x, j) => (j === i ? { ...x, offset: v / 100 } : x)) })}
                  format={(v) => `${Math.round(v)}%`}
                />
                {paint.stops.length > 2 && (
                  <button className="mini" onClick={() => set({ ...paint, stops: paint.stops.filter((_, j) => j !== i) })}>
                    ×
                  </button>
                )}
              </div>
            ))}
            <button
              className="text-btn"
              onClick={() => {
                const last = paint.stops[paint.stops.length - 1];
                const stops = [...paint.stops.map((s) => ({ ...s, offset: s.offset * 0.8 })), { ...last, offset: 1 }];
                set({ ...paint, stops });
              }}
            >
              + Stop
            </button>
          </div>
          {paint.kind === "linear" && paint.units === "box" && (
            <DocSlider
              label="Angle"
              value={(Math.atan2(paint.y2 - paint.y1, paint.x2 - paint.x1) * 180) / Math.PI}
              min={-180}
              max={180}
              apply={(d, v) => apply(d, { ...paint, ...linearFromAngle(v) })}
              format={(v) => `${Math.round(v)}°`}
            />
          )}
          {paint.kind === "radial" && paint.units === "box" && (
            <DocSlider label="Size" value={paint.r * 100} min={10} max={150} apply={(d, v) => apply(d, { ...paint, r: v / 100 })} format={(v) => `${Math.round(v)}%`} />
          )}
        </>
      )}
    </div>
  );
}

// --- Modifier cards ---------------------------------------------------------

function RadialCard({ id, m }: { id: string; m: RadialModifier }) {
  const e = (patch: (m: RadialModifier) => Partial<RadialModifier>) => (d: Doc) => editMod<RadialModifier>(d, id, m.id, patch);
  return (
    <>
      <DocSlider label="Copies" value={m.count} min={1} max={72} apply={(d, v) => e(() => ({ count: Math.round(v) }))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Push out" value={m.radius} min={-500} max={1000} apply={(d, v) => e(() => ({ radius: v }))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Turn ring" value={m.angle} min={-180} max={180} apply={(d, v) => e(() => ({ angle: v }))(d)} format={(v) => `${Math.round(v)}°`} />
      <DocSlider label="Sweep" value={m.sweep * 360} min={10} max={360} apply={(d, v) => e(() => ({ sweep: v / 360 }))(d)} format={(v) => `${Math.round(v)}°`} />
      <Toggle label="Copies turn with the circle" value={m.rotateCopies} onChange={(v) => useDocStore.getState().commit(e(() => ({ rotateCopies: v })))} />
      <Toggle label="Mirror every other copy" value={m.mirror} onChange={(v) => useDocStore.getState().commit(e(() => ({ mirror: v })))} />
      <Toggle label="Reverse overlap" value={m.reverseOverlap} onChange={(v) => useDocStore.getState().commit(e(() => ({ reverseOverlap: v })))} />
      <p className="hint">Drag the crosshair on the canvas to move the ring's center. Drag the blue knob to turn each copy in place; Turn ring turns the whole ring.</p>
    </>
  );
}

/** New copy count; with lockLength on, spacing rescales so the trail keeps its reach. */
function echoCount(m: EchoModifier, count: number): Partial<EchoModifier> {
  if (!m.lockLength || count === m.count) return { count };
  const sp = m.spacing ?? 1;
  const reach = sp * Math.max(1, m.count - 1);
  return { count, spacing: count > 1 ? Math.min(3, Math.max(0.01, reach / (count - 1))) : sp };
}

function EchoCard({ id, m }: { id: string; m: EchoModifier }) {
  const e = (patch: (m: EchoModifier) => Partial<EchoModifier>) => (d: Doc) => editMod<EchoModifier>(d, id, m.id, patch);
  return (
    <>
      <DocSlider label="Copies" value={m.count} min={1} max={200} apply={(d, v) => e((cur) => echoCount(cur, Math.round(v)))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Spacing" value={(m.spacing ?? 1) * 100} min={1} max={300} step={0.5} apply={(d, v) => e(() => ({ spacing: v / 100 }))(d)} format={(v) => `${v < 10 ? v.toFixed(1) : Math.round(v)}%`} />
      <Toggle label="Keep length when adding copies" value={m.lockLength ?? false} onChange={(v) => useDocStore.getState().commit(e(() => ({ lockLength: v })))} />
      <DocSlider label="Offset X" value={m.dx} min={-60} max={60} step={0.1} apply={(d, v) => e(() => ({ dx: v }))(d)} />
      <DocSlider label="Offset Y" value={m.dy} min={-60} max={60} step={0.1} apply={(d, v) => e(() => ({ dy: v }))(d)} />
      <DocSlider label="Scale step" value={m.scale * 100} min={80} max={110} step={0.1} apply={(d, v) => e(() => ({ scale: v / 100 }))(d)} format={(v) => `${v.toFixed(1)}%`} />
      <DocSlider label="Turn step" value={m.rotate} min={-20} max={20} step={0.1} apply={(d, v) => e(() => ({ rotate: v }))(d)} format={(v) => `${v.toFixed(1)}°`} />
      <div className="row">
        <span className="row-label">Fade to</span>
        <DocColor value={m.colorTo ?? "#ffffff"} apply={(d, c) => e(() => ({ colorTo: c }))(d)} title="Echo fade target color" />
        <Toggle label="" ariaLabel="Enable echo color fade" value={m.colorTo !== null} onChange={(v) => useDocStore.getState().commit(e(() => ({ colorTo: v ? "#ffffff" : null })))} />
      </div>
      {m.colorTo !== null && <DocSlider label="Fade amount" value={m.colorAmount * 100} min={0} max={100} apply={(d, v) => e(() => ({ colorAmount: v / 100 }))(d)} format={(v) => `${Math.round(v)}%`} />}
      <DocSlider label="Last opacity" value={m.opacityTo * 100} min={0} max={100} apply={(d, v) => e(() => ({ opacityTo: v / 100 }))(d)} format={(v) => `${Math.round(v)}%`} />
      <Toggle label="Original on top" value={m.originalOnTop} onChange={(v) => useDocStore.getState().commit(e(() => ({ originalOnTop: v })))} />
    </>
  );
}

function MirrorCard({ id, m }: { id: string; m: MirrorModifier }) {
  const e = (patch: (m: MirrorModifier) => Partial<MirrorModifier>) => (d: Doc) => editMod<MirrorModifier>(d, id, m.id, patch);
  return (
    <>
      <DocSlider label="Axis angle" value={m.angle} min={0} max={180} apply={(d, v) => e(() => ({ angle: v }))(d)} format={(v) => `${Math.round(v)}°`} />
      <p className="hint">Drag the crosshair to move the mirror line.</p>
    </>
  );
}

function ScatterCard({ id, m }: { id: string; m: ScatterModifier }) {
  const e = (patch: (m: ScatterModifier) => Partial<ScatterModifier>) => (d: Doc) => editMod<ScatterModifier>(d, id, m.id, patch);
  return (
    <>
      <DocSlider label="Copies" value={m.count} min={1} max={150} apply={(d, v) => e(() => ({ count: Math.round(v) }))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Inner radius" value={m.innerRadius} min={0} max={2000} apply={(d, v) => e(() => ({ innerRadius: v }))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Outer radius" value={m.outerRadius} min={0} max={3000} apply={(d, v) => e(() => ({ outerRadius: v }))(d)} format={(v) => String(Math.round(v))} />
      <DocSlider label="Min size" value={m.scaleMin * 100} min={5} max={200} apply={(d, v) => e(() => ({ scaleMin: v / 100 }))(d)} format={(v) => `${Math.round(v)}%`} />
      <DocSlider label="Max size" value={m.scaleMax * 100} min={5} max={200} apply={(d, v) => e(() => ({ scaleMax: v / 100 }))(d)} format={(v) => `${Math.round(v)}%`} />
      <DocSlider label="Random turn" value={m.rotateRange} min={0} max={360} apply={(d, v) => e(() => ({ rotateRange: v }))(d)} format={(v) => `${Math.round(v)}°`} />
      <Toggle label="Keep original" value={m.keepOriginal} onChange={(v) => useDocStore.getState().commit(e(() => ({ keepOriginal: v })))} />
      <button className="text-btn" onClick={() => useDocStore.getState().commit(e(() => ({ seed: Math.floor(Math.random() * 1e6) })))}>
        Shuffle
      </button>
    </>
  );
}

function ModifierStack({ node }: { node: SceneNode }) {
  const ds = useDocStore.getState();
  const total = countCopies(node.modifiers);
  return (
    <Section
      title="Repeat"
      right={
        <span className="muted">
          {node.modifiers.length ? `${total} cop${total === 1 ? "y" : "ies"}` : ""}
        </span>
      }
    >
      <div className="add-mods">
        {(["radial", "echo", "mirror", "scatter"] as ModifierKind[]).map((k) => {
          const Ic = MOD_ICON[k];
          return <IconButton key={k} icon={<Ic />} label={k[0].toUpperCase() + k.slice(1)} onClick={() => ds.addModifier(node.id, k)} title={`Add ${MOD_LABEL[k]}`} />;
        })}
      </div>
      {node.modifiers.length > 1 && <p className="hint">Modifiers apply top to bottom: Echo then Radial makes a ring of echo stacks.</p>}
      {node.modifiers.map((m, i) => {
        const Ic = MOD_ICON[m.kind];
        return (
          <div className={m.enabled ? "mod-card" : "mod-card off"} key={m.id}>
            <div className="mod-head">
              <Ic />
              <b>{MOD_LABEL[m.kind]}</b>
              <div className="mod-actions">
                <button className="mini" disabled={i === 0} onClick={() => ds.moveModifier(node.id, m.id, -1)} title="Apply earlier">
                  <Icon.up />
                </button>
                <button className="mini" disabled={i === node.modifiers.length - 1} onClick={() => ds.moveModifier(node.id, m.id, 1)} title="Apply later">
                  <Icon.down />
                </button>
                <button className={m.enabled ? "mini" : "mini dim"} onClick={() => ds.updateModifier(node.id, m.id, { enabled: !m.enabled })} title={m.enabled ? "Turn off" : "Turn on"}>
                  {m.enabled ? <Icon.eye /> : <Icon.eyeOff />}
                </button>
                <button className="mini" onClick={() => ds.removeModifier(node.id, m.id)} title="Remove">
                  <Icon.trash />
                </button>
              </div>
            </div>
            {m.enabled && (
              <div className="mod-body">
                {m.kind === "radial" && <RadialCard id={node.id} m={m} />}
                {m.kind === "echo" && <EchoCard id={node.id} m={m} />}
                {m.kind === "mirror" && <MirrorCard id={node.id} m={m} />}
                {m.kind === "scatter" && <ScatterCard id={node.id} m={m} />}
              </div>
            )}
          </div>
        );
      })}
    </Section>
  );
}

function EchoMotionControls({ node }: { node: SceneNode }) {
  const id = node.id;
  const echo = node.modifiers.find((x): x is EchoModifier => x.kind === "echo")!;
  const em = node.motion?.echo ?? defaultEchoMotion();
  const ed = (patch: (e: EchoMotion) => Partial<EchoMotion>) => (d: Doc) => editMotion(d, id, (c) => {
    const cur = c.echo ?? defaultEchoMotion();
    return { echo: { ...cur, ...patch(cur) } };
  });
  const commit = (patch: (e: EchoMotion) => Partial<EchoMotion>) => useDocStore.getState().commit(ed(patch));
  return (
    <div className="sub-block">
      <div className="row-label">Echo motion</div>
      <Segmented
        value={em.orbit}
        options={[
          { value: "off", label: "Still" },
          { value: "swing", label: "Swing", title: "Trail sways back and forth" },
          { value: "cw", label: "Circle ↻", title: "Trail turns a full circle each loop" },
          { value: "ccw", label: "Circle ↺", title: "Trail turns a full circle the other way" },
        ]}
        onChange={(v) => commit(() => ({ orbit: v }))}
      />
      {em.orbit === "swing" && (
        <DocSlider label="Swing arc" value={em.arc} min={5} max={360} apply={(d, v) => ed(() => ({ arc: v }))(d)} format={(v) => `${Math.round(v)}°`} />
      )}
      <Toggle label="Glide scale step" value={em.scaleTo !== null} onChange={(v) => commit(() => ({ scaleTo: v ? Math.min(1.1, echo.scale + 0.04) : null }))} />
      {em.scaleTo !== null && (
        <DocSlider label="Scale step to" value={em.scaleTo * 100} min={80} max={110} step={0.1} apply={(d, v) => ed(() => ({ scaleTo: v / 100 }))(d)} format={(v) => `${v.toFixed(1)}%`} />
      )}
      <Toggle label="Glide turn step" value={em.rotateTo !== null} onChange={(v) => commit(() => ({ rotateTo: v ? echo.rotate + 3 : null }))} />
      {em.rotateTo !== null && (
        <DocSlider label="Turn step to" value={em.rotateTo} min={-20} max={20} step={0.1} apply={(d, v) => ed(() => ({ rotateTo: v }))(d)} format={(v) => `${v.toFixed(1)}°`} />
      )}
      <Toggle label="Glide spacing" value={em.spacingTo !== null} onChange={(v) => commit(() => ({ spacingTo: v ? (echo.spacing ?? 1) * 0.3 : null }))} />
      {em.spacingTo !== null && (
        <DocSlider label="Spacing to" value={em.spacingTo * 100} min={1} max={300} step={0.5} apply={(d, v) => ed(() => ({ spacingTo: v / 100 }))(d)} format={(v) => `${v < 10 ? v.toFixed(1) : Math.round(v)}%`} />
      )}
      <DocSlider label="Loop time" value={em.period} min={0.5} max={30} step={0.1} apply={(d, v) => ed(() => ({ period: v }))(d)} format={(v) => `${v.toFixed(1)}s`} />
      <p className="hint">Each glide moves from the Echo setting to this value and back once per loop.</p>
    </div>
  );
}

function MotionSection({ node }: { node: SceneNode }) {
  const m = node.motion ?? defaultMotion();
  const id = node.id;
  return (
    <Section title="Motion" defaultOpen={!!node.motion}>
      <DocSlider label="Spin whole" value={m.spin} min={-180} max={180} apply={(d, v) => editMotion(d, id, () => ({ spin: Math.round(v) }))} format={(v) => `${Math.round(v)}°/s`} />
      <DocSlider label="Spin each" value={m.copySpin} min={-360} max={360} apply={(d, v) => editMotion(d, id, () => ({ copySpin: Math.round(v) }))} format={(v) => `${Math.round(v)}°/s`} />
      <DocSlider label="Radiate" value={m.radiate.amount} min={-400} max={400} apply={(d, v) => editMotion(d, id, (c) => ({ radiate: { ...c.radiate, amount: v } }))} format={(v) => String(Math.round(v))} />
      {m.radiate.amount !== 0 && (
        <DocSlider label="Radiate time" value={m.radiate.period} min={0.5} max={20} step={0.1} apply={(d, v) => editMotion(d, id, (c) => ({ radiate: { ...c.radiate, period: v } }))} format={(v) => `${v.toFixed(1)}s`} />
      )}
      <DocSlider label="Pulse" value={m.pulse.amount * 100} min={0} max={100} apply={(d, v) => editMotion(d, id, (c) => ({ pulse: { ...c.pulse, amount: v / 100 } }))} format={(v) => `${Math.round(v)}%`} />
      {m.pulse.amount !== 0 && (
        <DocSlider label="Pulse time" value={m.pulse.period} min={0.5} max={20} step={0.1} apply={(d, v) => editMotion(d, id, (c) => ({ pulse: { ...c.pulse, period: v } }))} format={(v) => `${v.toFixed(1)}s`} />
      )}
      <Toggle label="Ripple around the ring" value={m.stagger} onChange={(v) => useDocStore.getState().commit((d) => editMotion(d, id, () => ({ stagger: v })))} />
      {node.modifiers.some((x) => x.kind === "echo") && <EchoMotionControls node={node} />}
    </Section>
  );
}

function DocumentSection() {
  const doc = useDocStore((s) => s.doc);
  return (
    <Section title="Document">
      <label className="field">
        <span>Name</span>
        <input value={doc.name} onChange={(e) => useDocStore.getState().commit((d) => ({ ...d, name: e.target.value }), "rename")} />
      </label>
      <DocSlider label="Width" value={doc.width} min={200} max={6000} step={10} apply={(d, v) => ({ ...d, width: Math.round(v) })} format={(v) => String(Math.round(v))} />
      <DocSlider label="Height" value={doc.height} min={200} max={6000} step={10} apply={(d, v) => ({ ...d, height: Math.round(v) })} format={(v) => String(Math.round(v))} />
      <div className="row">
        <span className="row-label">Background</span>
        <DocColor value={doc.background ?? "#ffffff"} apply={(d, c) => ({ ...d, background: c })} title="Artboard background color" />
        <Toggle label="" ariaLabel="Show background" value={doc.background !== null} onChange={(v) => useDocStore.getState().commit((d) => ({ ...d, background: v ? "#1d1f2b" : null }))} />
      </div>
      <p className="hint">Select a shape to edit its color, repeats and motion. Draw with the Pencil; pinch with two fingers to zoom; tap with two fingers to undo.</p>
      <p className="hint">Version: {new Date(__APP_BUILD__).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
    </Section>
  );
}

export function Inspector() {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const selection = useDocStore((s) => s.selection);
  const nodes = scopeChildren(doc, scope);
  const selected = selection.map((id) => findNode(nodes, id)).filter(Boolean) as SceneNode[];

  if (!selected.length) {
    return (
      <div className="inspector">
        <DocumentSection />
      </div>
    );
  }

  const paths: PathNode[] = [];
  walk(selected, (n) => {
    if (n.type === "path") paths.push(n);
  });
  const first = paths[0];
  const single = selected.length === 1 ? selected[0] : null;
  const ids = selection;

  return (
    <div className="inspector">
      <div className="insp-title">
        {single ? (
          <input
            value={single.name}
            onChange={(e) => useDocStore.getState().updateNode(single.id, (n) => ({ ...n, name: e.target.value }), `rename:${single.id}`)}
            aria-label="Name"
          />
        ) : (
          <b>{selected.length} selected</b>
        )}
        <span className="muted">{single ? (single.type === "instance" ? "monad" : single.type) : ""}</span>
        <button className="mini" title="Delete selection" onClick={() => useDocStore.getState().deleteSelection()}>
          <Icon.trash />
        </button>
      </div>
      {first && (
        <Section title="Appearance">
          <PaintEditor label="Fill" paint={first.style.fill} apply={(d, p) => editPaths(d, ids, (x) => ({ ...x, style: { ...x.style, fill: p } }))} />
          <PaintEditor label="Stroke" paint={first.style.stroke} apply={(d, p) => editPaths(d, ids, (x) => ({ ...x, style: { ...x.style, stroke: p } }))} />
          {first.style.stroke.kind !== "none" && (
            <DocSlider label="Stroke width" value={first.style.strokeWidth} min={0} max={60} step={0.25} apply={(d, v) => editPaths(d, ids, (x) => ({ ...x, style: { ...x.style, strokeWidth: v } }))} />
          )}
          {first.paths.length > 1 && (
            <Toggle
              label="Holes (even-odd fill)"
              value={first.style.fillRule === "evenodd"}
              onChange={(v) => useDocStore.getState().commit((d) => editPaths(d, ids, (x) => ({ ...x, style: { ...x.style, fillRule: v ? "evenodd" : "nonzero" } })))}
            />
          )}
        </Section>
      )}
      {single && <ModifierStack node={single} />}
      {single && <MotionSection node={single} />}
      <Section title="Layer" defaultOpen={!first}>
        <DocSlider
          label="Opacity"
          value={(single ?? selected[0]).opacity * 100}
          min={0}
          max={100}
          apply={(d, v) => ids.reduce((acc, id) => editNode(acc, id, (n) => ({ ...n, opacity: v / 100 })), d)}
          format={(v) => `${Math.round(v)}%`}
        />
      </Section>
    </div>
  );
}
