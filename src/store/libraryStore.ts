// The monad library as the UI sees it: a cached list from IndexedDB plus actions.
import { create } from "zustand";
import { deleteLibraryItem, listLibrary, putLibraryItem } from "../io/persist";
import { itemFromMonad, itemFromSelection, monadsToAdd, type LibraryItem } from "../io/library";
import { findMonad, scopeChildren } from "../model/tree";
import { useDocStore } from "./docStore";
import { useUiStore } from "./uiStore";

interface LibraryStore {
  items: LibraryItem[];
  loaded: boolean;
  refresh(): Promise<void>;
  save(item: LibraryItem): Promise<void>;
  remove(id: string): Promise<void>;
  /** Selected shapes → a new library item. The design itself doesn't change. */
  addSelection(): Promise<void>;
  addDocMonad(monadId: string): Promise<void>;
  place(item: LibraryItem): void;
}

export const useLibraryStore = create<LibraryStore>((set, get) => ({
  items: [],
  loaded: false,
  async refresh() {
    try {
      set({ items: await listLibrary(), loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  async save(item) {
    await putLibraryItem(item);
    await get().refresh();
  },
  async remove(id) {
    await deleteLibraryItem(id);
    await get().refresh();
  },
  async addSelection() {
    const ds = useDocStore.getState();
    const item = itemFromSelection(ds.doc, scopeChildren(ds.doc, ds.scope), ds.selection);
    if (!item) return;
    await get().save(item);
    useUiStore.getState().showToast(`Added "${item.name}" to your library (Layers › Monads).`);
  },
  async addDocMonad(monadId) {
    const ds = useDocStore.getState();
    const m = findMonad(ds.doc, monadId);
    if (!m) return;
    await get().save(itemFromMonad(ds.doc, m));
    useUiStore.getState().showToast(`Saved "${m.name}" to your library.`);
  },
  place(item) {
    const ds = useDocStore.getState();
    const add = monadsToAdd(ds.doc, item);
    if (add.length) ds.commit((d) => ({ ...d, monads: [...d.monads, ...add] }));
    useDocStore.getState().addMonadInstance(item.monad.id);
  },
}));
