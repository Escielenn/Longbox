/** Reading lists and your own storyline orders: the store's actions for them. */
import { freshItems, newId, newItems, placeItem, sortItems, withPlaces } from '../../lib/lists';
import type { ReadingList, SyncedLists } from '../../lib/types';
import type { Store, StoreActions } from './types';

export interface ListsContext {
  get(): Store;
  /** Change the lists, then rebuild, keep and save them. */
  updateLists(mutate: (l: SyncedLists) => SyncedLists): void;
}

type ListActions = Pick<
  StoreActions,
  'createList' | 'renameList' | 'deleteList' | 'restoreList' | 'addToList' | 'moveListItem' | 'removeListItem' | 'putBackListItem' | 'setStorylineOrder'
>;

export function listActions({ get, updateLists }: ListsContext): ListActions {
  /** Change one reading list, stamping it. */
  function updateList(id: string, mutate: (list: ReadingList, now: number) => ReadingList) {
    const saved = get().lists.lists[id];
    if (!saved) return;
    const list = { ...saved, items: withPlaces(saved.items) };
    const now = Date.now();
    const next = mutate(list, now);
    if (next === list) return;
    updateLists((l) => ({ ...l, lists: { ...l.lists, [id]: { ...next, updatedAt: now } } }));
  }

  return {
    createList(name, items = [], source) {
      const id = newId();
      const now = Date.now();
      const list: ReadingList = { name: name.trim() || 'Reading list', items: newItems(freshItems(items), null, now), createdAt: now, updatedAt: now, nameAt: now };
      if (source) list.source = source;
      updateLists((l) => ({ ...l, lists: { ...l.lists, [id]: list } }));
      return id;
    },

    renameList(id, name) {
      if (!name.trim()) return;
      updateList(id, (list, now) => ({ ...list, name: name.trim(), nameAt: now }));
    },

    deleteList(id) {
      updateList(id, (list, now) => ({ ...list, deleted: true, deletedAt: now }));
    },

    restoreList(id) {
      updateList(id, (list, now) => {
        const { deleted: _gone, ...rest } = list;
        return { ...rest, deletedAt: now };
      });
    },

    addToList(id, items) {
      const list = get().lists.lists[id];
      if (!list) return 0;
      const fresh = freshItems(items, list.items);
      if (fresh.length) updateList(id, (l, now) => ({ ...l, items: [...sortItems(l.items), ...newItems(fresh, l, now)] }));
      return fresh.length;
    },

    moveListItem(id, itemId, place) {
      updateList(id, (list, now) => ({ ...list, items: placeItem(list.items, itemId, place, now) }));
    },

    removeListItem(id, itemId) {
      updateList(id, (list, now) =>
        list.items.some((i) => i.id === itemId) ? { ...list, items: list.items.filter((i) => i.id !== itemId), removed: { ...list.removed, [itemId]: now } } : list,
      );
    },

    putBackListItem(id, item) {
      updateList(id, (list, now) => {
        if (list.items.some((i) => i.id === item.id)) return list;
        const { [item.id]: _gone, ...removed } = list.removed ?? {};
        const next: ReadingList = { ...list, items: sortItems([...list.items, { ...item, at: now }]) };
        if (Object.keys(removed).length) next.removed = removed;
        else delete next.removed;
        return next;
      });
    },

    setStorylineOrder(key, keys) {
      updateLists((l) => ({ ...l, orders: { ...l.orders, [key]: { keys: keys ?? [], updatedAt: Date.now() } } }));
    },
  };
}
