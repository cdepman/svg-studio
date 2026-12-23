// A row of finished rings to begin from. Each is a starter motif, already repeated.
import { useEffect, useState } from "react";
import type { LibraryItem } from "../io/library";
import { exportSvg } from "../io/exportSvg";
import { RING_STARTERS, ringDoc, starterItem, starterLabel } from "./fileActions";

const pictures = new Map<string, string>();

function ringPicture(item: LibraryItem): string {
  let src = pictures.get(item.id);
  if (!src) {
    const svg = exportSvg({ ...ringDoc(item), background: null }, { animated: false, background: false, width: 320 });
    src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    pictures.set(item.id, src);
  }
  return src;
}

function Ring({ name, onPick }: { name: string; onPick: (item: LibraryItem) => void }) {
  const [item, setItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    let gone = false;
    void starterItem(name).then((i) => !gone && setItem(i));
    return () => {
      gone = true;
    };
  }, [name]);
  return (
    <button className="ring" disabled={!item} title={`Start from ${starterLabel(name)}`} aria-label={`Start from ${starterLabel(name)}`} onClick={() => item && onPick(item)}>
      {item && <img src={ringPicture(item)} alt="" draggable={false} />}
    </button>
  );
}

export function RingPicker({ count = RING_STARTERS.length, onPick }: { count?: number; onPick: (item: LibraryItem) => void }) {
  return (
    <div className="rings">
      {RING_STARTERS.slice(0, count).map((n) => (
        <Ring key={n} name={n} onPick={onPick} />
      ))}
    </div>
  );
}
