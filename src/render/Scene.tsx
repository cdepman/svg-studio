// Renders the document model to SVG elements. The same components drive the
// live canvas and the exported file (via renderToStaticMarkup), so what you
// see is what you export.
//
// A node with modifiers renders its content once into <defs> and places each
// copy with <use>, so a 64-copy ring costs one copy of the geometry. Copies with
// a color shift (echo ramps) can't share paint, so they render inline.
import { memo, type CSSProperties } from "react";
import type { Doc, Monad, Motion, SceneNode, Subpath } from "../model/types";
import { pathsToD } from "../model/pathGeom";
import { toSvg } from "../model/matrix";
import { baseBounds } from "../model/bounds";
import { expandCopies, motionPivot, type Copy } from "../model/modifiers";
import { hasMotion } from "../model/defaults";
import { boxCenter } from "../model/pathGeom";
import { paintAttr, type Tint } from "./paint";
import { motionClass } from "./motionCss";
import { nodeHasEchoMotion } from "../model/echoMotion";

export interface RenderCtx {
  /** Prefix for generated ids so inline (tinted) re-renders stay unique. */
  idp: string;
  tint: Tint | null;
  monads: Monad[];
  /** Live canvas adds hit-test attributes; export omits them. */
  interactive: boolean;
  /** Export: tag echo-animated copies with classes for baked keyframes. */
  bakeEcho?: boolean;
  /** Live canvas: mark echo-animated copies so the animator can find them. */
  liveEcho?: boolean;
}

/** bounds.ts only needs `monads` from the doc. */
function docLike(monads: Monad[]): Doc {
  return { monads } as unknown as Doc;
}

export function clipPathEl(id: string, clip: Subpath[]) {
  return (
    <clipPath id={id}>
      <path d={pathsToD(clip)} />
    </clipPath>
  );
}

function Content({ node, ctx }: { node: SceneNode; ctx: RenderCtx }) {
  switch (node.type) {
    case "path": {
      const s = node.style;
      const fill = paintAttr(s.fill, `${ctx.idp}g${node.id}f`, ctx.tint);
      const stroke = paintAttr(s.stroke, `${ctx.idp}g${node.id}s`, ctx.tint);
      return (
        <>
          {(fill.def || stroke.def) && (
            <defs>
              {fill.def}
              {stroke.def}
            </defs>
          )}
          <path
            d={pathsToD(node.paths)}
            fill={fill.value}
            fillOpacity={s.fillOpacity === 1 ? undefined : s.fillOpacity}
            fillRule={s.fillRule === "evenodd" ? "evenodd" : undefined}
            stroke={stroke.value === "none" ? undefined : stroke.value}
            strokeWidth={s.stroke.kind === "none" ? undefined : s.strokeWidth}
            strokeOpacity={s.strokeOpacity === 1 ? undefined : s.strokeOpacity}
            strokeLinecap={s.stroke.kind === "none" ? undefined : s.lineCap}
            strokeLinejoin={s.stroke.kind === "none" ? undefined : s.lineJoin}
          />
        </>
      );
    }
    case "group":
      return (
        <>
          {node.children.map((c) => (
            <NodeView key={c.id} node={c} ctx={ctx} />
          ))}
        </>
      );
    case "instance": {
      if (!ctx.tint) return <use href={`#mo-${node.monadId}`} />;
      // Tinted: the shared <defs> copy can't be recolored, so render inline.
      const m = ctx.monads.find((x) => x.id === node.monadId);
      if (!m) return null;
      const inner = { ...ctx, idp: `${ctx.idp}${node.id}_` };
      return (
        <>
          {m.children.map((c) => (
            <NodeView key={c.id} node={c} ctx={inner} />
          ))}
        </>
      );
    }
    case "raw":
      return <g dangerouslySetInnerHTML={{ __html: node.markup }} />;
  }
}

/** The node's own transform + clip around its content: the "source" in parent space. */
function Placed({ node, ctx }: { node: SceneNode; ctx: RenderCtx }) {
  const clipId = node.clip ? `${ctx.idp}c${node.id}` : null;
  return (
    <g transform={toSvg(node.transform)}>
      {clipId && <defs>{clipPathEl(clipId, node.clip!)}</defs>}
      <g clipPath={clipId ? `url(#${clipId})` : undefined}>
        <Content node={node} ctx={ctx} />
      </g>
    </g>
  );
}

function around(p: { x: number; y: number }, cls: string | null, style: CSSProperties | undefined, child: JSX.Element) {
  if (!cls) return child;
  return (
    <g transform={`translate(${p.x} ${p.y})`}>
      <g className={cls} style={style}>
        <g transform={`translate(${-p.x} ${-p.y})`}>{child}</g>
      </g>
    </g>
  );
}

function copyMotion(node: SceneNode, motion: Motion | undefined, c: Copy, c0: { x: number; y: number }, child: JSX.Element) {
  if (!motion || !hasMotion(motion)) return child;
  const stag = (period: number): CSSProperties | undefined =>
    motion.stagger && period > 0 ? { animationDelay: `${(-c.phase * period).toFixed(3)}s` } : undefined;
  let out = child;
  // Spin each is never staggered: a delay on a constant-rate spin is just a fixed
  // extra angle per copy, which breaks the ring's symmetry (positive rates double
  // each copy's turn, negative ones cancel it).
  if (motion.copySpin) out = around(c0, motionClass(node.id, "cspin"), undefined, out);
  if (motion.pulse.amount) out = around(c0, motionClass(node.id, "pulse"), stag(motion.pulse.period), out);
  if (motion.radiate.amount) {
    out = (
      <g
        className={motionClass(node.id, "rad")}
        style={{ ...stag(motion.radiate.period), ["--ox" as string]: (c.out.x * motion.radiate.amount).toFixed(2), ["--oy" as string]: (c.out.y * motion.radiate.amount).toFixed(2) }}
      >
        {out}
      </g>
    );
  }
  return out;
}

export function echoClass(nodeId: string, i: number): string {
  return `ea-${nodeId}-${i}`;
}

function NodeViewImpl({ node, ctx }: { node: SceneNode; ctx: RenderCtx }) {
  if (!node.visible) return null;
  const mods = node.modifiers.filter((m) => m.enabled);
  const motion = hasMotion(node.motion) ? node.motion : undefined;
  // The id lets the layers panel show a live preview with <use href="#n-…">.
  const hit = ctx.interactive ? { "data-node-id": node.id, id: `n-${node.id}` } : {};
  const opacity = node.opacity === 1 ? undefined : node.opacity;

  if (!mods.length && !motion) {
    return (
      <g {...hit} opacity={opacity}>
        <Placed node={node} ctx={ctx} />
      </g>
    );
  }

  const base = baseBounds(docLike(ctx.monads), node);
  if (!base) return null;
  const c0 = boxCenter(base);
  const copies = mods.length ? expandCopies(mods, base) : [{ m: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], tint: null, opacity: 1, phase: 0, out: { x: 0, y: -1 } }];
  const defId = `${ctx.idp}b${node.id}`;
  const needsDef = copies.some((c) => !c.tint && !ctx.tint);
  // Echo motion: the live canvas re-poses these copies each frame (useEchoMotion),
  // export animates them with baked keyframes (echoMotionCss).
  const ea = nodeHasEchoMotion(mods, node.motion);

  const rendered = copies.map((c, i) => {
    let body: JSX.Element;
    const tint = c.tint ?? ctx.tint;
    if (tint) {
      const inner: RenderCtx = { ...ctx, tint, idp: `${ctx.idp}${node.id}_${i}_` };
      body = <Placed node={node} ctx={inner} />;
    } else body = <use href={`#${defId}`} />;
    return (
      <g
        key={ea ? `a${i}` : i}
        transform={toSvg(c.m)}
        opacity={c.opacity === 1 ? undefined : c.opacity}
        data-copy={ctx.interactive ? i : undefined}
        data-ea={ea && ctx.liveEcho ? node.id : undefined}
        data-ei={ea && ctx.liveEcho ? i : undefined}
        className={ea && ctx.bakeEcho ? echoClass(node.id, i) : undefined}
      >
        {copyMotion(node, motion, c, c0, body)}
      </g>
    );
  });

  const pivot = motionPivot(mods, base);
  const ring = <g>{rendered}</g>;
  return (
    <g {...hit} opacity={opacity}>
      {needsDef && (
        <defs>
          <g id={defId}>
            <Placed node={node} ctx={ctx} />
          </g>
        </defs>
      )}
      {motion?.spin ? around(pivot, motionClass(node.id, "spin"), undefined, ring) : ring}
    </g>
  );
}

export const NodeView = memo(NodeViewImpl, (a, b) => a.node === b.node && a.ctx.monads === b.ctx.monads && a.ctx.tint === b.ctx.tint && a.ctx.idp === b.ctx.idp && a.ctx.interactive === b.ctx.interactive && a.ctx.bakeEcho === b.ctx.bakeEcho && a.ctx.liveEcho === b.ctx.liveEcho);

/** Monad definitions, shared by every instance via <use href="#mo-…">. */
export const MonadDefs = memo(function MonadDefs({ monads, interactive, echo }: { monads: Monad[]; interactive: boolean; echo?: "live" | "bake" }) {
  return (
    <defs>
      {monads.map((m) => {
        const ctx: RenderCtx = { idp: `M${m.id}_`, tint: null, monads, interactive: false, liveEcho: echo === "live", bakeEcho: echo === "bake" };
        void interactive;
        return (
          <g id={`mo-${m.id}`} key={m.id}>
            {m.children.map((c) => (
              <NodeView key={c.id} node={c} ctx={ctx} />
            ))}
          </g>
        );
      })}
    </defs>
  );
});

export function SceneNodes({ nodes, ctx }: { nodes: SceneNode[]; ctx: RenderCtx }) {
  return (
    <>
      {nodes.map((n) => (
        <NodeView key={n.id} node={n} ctx={ctx} />
      ))}
    </>
  );
}
