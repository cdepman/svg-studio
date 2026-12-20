// Settings and "Sync now" for backing designs up to a GitHub repo.
import { useState } from "react";
import { lastSyncTime, loadConfig, saveConfig, sync, testConnection, type GithubConfig } from "../io/githubSync";
import { loadDoc } from "../io/persist";
import { useUiStore } from "../store/uiStore";
import { useDocStore } from "../store/docStore";
import { Icon } from "./icons";

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";

export function GithubSyncPanel({ onClose, onSynced }: { onClose: () => void; onSynced: () => void }) {
  const saved = loadConfig();
  const [repo, setRepo] = useState(saved?.repo ?? "");
  const [branch, setBranch] = useState(saved?.branch ?? "main");
  const [token, setToken] = useState(saved?.token ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(() => {
    const t = saved && lastSyncTime(saved);
    return t ? `Last synced ${new Date(t).toLocaleString()}.` : "";
  });
  const [link, setLink] = useState<string | null>(null);

  const config = (): GithubConfig | null => {
    const r = repo.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(r) || !token.trim()) return null;
    return { repo: r, branch: branch.trim() || "main", token: token.trim(), folder: saved?.folder ?? "studio" };
  };

  const run = async () => {
    const c = config();
    if (!c) {
      setStatus("Enter the repo as owner/name and paste a token.");
      return;
    }
    setBusy(true);
    setLink(null);
    try {
      const info = await testConnection(c);
      saveConfig(c);
      if (!info.private) setStatus("Heads up: this repo is public. Syncing anyway…");
      const rev0 = useDocStore.getState().revision;
      const r = await sync(c, setStatus);
      // If the open document changed on GitHub, show the new version, unless
      // you drew in it while the sync ran: never swap work out from under you.
      const ds = useDocStore.getState();
      if (r.updatedIds.includes(ds.docId) && ds.revision !== rev0) {
        useUiStore.getState().showToast("Kept your latest edits. Sync again to reconcile them.");
      } else if (r.updatedIds.includes(ds.docId)) {
        const doc = await loadDoc(ds.docId);
        if (doc) ds.load(ds.docId, doc);
      }
      const parts = [];
      if (r.pushed) parts.push(`uploaded ${r.pushed}`);
      if (r.pulled) parts.push(`downloaded ${r.pulled}`);
      if (r.conflicts) parts.push(`${r.conflicts} changed in both places (kept both)`);
      setStatus(parts.length ? `Synced: ${parts.join(", ")}.` : "Everything is already up to date.");
      setLink(r.commitUrl);
      onSynced();
    } catch (e) {
      setStatus(`Sync failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = () => {
    if (!confirm("Forget the GitHub token on this device? Your designs stay on GitHub and here.")) return;
    saveConfig(null);
    setToken("");
    setStatus("Disconnected.");
  };

  return (
    <div className="sync-panel">
      <div className="sync-head">
        <h3>Sync with GitHub</h3>
        <button className="mini" onClick={onClose} title="Close">
          <Icon.close />
        </button>
      </div>
      <p className="sync-help">
        A design goes to GitHub when you press Save in its top bar, so drafts stay on this device. After that, Sync now keeps it up to date and brings in changes from your other devices. Designs live in the repo's <code>studio/</code> folder and your monad library to <code>monads/</code>, as SVGs that open in any app and reopen here fully editable. The Archive tab reads <code>archive/</code>. Use a{" "}
        <a href={TOKEN_URL} target="_blank" rel="noreferrer">
          fine-grained token
        </a>{" "}
        with access to just this repo and "Contents: Read and write".
      </p>
      <label className="field">
        Repo
        <input type="text" value={repo} placeholder="you/designs" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setRepo(e.target.value)} />
      </label>
      <label className="field">
        Branch
        <input type="text" value={branch} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setBranch(e.target.value)} />
      </label>
      <label className="field">
        Token
        <input type="password" value={token} placeholder="github_pat_…" autoComplete="off" onChange={(e) => setToken(e.target.value)} />
      </label>
      <div className="sync-actions">
        {saved && (
          <button className="text-btn" onClick={disconnect} disabled={busy}>
            Disconnect
          </button>
        )}
        <div className="spacer" />
        <button className="primary" onClick={run} disabled={busy}>
          {busy ? "Syncing…" : "Sync now"}
        </button>
      </div>
      {status && (
        <p className="sync-status">
          {status}{" "}
          {link && (
            <a href={link} target="_blank" rel="noreferrer">
              View on GitHub
            </a>
          )}
        </p>
      )}
    </div>
  );
}
