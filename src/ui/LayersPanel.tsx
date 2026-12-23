// Left panel: the layer tree, front on top.
import { useEffect, useMemo, useRef, useState } from "react";
import { useDocStore } from "../store/docStore";
import { isAdding, useUiStore } from "../store/uiStore";
import type { SceneNode } from "../model/types";
import { findNode, scopeChildren } from "../model/tree";
import { nodeBounds } from "../model/bounds";
import { groupRuns } from "../io/autoGroup";
import { withScopeChildren } from "../model/tree";
import { Icon } from "./icons";
import { paintSwatch } from "../render/paint";
import { countCopies } from "../model/modifiers";
import { hasMotion } from "../model/defaults";
import { PanelHead } from "./controls";

type Drop = { id: string; where: "before" | "after" | "inside" } | null;

function Row({ node, depth, drop }: { node: SceneNode; depth: number; drop: Drop }) {
  const selection = useDocStore((s) => s.selection);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const ds = useDocStore.getState();
  const selected = selection.includes(node.id);
  const swatch = node.type === "path" ? paintSwatch(node.style.fill) ?? paintSwatch(node.style.stroke) : null;
  const copies = countCopies(node.modifiers);
  const dropCls = drop?.id === node.id ? ` drop-${drop.where}` : "";
  // Selecting something on the canvas opens the groups it sits in, so its row exists to scroll to.
  const holdsSelection = node.type === "group" && selection.some((id) => findNode(node.children, id));
  useEffect(() => {
    if (holdsSelection) setOpen(true);
  }, [holdsSelection]);
  return (
    <>
      <div
        className={`layer-row${selected ? " sel" : ""}${node.visible ? "" : " hidden"}${dropCls}`}
        data-row-id={node.id}
        data-row-group={node.type === "group" ? "1" : undefined}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={(e) => {
          if (isAdding(e.shiftKey) || e.metaKey) ds.toggleSelect(node.id);
          else ds.select([node.id]);
        }}
        onDoubleClick={() => setEditing(true)}
      >
        <span className="grip" data-grip={node.id}>
          <Icon.grip />
        </span>
        {node.type === "group" ? (
          <button
            className="twisty"
            title={open ? "Collapse" : "Expand"}
            aria-expanded={open}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            <svg viewBox="0 0 16 16" className={open ? "open" : undefined} aria-hidden="true">
              <path d="M5.5 3 L11 8 L5.5 13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : (
          <span className="twisty" />
        )}
        <LayerThumb node={node} swatch={swatch} />
        {editing ? (
          <input
            autoFocus
            className="rename"
            defaultValue={node.name}
            onBlur={(e) => {
              ds.updateNode(node.id, (n) => ({ ...n, name: e.target.value || n.name }));
              setEditing(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <span className="layer-name">{node.name}</span>
        )}
        {copies > 1 && <span className="badge">×{copies}</span>}
        {hasMotion(node.motion) ? <span className="badge motion">↻</span> : null}
        <button
          className="mini"
          onClick={(e) => {
            e.stopPropagation();
            ds.updateNode(node.id, (n) => ({ ...n, locked: !n.locked }));
          }}
          title={node.locked ? "Unlock" : "Lock"}
        >
          {node.locked ? <Icon.lock /> : <span className="ghost-icon"><Icon.unlock /></span>}
        </button>
        <button
          className="mini"
          onClick={(e) => {
            e.stopPropagation();
            ds.updateNode(node.id, (n) => ({ ...n, visible: !n.visible }));
          }}
          title={node.visible ? "Hide" : "Show"}
        >
          {node.visible ? <Icon.eye /> : <Icon.eyeOff />}
        </button>
      </div>
      {node.type === "group" && open && [...node.children].reverse().map((c) => <Row key={c.id} node={c} depth={depth + 1} drop={drop} />)}
    </>
  );
}

/** A small live picture of the layer, drawn by pointing at the shape already on the canvas. */
function LayerThumb({ node, swatch }: { node: SceneNode; swatch: string | null }) {
  const monads = useDocStore((s) => s.doc.monads);
  const box = useMemo(() => (node.visible ? nodeBounds({ monads } as never, node, true) : null), [node, monads]);
  const badge = node.type === "instance" ? <Icon.monad /> : node.type === "group" ? <Icon.folder /> : null;
  if (!box || box.w + box.h <= 0)
    return (
      <span className="layer-kind" style={swatch ? { background: swatch } : undefined}>
        {badge}
      </span>
    );
  const pad = Math.max(box.w, box.h) * 0.08 || 1;
  return (
    <span className="layer-thumb">
      <svg viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`}>
        <use href={`#n-${node.id}`} />
      </svg>
      {badge && <span className="layer-thumb-badge">{badge}</span>}
    </span>
  );
}

function LayerTree() {
  const selection = useDocStore((s) => s.selection);
  const treeRef = useRef<HTMLDivElement>(null);
  // Bring the selected layer into view (after any groups around it have opened).
  useEffect(() => {
    const id = selection[selection.length - 1];
    if (!id) return;
    const t = setTimeout(() => treeRef.current?.querySelector(`[data-row-id="${id}"]`)?.scrollIntoView({ block: "nearest" }), 60);
    return () => clearTimeout(t);
  }, [selection]);
  const tidy = () => {
    const ds = useDocStore.getState();
    const before = scopeChildren(ds.doc, ds.scope);
    const after = groupRuns(before);
    if (after === before) return useUiStore.getState().showToast("Nothing to tidy: no repeating runs of shapes here.");
    ds.commit((d) => withScopeChildren(d, ds.scope, after));
    useUiStore.getState().showToast(`Grouped ${before.length} layers into ${after.length}.`);
  };
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const nodes = scopeChildren(doc, scope);
  const canTidy = useMemo(() => nodes.length >= 12 && groupRuns(nodes) !== nodes, [nodes]);
  const [drop, setDrop] = useState<Drop>(null);
  const dragId = useRef<string | null>(null);

  // Pointer-driven reordering (HTML5 drag-and-drop is unreliable with touch).
  const onPointerDown = (e: React.PointerEvent) => {
    const grip = (e.target as Element).closest("[data-grip]");
    if (!grip) return;
    e.preventDefault();
    dragId.current = grip.getAttribute("data-grip");
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragId.current) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-row-id]") as HTMLElement | null;
    if (!el) return setDrop(null);
    const id = el.getAttribute("data-row-id")!;
    if (id === dragId.current) return setDrop(null);
    const r = el.getBoundingClientRect();
    const t = (e.clientY - r.top) / r.height;
    const isGroup = el.hasAttribute("data-row-group");
    setDrop({ id, where: isGroup && t > 0.3 && t < 0.7 ? "inside" : t < 0.5 ? "before" : "after" });
  };
  const onPointerUp = () => {
    const id = dragId.current;
    dragId.current = null;
    if (!id || !drop) return setDrop(null);
    const ds = useDocStore.getState();
    const all = scopeChildren(ds.doc, ds.scope);
    if (drop.where === "inside") {
      const g = findNode(all, drop.id);
      if (g?.type === "group") ds.move(id, g.id, g.children.length);
    } else {
      // The panel shows front-most first, so "before" in the list means "above" in paint order.
      const findParent = (list: SceneNode[], parent: string | null): { parent: string | null; index: number } | null => {
        for (let i = 0; i < list.length; i++) {
          if (list[i].id === drop.id) return { parent, index: i };
          const c = list[i];
          if (c.type === "group") {
            const f = findParent(c.children, c.id);
            if (f) return f;
          }
        }
        return null;
      };
      const loc = findParent(all, null);
      if (loc) ds.move(id, loc.parent, drop.where === "before" ? loc.index + 1 : loc.index);
    }
    setDrop(null);
  };

  const onPointerCancel = () => {
    dragId.current = null;
    setDrop(null);
  };

  return (
    <div className="layer-tree" ref={treeRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
      {nodes.length === 0 && <p className="empty">Nothing here yet. Draw with the Pencil, or drag in a monad.</p>}
      {canTidy && (
        <button className="text-btn tidy-btn" onClick={tidy} title="Group neighbouring shapes that repeat: same-color runs, and motifs drawn several times">
          Tidy {nodes.length} layers into groups
        </button>
      )}
      {[...nodes].reverse().map((n) => (
        <Row key={n.id} node={n} depth={0} drop={drop} />
      ))}
    </div>
  );
}

export function LayersPanel() {
  return (
    <aside className="layers-panel">
      <PanelHead title="Layers" />
      <LayerTree />
    </aside>
  );
}
