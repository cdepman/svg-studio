// App chrome: top bar, tool rail, and the contextual action bar above the canvas.
import { useState } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore, type Tool } from "../store/uiStore";
import { Icon } from "./icons";
import { IconButton, Segmented, Slider, Toggle } from "./controls";
import { useLibraryStore } from "../store/libraryStore";
import { exportPngFile, exportRrsFile, exportSvgFile, monadsFromSvgFile, openDocumentFile, placeSvgFile } from "./fileActions";
import { finishPen, penUndo } from "../tools/penTool";
import { applyUpdate } from "../io/appUpdate";
import { SaveToGithub } from "./SaveToGithub";
import { useOverlay } from "../tools/types";
import { deleteAnchor, toggleSmoothSelected } from "../tools/directTool";
import { findNode, scopeChildren } from "../model/tree";

const hasTouch = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;

function Menu({ label, icon, items }: { label: string; icon: JSX.Element; items: { label: string; hint?: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu">
      <IconButton icon={icon} label={label} onClick={() => setOpen(!open)} active={open} />
      {open && (
        <>
          <div className="menu-scrim" onClick={() => setOpen(false)} />
          <div className="menu-pop">
            {items.map((it) => (
              <button
                key={it.label}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
              >
                <b>{it.label}</b>
                {it.hint && <span>{it.hint}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function TopBar() {
  const name = useDocStore((s) => s.doc.name);
  const canUndo = useDocStore((s) => s.past.length > 0 || (!!s.gestureBase && s.gestureBase !== s.doc));
  const canRedo = useDocStore((s) => s.future.length > 0);
  const playing = useUiStore((s) => s.playing);
  const updateReady = useUiStore((s) => s.updateReady);
  const penActive = useOverlay((s) => !!s.pen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const ds = useDocStore.getState();
  const ui = useUiStore.getState();
  return (
    <header className="topbar">
      <IconButton icon={<Icon.grid />} label="Gallery" onClick={() => ui.togglePanel("galleryOpen", true)} />
      <input className="doc-name" value={name} onChange={(e) => ds.commit((d) => ({ ...d, name: e.target.value }), "rename")} aria-label="Document name" />
      <div className="spacer" />
      {updateReady && (
        <button className="text-btn" title="A new version is ready. Your work is saved first." onClick={() => void applyUpdate()}>
          Update
        </button>
      )}
      <IconButton icon={<Icon.undo />} title="Undo (two-finger tap)" disabled={!canUndo && !penActive} onClick={() => penUndo() || ds.undo()} />
      <IconButton icon={<Icon.redo />} title="Redo (three-finger tap)" disabled={!canRedo} onClick={() => ds.redo()} />
      <IconButton icon={playing ? <Icon.pause /> : <Icon.play />} title={playing ? "Pause motion" : "Play motion"} onClick={() => ui.setPlaying(!playing)} />
      <IconButton icon={<Icon.fit />} title="Fit to screen" onClick={() => ui.requestFit()} />
      <Menu
        label="Import"
        icon={<Icon.import />}
        items={[
          { label: "Place artwork", hint: "Add an .svg or .ai to this document", run: placeSvgFile },
          { label: "Artwork to monads", hint: "Each piece of an .svg or .ai becomes a monad", run: monadsFromSvgFile },
          { label: "Open as new document", hint: ".svg, .ai or .rrs", run: openDocumentFile },
        ]}
      />
      <Menu
        label="Export"
        icon={<Icon.export />}
        items={[
          { label: "Animated SVG", hint: "Plays in any browser; reopens editable here", run: () => exportSvgFile(true) },
          { label: "Still SVG", hint: "For Illustrator, Inkscape, print; reopens editable here", run: () => exportSvgFile(false) },
          { label: "PNG", hint: "High resolution still", run: exportPngFile },
          { label: "Project file (.rrs)", hint: "Back up or move this document", run: exportRrsFile },
        ]}
      />
      <SaveToGithub />
      <IconButton icon={<Icon.sliders />} title="Inspector" active={inspectorOpen} onClick={() => ui.togglePanel("inspectorOpen")} />
    </header>
  );
}

const TOOLS: { id: Tool; label: string; icon: () => JSX.Element; key: string }[] = [
  { id: "select", label: "Select", icon: Icon.select, key: "V" },
  { id: "direct", label: "Points", icon: Icon.direct, key: "A" },
  { id: "pencil", label: "Pencil", icon: Icon.pencil, key: "B" },
  { id: "pen", label: "Pen", icon: Icon.pen, key: "P" },
  { id: "shape", label: "Shape", icon: Icon.shape, key: "M" },
];

export function ToolRail() {
  const tool = useUiStore((s) => s.tool);
  const multi = useUiStore((s) => s.multi);
  const settings = useUiStore((s) => s.settings);
  const left = useUiStore((s) => (s.layersOpen ? s.settings.leftTab : null));
  const ui = useUiStore.getState();
  return (
    <nav className="toolrail">
      <button className={left === "monads" ? "tool open" : "tool"} aria-pressed={left === "monads"} onClick={() => ui.toggleLeft("monads")} title="Monads: drag one onto the canvas">
        <Icon.monad />
        <span>Monads</span>
      </button>
      <button className={left === "layers" ? "tool open" : "tool"} aria-pressed={left === "layers"} onClick={() => ui.toggleLeft("layers")} title="Layers">
        <Icon.layers />
        <span>Layers</span>
      </button>
      <div className="rail-sep" />
      {TOOLS.map((t) => (
        <button key={t.id} className={tool === t.id ? "tool on" : "tool"} onClick={() => ui.setTool(t.id)} title={`${t.label} (${t.key})`}>
          <t.icon />
          <span>{t.label}</span>
        </button>
      ))}
      <div className="rail-sep" />
      <button className={multi ? "tool on" : "tool"} onClick={() => ui.setMulti(!multi)} title="Multi-select stays on: taps add to the selection. Or tap the ⇧ puck on the canvas.">
        <Icon.multi />
        <span>Multi</span>
      </button>
      <div className="rail-sep" />
      <label className="swatch" title="Fill for new shapes">
        <input type="color" value={settings.fill} onChange={(e) => ui.setSettings({ fill: e.target.value })} />
        <i style={{ background: settings.fill }} />
        <span>Fill</span>
      </label>
      <label className="swatch stroke" title="Stroke for new lines">
        <input type="color" value={settings.stroke} onChange={(e) => ui.setSettings({ stroke: e.target.value })} />
        <i style={{ borderColor: settings.stroke }} />
        <span>Line</span>
      </label>
    </nav>
  );
}

function SelectionActions() {
  const sel = useDocStore((s) => s.selection);
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const ds = useDocStore.getState();
  if (!sel.length) return null;
  const nodes = scopeChildren(doc, scope);
  const items = sel.map((id) => findNode(nodes, id)).filter(Boolean);
  const one = items.length === 1 ? items[0]! : null;
  const many = items.length > 1;
  const pathsOnly = items.every((n) => n!.type === "path");
  return (
    <>
      <IconButton icon={<Icon.copy />} label="Duplicate" onClick={() => ds.duplicateSelection()} />
      {many && <IconButton icon={<Icon.group />} label="Group" onClick={() => ds.group()} />}
      {one?.type === "group" && <IconButton icon={<Icon.ungroup />} label="Ungroup" onClick={() => ds.ungroupSelection()} />}
      <span className="ctx-sep" />
      {many && (
        <>
          <IconButton icon={<Icon.unite />} label="Unite" onClick={() => ds.boolean("unite")} />
          <IconButton icon={<Icon.subtract />} label="Minus front" onClick={() => ds.boolean("subtract")} />
          <IconButton icon={<Icon.intersect />} label="Intersect" onClick={() => ds.boolean("intersect")} />
          <IconButton icon={<Icon.exclude />} label="Exclude" onClick={() => ds.boolean("exclude")} />
          <IconButton icon={<Icon.divide />} label="Divide" onClick={() => ds.boolean("divide")} />
          {pathsOnly && <IconButton icon={<Icon.compound />} label="Compound" onClick={() => ds.makeCompound()} />}
          <span className="ctx-sep" />
        </>
      )}
      {one?.type === "path" && one.paths.length > 1 && <IconButton icon={<Icon.ungroup />} label="Release compound" onClick={() => ds.releaseCompound()} />}
      {one?.type === "instance" ? (
        <>
          <IconButton
            icon={<Icon.edit />}
            label="Edit monad"
            onClick={() => {
              ds.enterMonad(one.monadId);
              useUiStore.getState().requestFit();
            }}
          />
          <IconButton icon={<Icon.ungroup />} label="Detach" onClick={() => ds.detachInstance()} />
        </>
      ) : (
        <IconButton
          icon={<Icon.monad />}
          label="Make monad"
          onClick={() => {
            ds.makeMonad();
            useUiStore.getState().showToast("Saved as a monad. Find it in the Monads panel.");
          }}
        />
      )}
      <IconButton icon={<Icon.plus />} label="To library" onClick={() => useLibraryStore.getState().addSelection()} />
    </>
  );
}

export function ContextBar() {
  const tool = useUiStore((s) => s.tool);
  const s = useUiStore((st) => st.settings);
  const anchors = useUiStore((st) => st.anchors);
  const nothing = useDocStore((st) => !st.selection.length);
  const ui = useUiStore.getState();
  if (tool === "select" && nothing) return null;
  return (
    <div className="contextbar">
      {tool === "select" && <SelectionActions />}
      {tool === "pencil" && (
        <>
          <Segmented
            value={s.pencilMode}
            onChange={(v) => ui.setSettings({ pencilMode: v })}
            options={[
              { value: "shape", label: "Filled shape", title: "The loop you draw becomes a filled shape" },
              { value: "brush", label: "Brush", title: "Pressure-sensitive filled stroke" },
              { value: "line", label: "Line", title: "Open stroke" },
            ]}
          />
          <Slider label="Smooth" value={s.smoothing} min={0.5} max={12} step={0.5} onChange={(v) => ui.setSettings({ smoothing: v })} />
          {s.pencilMode === "brush" && <Slider label="Size" value={s.brushSize} min={2} max={120} onChange={(v) => ui.setSettings({ brushSize: v })} />}
          {s.pencilMode === "brush" && <Toggle label="Pressure" value={s.pressure} onChange={(v) => ui.setSettings({ pressure: v })} />}
          {s.pencilMode === "line" && <Slider label="Width" value={s.lineWidth} min={0.5} max={60} step={0.5} onChange={(v) => ui.setSettings({ lineWidth: v })} />}
          <Toggle label="Finger draws" value={s.fingerDraws} onChange={(v) => ui.setSettings({ fingerDraws: v })} />
        </>
      )}
      {tool === "pen" && (
        <>
          <span className="ctx-hint">Tap for corners, drag for curves, tap the first point to close.</span>
          <IconButton icon={<Icon.check />} label="Finish open path" onClick={() => finishPen(false)} />
          <Slider label="Line width" value={s.lineWidth} min={0.5} max={60} step={0.5} onChange={(v) => ui.setSettings({ lineWidth: v })} />
        </>
      )}
      {tool === "shape" && (
        <>
          <Segmented
            value={s.shapeKind}
            onChange={(v) => ui.setSettings({ shapeKind: v })}
            options={[
              { value: "ellipse", label: "Ellipse" },
              { value: "rect", label: "Rectangle" },
              { value: "star", label: "Star" },
              { value: "polygon", label: "Polygon" },
            ]}
          />
          {(s.shapeKind === "star" || s.shapeKind === "polygon") && <Slider label="Points" value={s.starPoints} min={3} max={24} onChange={(v) => ui.setSettings({ starPoints: v })} />}
          <span className="ctx-hint">
            {s.shapeKind === "rect" || s.shapeKind === "ellipse"
              ? `Drag from center. ${hasTouch ? "Tap ⇧ puck first" : "Hold Shift"} for a ${s.shapeKind === "rect" ? "square" : "circle"}.`
              : "Drag from the center outward."}
          </span>
        </>
      )}
      {tool === "direct" && (
        <>
          <span className="ctx-hint">
            {anchors.length > 1
              ? `${anchors.length} points selected. Drag any to move together.`
              : `Drag points or handles. Tap outline to add. ${hasTouch ? "Tap ⇧ puck or drag a box" : "Shift-click or drag a box"} for several.`}
          </span>
          {anchors.length > 0 && (
            <>
              <IconButton icon={<Icon.smooth />} label="Smooth / corner" onClick={() => toggleSmoothSelected()} />
              <IconButton icon={<Icon.trash />} label={anchors.length > 1 ? "Delete points" : "Delete point"} onClick={() => deleteAnchor()} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Shown while a monad is open for editing. */
export function ScopeBanner() {
  const name = useDocStore((s) => (s.scope.kind === "monad" ? s.doc.monads.find((m) => s.scope.kind === "monad" && m.id === s.scope.monadId)?.name : undefined));
  if (name === undefined) return null;
  return (
    <div className="scope-banner">
      Editing monad <b>{name}</b>
      <button
        onClick={() => {
          useDocStore.getState().exitMonad();
          useUiStore.getState().requestFit();
        }}
      >
        Done
      </button>
    </div>
  );
}

/** A blank design says how to begin. */
export function EmptyCanvas() {
  const empty = useDocStore((s) => s.scope.kind === "doc" && !s.doc.children.length);
  const booted = useUiStore((s) => s.booted);
  const idle = useUiStore((s) => s.tool === "select");
  const monadsOpen = useUiStore((s) => s.layersOpen && s.settings.leftTab === "monads");
  const busy = useOverlay((s) => s.dragging);
  if (!empty || !booted || !idle || busy) return null;
  const ui = useUiStore.getState();
  return (
    <div className="empty-canvas">
      <h2>Start with a monad</h2>
      <p>{monadsOpen ? "Drag one in from the panel on the left" : "Drag one in from the Monads panel"}, drop in an .svg or .ai file, or draw your own.</p>
      <div>
        {!monadsOpen && (
          <button className="primary" onClick={() => ui.toggleLeft("monads")}>
            <Icon.monad /> Open Monads
          </button>
        )}
        <button className={monadsOpen ? "primary" : "secondary"} onClick={() => ui.setTool("pencil")}>
          <Icon.pencil /> Draw
        </button>
      </div>
    </div>
  );
}
