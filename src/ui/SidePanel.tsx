// The right side: a stack of filing tabs down the edge, and the panel they open.
import { useEffect } from "react";
import { useDocStore } from "../store/docStore";
import { useUiStore, type PanelTab } from "../store/uiStore";
import { Icon } from "./icons";
import { LayersPanel } from "./LayersPanel";
import { MonadsPanel } from "./MonadsPanel";
import { DocumentPanel, StylePanel } from "./Inspector";

const TABS: { id: PanelTab; label: string; icon: () => JSX.Element; panel: () => JSX.Element }[] = [
  { id: "monads", label: "Monads", icon: Icon.monad, panel: MonadsPanel },
  { id: "layers", label: "Layers", icon: Icon.layers, panel: LayersPanel },
  { id: "style", label: "Style", icon: Icon.sliders, panel: StylePanel },
  { id: "document", label: "Document", icon: Icon.page, panel: DocumentPanel },
];

export function SidePanel() {
  const open = useUiStore((s) => s.panel);
  const setPanel = useUiStore((s) => s.setPanel);
  const selected = useDocStore((s) => s.selection.length > 0);
  // Document settings are for when nothing is selected; the other tabs stay where you put them.
  useEffect(() => {
    if (selected && useUiStore.getState().panel === "document") setPanel("style");
  }, [selected, setPanel]);
  const tab = TABS.find((t) => t.id === open);
  return (
    <>
      {tab && (
        <aside className="panel" id="side-panel" aria-label={tab.label}>
          <tab.panel />
        </aside>
      )}
      <nav className="file-tabs" aria-label="Panels">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={t.id === open ? "file-tab on" : "file-tab"}
            aria-expanded={t.id === open}
            aria-controls="side-panel"
            title={t.id === open ? `Close ${t.label}` : t.label}
            onClick={() => setPanel(t.id === open ? null : t.id)}
          >
            <t.icon />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}
