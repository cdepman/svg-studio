// Left panel: the layer tree (front on top) and the monad library.
import { useMemo, useRef, useState } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import type { Monad, SceneNode } from "../model/types";
import { findNode, scopeChildren } from "../model/tree";
import { listBounds } from "../model/bounds";
import { Icon } from "./icons";
import { paintSwatch } from "../render/paint";
import { countCopies } from "../model/modifiers";
import { addStarterMonad, starterNames } from "./fileActions";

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
  return (
    <>
      <div
        className={`layer-row${selected ? " sel" : ""}${node.visible ? "" : " hidden"}${dropCls}`}
        data-row-id={node.id}
        data-row-group={node.type === "group" ? "1" : undefined}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={(e) => {
          if (useUiStore.getState().multi || e.shiftKey || e.metaKey) ds.toggleSelect(node.id);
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
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="twisty" />
        )}
        <span className="layer-kind" style={swatch ? { background: swatch } : undefined}>
          {node.type === "instance" ? <Icon.monad /> : node.type === "group" ? <Icon.folder /> : null}
        </span>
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
        {node.motion && (node.motion.spin || node.motion.copySpin || node.motion.radiate.amount || node.motion.pulse.amount) ? <span className="badge motion">↻</span> : null}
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

function LayerTree() {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const nodes = scopeChildren(doc, scope);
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

  return (
    <div className="layer-tree" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => setDrop(null)}>
      {nodes.length === 0 && <p className="empty">Nothing here yet. Draw with the Pencil, or import an SVG.</p>}
      {[...nodes].reverse().map((n) => (
        <Row key={n.id} node={n} depth={0} drop={drop} />
      ))}
    </div>
  );
}

function MonadThumb({ monad, monads }: { monad: Monad; monads: Monad[] }) {
  const box = useMemo(() => listBounds({ monads } as never, monad.children), [monad, monads]);
  if (!box) return <svg className="monad-thumb" />;
  const pad = Math.max(box.w, box.h) * 0.08;
  return (
    <svg className="monad-thumb" viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`}>
      <use href={`#mo-${monad.id}`} />
    </svg>
  );
}

function MonadLibrary() {
  const doc = useDocStore((s) => s.doc);
  return (
    <>
      {doc.monads.length ? <MonadCards /> : (
        <p className="empty">
          No monads yet. Select something you drew and tap <b>Make monad</b>. A monad is reusable: place it as many times as you like, and editing it updates every copy.
        </p>
      )}
      <StarterLibrary />
    </>
  );
}

function StarterLibrary() {
  const names = useMemo(starterNames, []);
  if (!names.length) return null;
  return (
    <>
      <div className="starter-head">Starter motifs</div>
      <div className="starter-list">
        {names.map((n) => (
          <button key={n} onClick={() => addStarterMonad(n)}>
            {n}
          </button>
        ))}
      </div>
    </>
  );
}

function MonadCards() {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const ds = useDocStore.getState();
  const ui = useUiStore.getState();
  return (
    <div className="monad-grid">
      {doc.monads.map((m) => (
        <div key={m.id} className={scope.kind === "monad" && scope.monadId === m.id ? "monad-card active" : "monad-card"}>
          <MonadThumb monad={m} monads={doc.monads} />
          <input className="monad-name" value={m.name} onChange={(e) => ds.renameMonad(m.id, e.target.value)} />
          <div className="monad-actions">
            <button className="text-btn" onClick={() => ds.addMonadInstance(m.id)}>
              Place
            </button>
            <button
              className="text-btn"
              onClick={() => {
                ds.enterMonad(m.id);
                ui.requestFit();
              }}
            >
              Edit
            </button>
            <button
              className="mini"
              onClick={() => {
                const before = useDocStore.getState().doc.monads.length;
                ds.deleteMonad(m.id);
                if (useDocStore.getState().doc.monads.length === before) ui.showToast("This monad is still placed somewhere. Delete its copies first.");
              }}
              title="Delete monad"
            >
              <Icon.trash />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function LayersPanel() {
  const [tab, setTab] = useState<"layers" | "monads">("layers");
  const monadCount = useDocStore((s) => s.doc.monads.length);
  return (
    <div className="layers-panel">
      <div className="tabs">
        <button className={tab === "layers" ? "on" : ""} onClick={() => setTab("layers")}>
          Layers
        </button>
        <button className={tab === "monads" ? "on" : ""} onClick={() => setTab("monads")}>
          Monads{monadCount ? ` (${monadCount})` : ""}
        </button>
      </div>
      {tab === "layers" ? <LayerTree /> : <MonadLibrary />}
    </div>
  );
}
