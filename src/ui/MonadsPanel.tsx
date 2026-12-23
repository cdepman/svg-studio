// Left panel: every monad as a picture. Drag one onto the canvas, or tap to place it.
// Shows this design's monads, the library shared by all designs, and the starter motifs.
import { useEffect, useMemo, useRef, useState } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { useLibraryStore } from "../store/libraryStore";
import type { LibraryItem } from "../io/library";
import type { Monad } from "../model/types";
import { Icon } from "./icons";
import { PanelHead } from "./controls";
import { monadsFromSvgFile, starterItem, starterLabel, starterNames } from "./fileActions";
import { PieceArt, placeInView, useDragToPlace, useNoScrollWhilePlacing, type Piece } from "./placing";

const matches = (q: string, ...fields: string[]) => {
  const needle = q.trim().toLowerCase();
  return !needle || fields.some((f) => f.toLowerCase().includes(needle));
};

function Tile({ piece, name, active, onMore }: { piece: Piece | null; name: string; active?: boolean; onMore?: () => void }) {
  const drag = useDragToPlace(piece);
  return (
    <div className={active ? "tile active" : "tile"}>
      <button className="tile-art" title={`${name}: drag onto the canvas, or tap to place`} onContextMenu={(e) => e.preventDefault()} {...drag}>
        {piece && <PieceArt piece={piece} />}
      </button>
      {onMore ? (
        <button className="tile-name" title={`Options for ${name}`} aria-expanded={!!active} onClick={onMore}>
          <span>{name}</span>
          <Icon.more />
        </button>
      ) : (
        <div className="tile-name">
          <span>{name}</span>
        </div>
      )}
    </div>
  );
}

/** Reads its motif only once it scrolls into view: some are large. */
function StarterTile({ name }: { name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [item, setItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    let gone = false;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void starterItem(name).then((i) => !gone && setItem(i));
      },
      { rootMargin: "200px" }
    );
    io.observe(ref.current!);
    return () => {
      gone = true;
      io.disconnect();
    };
  }, [name]);
  const piece = useMemo<Piece | null>(() => (item ? { kind: "item", item } : null), [item]);
  return (
    <div ref={ref}>
      <Tile piece={piece} name={starterLabel(name)} />
    </div>
  );
}

function DocMonadOptions({ monad, onClose }: { monad: Monad; onClose: () => void }) {
  const ds = useDocStore.getState();
  const ui = useUiStore.getState();
  return (
    <div className="tile-options">
      <div className="tile-options-head">
        <input type="text" aria-label="Monad name" value={monad.name} onChange={(e) => ds.renameMonad(monad.id, e.target.value)} />
        <button className="mini" title="Close options" onClick={onClose}>
          <Icon.close />
        </button>
      </div>
      <div className="tile-options-row">
        <button
          onClick={() => {
            ds.enterMonad(monad.id);
            ui.requestFit();
            onClose();
          }}
        >
          <Icon.edit /> Edit
        </button>
        <button onClick={() => void useLibraryStore.getState().addDocMonad(monad.id)}>
          <Icon.plus /> Library
        </button>
        <button
          onClick={() => {
            const before = useDocStore.getState().doc.monads.length;
            ds.deleteMonad(monad.id);
            if (useDocStore.getState().doc.monads.length === before) ui.showToast("This monad is still placed somewhere. Delete its copies first.");
            else onClose();
          }}
        >
          <Icon.trash /> Delete
        </button>
      </div>
    </div>
  );
}

function LibraryOptions({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const lib = useLibraryStore.getState();
  const [name, setName] = useState(item.name);
  const [tags, setTags] = useState(item.tags.join(", "));
  const commit = () => {
    const nextTags = [...new Set(tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
    const nextName = name.trim() || item.name;
    if (nextName === item.name && nextTags.join(",") === item.tags.join(",")) return;
    void lib.save({ ...item, name: nextName, tags: nextTags, monad: { ...item.monad, name: nextName } });
  };
  return (
    <div className="tile-options">
      <div className="tile-options-head">
        <input type="text" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} onBlur={commit} />
        <button className="mini" title="Close options" onClick={onClose}>
          <Icon.close />
        </button>
      </div>
      <input type="text" aria-label="Tags" placeholder="Tags, comma separated" value={tags} onChange={(e) => setTags(e.target.value)} onBlur={commit} />
      {item.source && <p className="hint">From {item.source}</p>}
      <div className="tile-options-row">
        <button onClick={() => placeInView({ kind: "item", item })}>
          <Icon.plus /> Place
        </button>
        <button
          onClick={() => {
            if (!confirm(`Remove "${item.name}" from your library? Designs that use it keep their copy.`)) return;
            void lib.remove(item.id);
            onClose();
          }}
        >
          <Icon.trash /> Remove
        </button>
      </div>
    </div>
  );
}

export function MonadsPanel() {
  const ref = useRef<HTMLElement>(null);
  useNoScrollWhilePlacing(ref);
  const monads = useDocStore((s) => s.doc.monads);
  const scope = useDocStore((s) => s.scope);
  const { items, loaded, refresh } = useLibraryStore();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    if (!loaded) void refresh();
  }, [loaded, refresh]);

  const names = useMemo(starterNames, []);
  const tags = useMemo(() => [...new Set(items.flatMap((i) => i.tags))].sort(), [items]);
  const mine = useMemo(() => (tag ? [] : monads.filter((m) => matches(q, m.name))).map((m) => ({ m, piece: { kind: "doc", monad: m } as Piece })), [monads, q, tag]);
  const library = useMemo(
    () => items.filter((i) => (!tag || i.tags.includes(tag)) && matches(q, i.name, i.source ?? "", ...i.tags)).map((i) => ({ i, piece: { kind: "item", item: i } as Piece })),
    [items, q, tag]
  );
  const starters = tag ? [] : names.filter((n) => matches(q, starterLabel(n), n));
  const openMonad = monads.find((m) => m.id === openId);
  const openItem = items.find((i) => i.id === openId);
  const toggle = (id: string) => setOpenId(openId === id ? null : id);

  return (
    <aside className="layers-panel monads-panel" ref={ref}>
      <PanelHead title="Monads">
        <button className="mini" title="Add monads from .svg or .ai files" onClick={() => void monadsFromSvgFile()}>
          <Icon.plus />
        </button>
      </PanelHead>
      <div className="monads-scroll">
        <div className="lib-filter">
          <input type="search" placeholder="Search" aria-label="Search monads" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {tags.length > 0 && (
          <div className="lib-tags">
            {tags.map((t) => (
              <button key={t} className={t === tag ? "on" : ""} onClick={() => setTag(t === tag ? null : t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        <p className="panel-tip">Drag onto the canvas, or tap to place.</p>

        {mine.length > 0 && (
          <>
            <h3 className="tile-head">In this design</h3>
            <div className="tiles">
              {mine.map(({ m, piece }) => (
                <Tile key={m.id} piece={piece} name={m.name} active={openId === m.id || (scope.kind === "monad" && scope.monadId === m.id)} onMore={() => toggle(m.id)} />
              ))}
            </div>
          </>
        )}
        {library.length > 0 && (
          <>
            <h3 className="tile-head">Your library</h3>
            <div className="tiles">
              {library.map(({ i, piece }) => (
                <Tile key={i.id} piece={piece} name={i.name} active={openId === i.id} onMore={() => toggle(i.id)} />
              ))}
            </div>
          </>
        )}
        {starters.length > 0 && (
          <>
            <h3 className="tile-head">Starter motifs</h3>
            <div className="tiles">
              {starters.map((n) => (
                <StarterTile key={n} name={n} />
              ))}
            </div>
          </>
        )}
        {!mine.length && !library.length && !starters.length && <p className="empty">Nothing matches.</p>}
        {!items.length && !q && (
          <p className="hint panel-note">
            To keep something for every design, select it and tap <b>To library</b>.
          </p>
        )}
      </div>
      {openMonad && <DocMonadOptions key={openMonad.id} monad={openMonad} onClose={() => setOpenId(null)} />}
      {!openMonad && openItem && <LibraryOptions key={openItem.id} item={openItem} onClose={() => setOpenId(null)} />}
    </aside>
  );
}
