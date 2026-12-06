// The Archive tab: every SVG under archive/ in the designs repo, with
// thumbnails from archive/_index.json (built by `npm run archive:index`).
// Opening one makes a new editable design on this device; the archive file
// itself never changes.
import { useEffect, useState } from "react";
import { fetchRaw, loadConfig, repoSnapshot, type GithubConfig } from "../io/githubSync";
import { saveFile } from "../io/files";
import { useUiStore } from "../store/uiStore";
import { docFromSvgText, openAsNew } from "./fileActions";

interface Entry {
  path: string;
  size: number;
  thumb: string | null;
}

const INDEX = "archive/_index.json";
const CACHE = "rrs-archive-index";
const BIG = 15e6;

const title = (path: string) => path.replace(/^archive\//, "").replace(/\.svg$/i, "");
const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** The index is ~2.5 MB; keep a copy per version so reopening the tab is instant. */
async function loadIndex(c: GithubConfig, sha: string | undefined): Promise<Map<string, string | null>> {
  const key = `https://cache.local/${c.repo}/${sha ?? "none"}`;
  let text: string | null = null;
  const cache = typeof caches !== "undefined" ? await caches.open(CACHE).catch(() => null) : null;
  if (cache && sha) text = (await (await cache.match(key))?.text()) ?? null;
  if (!text && sha) {
    text = await fetchRaw(c, INDEX);
    if (cache) {
      for (const k of await cache.keys()) await cache.delete(k);
      await cache.put(key, new Response(text));
    }
  }
  const out = new Map<string, string | null>();
  if (text) for (const f of JSON.parse(text).files ?? []) out.set(f.path, f.thumb ?? null);
  return out;
}

export function ArchiveView({ onConnect }: { onConnect: () => void }) {
  const [config] = useState(loadConfig);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const ui = useUiStore.getState();

  useEffect(() => {
    if (!config) return;
    (async () => {
      try {
        const snap = await repoSnapshot(config);
        const thumbs = await loadIndex(config, snap.files.get(INDEX)?.sha);
        const list = [...snap.files]
          .filter(([p]) => p.startsWith("archive/") && /\.svg$/i.test(p))
          .map(([path, f]) => ({ path, size: f.size, thumb: thumbs.get(path) ?? null }))
          .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
        setEntries(list);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [config]);

  if (!config)
    return (
      <div className="archive-empty">
        <p>The archive lives in your GitHub designs repo. Connect it once and every piece shows up here.</p>
        <button className="primary" onClick={onConnect}>
          Connect GitHub
        </button>
      </div>
    );
  if (error) return <p className="empty">Couldn't load the archive: {error}</p>;
  if (!entries) return <p className="empty">Loading the archive…</p>;

  const open = async (e: Entry) => {
    if (busy) return;
    if (e.size > BIG && !confirm(`"${title(e.path)}" is ${mb(e.size)}. Big files can take a minute to open and may be slow to edit on iPad. Open it?`)) return;
    setBusy(e.path);
    try {
      ui.showToast(`Downloading ${title(e.path)}…`);
      const text = await fetchRaw(config, e.path);
      // Let the toast paint before the (blocking) conversion starts.
      await new Promise((r) => setTimeout(r, 30));
      const doc = docFromSvgText(text, e.path.split("/").pop()!);
      await openAsNew({ ...doc, name: title(e.path).split("/").pop()! });
    } catch (err) {
      ui.showToast(`Couldn't open ${title(e.path)}: ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const download = async (e: Entry) => {
    setBusy(e.path);
    try {
      const text = await fetchRaw(config, e.path);
      await saveFile(new Blob([text], { type: "image/svg+xml" }), e.path.split("/").pop()!);
    } catch (err) {
      ui.showToast(`Download failed: ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const needle = q.trim().toLowerCase();
  const shown = needle ? entries.filter((e) => e.path.toLowerCase().includes(needle)) : entries;
  return (
    <>
      <div className="archive-bar">
        <input type="text" placeholder={`Search ${entries.length} pieces`} value={q} onChange={(e) => setQ(e.target.value)} />
        <span>Tap a piece to open an editable copy. The original stays as it is.</span>
      </div>
      <div className="gallery-grid">
        {shown.map((e) => (
          <div key={e.path} className={busy === e.path ? "doc-card busy" : "doc-card"}>
            <button className="doc-thumb archive-thumb" onClick={() => open(e)} disabled={!!busy}>
              {e.thumb ? <img src={e.thumb} alt="" loading="lazy" /> : <span>No preview</span>}
            </button>
            <div className="doc-meta">
              <b title={title(e.path)}>{title(e.path)}</b>
              <span>{mb(e.size)}</span>
              <button className="text-btn small" onClick={() => download(e)} disabled={!!busy} title="Save the original SVG">
                Save
              </button>
            </div>
          </div>
        ))}
        {!shown.length && <p className="empty">Nothing matches "{q}".</p>}
      </div>
    </>
  );
}
