// Screen-space overlays: selection frame and handles, modifier handles, anchor
// editing, and live previews. Drawn in screen pixels so handles keep a
// finger/Pencil-friendly size at any zoom.
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { useOverlay } from "../tools/types";
import { modifierHandles, selectionFrame } from "../tools/selectTool";
import { findNode, scopeChildren, worldMatrix } from "../model/tree";
import { chain, toSvg, apply, scale as mScale, translate as mTranslate } from "../model/matrix";
import { pathsToD, subpathToD } from "../model/pathGeom";
import type { Mat, Pt } from "../model/types";
import { baseBounds } from "../model/bounds";
import { transformBox, boxCenter } from "../model/pathGeom";

const HANDLE = 11;

export function Overlays({ size }: { size: { w: number; h: number } }) {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const selection = useDocStore((s) => s.selection);
  const vp = useUiStore((s) => s.viewport);
  const tool = useUiStore((s) => s.tool);
  const anchor = useUiStore((s) => s.anchor);
  const anchors = useUiStore((s) => s.anchors);
  const ov = useOverlay();
  const nodes = scopeChildren(doc, scope);
  const view: Mat = chain(mScale(vp.k), mTranslate(vp.x, vp.y));
  const sp = (p: Pt) => apply(view, p);
  void size;

  const els: JSX.Element[] = [];

  // --- select tool: frame, scale corners, rotate knob, modifier handles
  if (tool === "select" && selection.length) {
    const f = selectionFrame(doc, selection, scope);
    if (f) {
      const a = sp({ x: f.x, y: f.y });
      const b = sp({ x: f.x + f.w, y: f.y + f.h });
      els.push(<rect key="frame" className="ov-frame" x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} />);
      const corners: [string, Pt][] = [
        ["nw", a],
        ["ne", { x: b.x, y: a.y }],
        ["sw", { x: a.x, y: b.y }],
        ["se", b],
      ];
      for (const [k, p] of corners) {
        els.push(<rect key={`h-${k}`} data-handle={`scale:${k}`} className="ov-handle" x={p.x - HANDLE} y={p.y - HANDLE} width={HANDLE * 2} height={HANDLE * 2} rx={4} />);
      }
      const top = { x: (a.x + b.x) / 2, y: a.y - 36 };
      els.push(<line key="rot-l" className="ov-guide" x1={top.x} y1={top.y} x2={top.x} y2={a.y} />);
      els.push(<circle key="rot" data-handle="rotate" className="ov-rotate" cx={top.x} cy={top.y} r={HANDLE} />);
    }
    for (const h of modifierHandles(doc, selection)) {
      const p = sp(h.p);
      // Spoke guide from the ring center to the source.
      const nodeId = h.key.split(":")[1];
      const n = findNode(nodes, nodeId);
      const parentM = n ? worldMatrix(nodes, nodeId) : null;
      if (n && parentM) {
        const bb = baseBounds(doc, n);
        if (bb) {
          const pm = chain(parentM, invertSafe(n.transform));
          const c = sp(apply(pm, boxCenter(bb)));
          els.push(<line key={`${h.key}-g`} className="ov-guide" x1={p.x} y1={p.y} x2={c.x} y2={c.y} />);
        }
      }
      els.push(
        <g key={h.key} data-handle={h.key} className={`ov-mod ov-mod-${h.kind}`}>
          <circle cx={p.x} cy={p.y} r={16} className="ov-mod-hit" />
          <circle cx={p.x} cy={p.y} r={7} />
          <line x1={p.x - 12} x2={p.x + 12} y1={p.y} y2={p.y} />
          <line y1={p.y - 12} y2={p.y + 12} x1={p.x} x2={p.x} />
        </g>
      );
    }
  }

  // --- direct tool: outlines, anchors, handles of the active anchor
  if (tool === "direct") {
    for (const id of selection) {
      const n = findNode(nodes, id);
      if (!n || n.type !== "path") {
        if (n) {
          const bb = baseBounds(doc, n);
          if (bb) {
            const pm = chain(worldMatrix(nodes, id), invertSafe(n.transform));
            const wb = transformBox(pm, bb);
            const a = sp({ x: wb.x, y: wb.y });
            els.push(<rect key={`f-${id}`} className="ov-frame" x={a.x} y={a.y} width={wb.w * vp.k} height={wb.h * vp.k} />);
          }
        }
        continue;
      }
      const m = chain(worldMatrix(nodes, id), view);
      els.push(<path key={`o-${id}`} className="ov-outline" d={pathsToD(n.paths)} transform={toSvg(m)} />);
      n.paths.forEach((subp, si) => {
        subp.segs.forEach((s, i) => {
          const p = apply(m, s);
          const active = anchors.some((a) => a.nodeId === id && a.sub === si && a.index === i);
          const near = anchor && anchor.nodeId === id && anchor.sub === si && Math.abs(anchor.index - i) <= 1;
          if (active || near) {
            for (const [kind, hx, hy] of [
              ["hin", s.ix, s.iy],
              ["hout", s.ox, s.oy],
            ] as const) {
              if (hx === 0 && hy === 0) continue;
              const hp = apply(m, { x: s.x + hx, y: s.y + hy });
              els.push(<line key={`hl-${id}-${si}-${i}-${kind}`} className="ov-hline" x1={p.x} y1={p.y} x2={hp.x} y2={hp.y} />);
              els.push(
                <g key={`h-${id}-${si}-${i}-${kind}`} data-handle={`${kind}:${id}:${si}:${i}`}>
                  <circle className="ov-hit" cx={hp.x} cy={hp.y} r={16} />
                  <circle className="ov-hdot" cx={hp.x} cy={hp.y} r={6} />
                </g>
              );
            }
          }
          els.push(
            <g key={`a-${id}-${si}-${i}`} data-handle={`anchor:${id}:${si}:${i}`}>
              <circle className="ov-hit" cx={p.x} cy={p.y} r={18} />
              <rect className={active ? "ov-anchor active" : "ov-anchor"} x={p.x - 6} y={p.y - 6} width={12} height={12} rx={s.ix || s.iy || s.ox || s.oy ? 6 : 1.5} />
            </g>
          );
        });
      });
    }
  }

  // --- previews
  if (ov.marquee) {
    const a = sp(ov.marquee.a);
    const b = sp(ov.marquee.b);
    els.push(<rect key="mq" className="ov-marquee" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} />);
  }
  if (ov.stroke && ov.stroke.pts.length > 1) {
    const pts = ov.stroke.pts.map(sp);
    const d = "M" + pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L") + (ov.stroke.closed ? "Z" : "");
    els.push(<path key="stroke" className={ov.stroke.closed ? "ov-stroke closed" : "ov-stroke"} d={d} strokeWidth={ov.stroke.closed ? 2 : Math.max(1.5, ov.stroke.width * vp.k)} />);
  }
  if (ov.shape) els.push(<path key="shape" className="ov-shape" d={subpathToD(ov.shape)} transform={toSvg(view)} />);
  if (ov.pen) {
    const segs = ov.pen.segs;
    els.push(<path key="pen" className="ov-pen" d={subpathToD({ closed: false, segs })} transform={toSvg(view)} />);
    const last = segs[segs.length - 1];
    if (ov.pen.hover && last) {
      const a = sp(last);
      const b = sp(ov.pen.hover);
      els.push(<line key="pen-h" className="ov-guide" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />);
    }
    segs.forEach((s, i) => {
      const p = sp(s);
      els.push(<rect key={`pa-${i}`} className={i === 0 ? "ov-anchor first" : "ov-anchor"} x={p.x - 5} y={p.y - 5} width={10} height={10} rx={2} />);
    });
  }

  return <g className="overlays">{els}</g>;
}

function invertSafe(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  const [a, b, c, d, e, f] = m;
  const ia = d / det,
    ib = -b / det,
    ic = -c / det,
    id = a / det;
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}
