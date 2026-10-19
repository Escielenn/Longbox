import { describe, expect, it } from 'vitest';
import { buildLibrary, nextInStoryline } from './library';
import { applyOrder, freshItems, newItems, placeItem, sortItems } from './lists';
import { listsHaveNews, mergeList, mergeLists } from './merge';
import type { FileEntry, ReadingList, ReadingListItem, SyncedLists } from './types';

const item = (id: string, series: string, number: string, extra: Partial<ReadingListItem> = {}): ReadingListItem => ({ id, series, number, ...extra });
const ids = (l: ReadingList) => l.items.map((i) => i.id);
const wrap = (list: ReadingList): SyncedLists => ({ version: 1, orders: {}, lists: { L: list } });

/** A list as made by this version: every item placed and stamped. */
function made(items: ReadingListItem[], at = 10): ReadingList {
  return { name: 'To read', createdAt: at, updatedAt: at, nameAt: at, items: items.map((i, n) => ({ ...i, pos: n, at })) };
}

describe('merging a reading list made on two devices', () => {
  it('keeps issues added on both, even in lists saved before items had places', () => {
    const base = { name: 'To read', createdAt: 1, items: [item('a', 'Saga', '1')] };
    const phone: ReadingList = { ...base, updatedAt: 100, items: [...base.items, item('b', 'Saga', '2')] };
    const laptop: ReadingList = { ...base, updatedAt: 200, items: [...base.items, item('c', 'Hellboy', '1')] };
    expect(ids(mergeList(phone, laptop))).toEqual(['a', 'b', 'c']);
    // The same on either device.
    expect(mergeList(laptop, phone).items).toEqual(mergeList(phone, laptop).items);
  });

  it('keeps a list deleted on one device deleted when another moves an issue in it later', () => {
    const list = made([item('a', 'Saga', '1'), item('b', 'Saga', '2')]);
    const deleted: ReadingList = { ...list, deleted: true, deletedAt: 50, updatedAt: 50 };
    const moved: ReadingList = { ...list, items: placeItem(list.items, 'b', { after: null, before: 'a' }, 60), updatedAt: 60 };
    const merged = mergeList(moved, deleted);
    expect(merged.deleted).toBe(true);
    expect(ids(merged)).toEqual(['b', 'a']);
    // Brought back afterwards, it's back everywhere.
    const back = mergeList({ ...merged, deleted: undefined, deletedAt: 70, updatedAt: 70 }, deleted);
    expect(back.deleted).toBeUndefined();
  });

  it('keeps a rename on one device and an issue added on the other', () => {
    const list = made([item('a', 'Saga', '1')]);
    const renamed: ReadingList = { ...list, name: 'Saga first', nameAt: 30, updatedAt: 30 };
    const added: ReadingList = { ...list, items: [...list.items, ...newItems([{ series: 'Saga', number: '2' }], list, 40)], updatedAt: 40 };
    const merged = mergeList(added, renamed);
    expect(merged.name).toBe('Saga first');
    expect(merged.items.map((i) => i.number)).toEqual(['1', '2']);
  });

  it('takes out an issue taken out on one device, and keeps one put back after that', () => {
    const list = made([item('a', 'Saga', '1'), item('b', 'Saga', '2'), item('c', 'Saga', '3')]);
    const phone: ReadingList = { ...list, items: list.items.filter((i) => i.id !== 'b'), removed: { b: 20 }, updatedAt: 20 };
    const laptop: ReadingList = { ...list, items: [...list.items, ...newItems([{ series: 'Saga', number: '4' }], list, 25)], updatedAt: 25 };
    const merged = mergeList(laptop, phone);
    expect(merged.items.map((i) => i.number)).toEqual(['1', '3', '4']);
    // Undo on the phone puts it back where it was, past the laptop's copy of the removal.
    const undone: ReadingList = { ...merged, items: sortItems([...merged.items, { ...list.items[1], at: 30 }]), removed: undefined, updatedAt: 30 };
    expect(mergeList(merged, undone).items.map((i) => i.number)).toEqual(['1', '2', '3', '4']);
  });

  it('keeps moves made on two devices at once, and agrees on the order everywhere', () => {
    const list = made(['a', 'b', 'c', 'd'].map((id, n) => item(id, 'Saga', String(n + 1))));
    const phone: ReadingList = { ...list, items: placeItem(list.items, 'd', { after: null, before: 'a' }, 20), updatedAt: 20 };
    const laptop: ReadingList = { ...list, items: placeItem(list.items, 'a', { after: 'b', before: 'c' }, 21), updatedAt: 21 };
    const one = mergeList(phone, laptop);
    expect(ids(one)).toEqual(['d', 'b', 'a', 'c']);
    expect(mergeList(laptop, phone)).toEqual(one);
  });

  it('settles: nothing to save once both sides have it, something when one side knows more', () => {
    const list = made([item('a', 'Saga', '1')]);
    const more: ReadingList = { ...list, items: [...list.items, ...newItems([{ series: 'Saga', number: '2' }], list, 20)], updatedAt: 20 };
    const merged = mergeLists(wrap(more), wrap(list));
    expect(mergeLists(merged, merged)).toEqual(merged);
    expect(listsHaveNews(merged, merged)).toBe(false);
    expect(listsHaveNews(wrap(more), wrap(list))).toBe(true);
    expect(listsHaveNews(wrap(list), merged)).toBe(false);
    // Taking one out is news too.
    const less: ReadingList = { ...more, items: more.items.slice(0, 1), removed: { [more.items[1].id]: 30 }, updatedAt: 30 };
    expect(listsHaveNews(wrap(less), merged)).toBe(true);
  });
});

describe('places in a list', () => {
  const list = made(['a', 'b', 'c'].map((id, n) => item(id, 'Saga', String(n + 1))));

  it('moves to the start, the end and between two', () => {
    expect(ids({ ...list, items: placeItem(list.items, 'c', { after: null, before: 'a' }, 5) })).toEqual(['c', 'a', 'b']);
    expect(ids({ ...list, items: placeItem(list.items, 'a', { after: 'c', before: null }, 5) })).toEqual(['b', 'c', 'a']);
    expect(ids({ ...list, items: placeItem(list.items, 'c', { after: 'a', before: 'b' }, 5) })).toEqual(['a', 'c', 'b']);
  });

  it('makes room when two issues share a place (added on two devices at once)', () => {
    const tied = [...list.items, { ...item('d', 'Saga', '4'), pos: 3, at: 9 }, { ...item('e', 'Saga', '5'), pos: 3, at: 9 }];
    const moved = placeItem(tied, 'a', { after: 'd', before: 'e' }, 20);
    expect(moved.map((i) => i.id)).toEqual(['b', 'c', 'd', 'a', 'e']);
    expect(new Set(moved.map((i) => i.pos)).size).toBe(5);
  });

  it('keeps going after many moves between the same two', () => {
    let items = list.items;
    // Each move halves the room between the two: it runs out (and is made again) many times over.
    for (let i = 0; i < 80; i++) {
      const [moving, other] = i % 2 ? ['b', 'c'] : ['c', 'b'];
      items = placeItem(items, moving, { after: 'a', before: other }, 100 + i);
      expect(items.map((x) => x.id)).toEqual(['a', moving, other]);
    }
  });

  it('adds new issues after the last, each issue once', () => {
    const fresh = freshItems(
      [
        { series: 'Saga', number: '2' },
        { series: 'Saga', number: '4' },
        { series: 'saga', number: '4' },
      ],
      list.items,
    );
    expect(fresh.map((i) => i.number)).toEqual(['4']);
    expect(newItems(fresh, list, 50)).toMatchObject([{ number: '4', pos: 3, at: 50 }]);
  });
});

describe('a list naming an issue twice', () => {
  const f = (n: number): FileEntry => ({
    id: `id:${n}`,
    path: `/C/Saga (2012)/Saga 00${n} (2012).cbz`,
    pathLower: `/c/saga (2012)/saga 00${n} (2012).cbz`,
    name: `Saga 00${n} (2012).cbz`,
    size: 1,
    hash: `h${n}`,
    modified: '',
    root: '/C',
  });

  it('shows it once, so reading on goes forward', () => {
    const lib = buildLibrary({
      files: [1, 2, 3, 4].map(f),
      meta: {},
      reading: {},
      comicOverrides: {},
      seriesOverrides: {},
      cv: {},
      gapStart: 'one',
      lists: {
        D: {
          name: 'Dupes',
          createdAt: 1,
          updatedAt: 1,
          items: ['1', '2', '3', '2', '4'].map((n, i) => item(`i${i}`, 'Saga', n, { volume: 2012 })),
        },
      },
    });
    const list = lib.listsById.get('D')!;
    expect(list.entries.map((e) => (e.kind === 'comic' ? e.comic.label : 'missing'))).toEqual(['Saga #1', 'Saga #2', 'Saga #3', 'Saga #4']);
    const chain: string[] = [];
    for (let at: string | undefined = 'id:1'; at; at = nextInStoryline(list, at)?.next?.id) chain.push(lib.byId.get(at)!.label);
    expect(chain).toEqual(['Saga #1', 'Saga #2', 'Saga #3', 'Saga #4']);
  });
});

describe('applyOrder', () => {
  it('places an entry by any of its keys', () => {
    const entries = [{ k: ['cv1', 'f:x'] }, { k: ['cv2', 'f:y'] }, { k: ['cv3', 'f:z'] }];
    expect(applyOrder(entries, ['f:z', 'f:x'], (e) => e.k).map((e) => e.k[0])).toEqual(['cv3', 'cv1', 'cv2']);
  });
});
