/**
 * The store's sync against stand-ins for IndexedDB and Dropbox, for the cases
 * the step 1 review reproduced: Disconnect while Dropbox is still answering,
 * two tabs on one device, settings on a device with nothing stamped yet, and
 * folders inside other folders saved by Longbox 1.0.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { account, gates, idb, net, remote, reset, tokens, uploads } from './testMocks';

vi.mock('../lib/storage', async () => (await import('./testMocks')).storageMock());
vi.mock('../lib/dropbox/api', async () => (await import('./testMocks')).apiMock());
vi.mock('../lib/dropbox/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/dropbox/auth')>()),
  getAppKey: () => 'appkey',
  completeSignInFromUrl: async () => null,
  revokeToken: async () => {},
}));

type StoreHook = typeof import('./store').useStore;

/** A new page load: the store starts from what's on the device. */
async function freshPage(): Promise<StoreHook> {
  vi.resetModules();
  return (await import('./store')).useStore;
}

const fe = (id: string, path: string, root: string) => ({
  id,
  path,
  pathLower: path.toLowerCase(),
  name: path.split('/').pop()!,
  size: 1,
  hash: `h-${id}`,
  modified: '',
  root,
});

beforeEach(() => reset());

describe('Disconnect while Dropbox is still answering (D2)', () => {
  it('never lets the last account’s library reach the next one', async () => {
    // Account A, signed in, with its library cached on this device.
    account.id = 'dbid:A';
    account.email = 'a@example.com';
    tokens.accountId = 'dbid:A';
    idb.set('owner', 'dbid:A');
    idb.set('account', { name: 'A', email: 'a@example.com' });
    const stateA = {
      version: 1,
      settings: { roots: ['/Comics'], gapStart: 'one', comicvineKey: 'a'.repeat(40), updatedAt: 5 },
      reading: { 'id:a1': { read: true, page: 20, pages: 21, updatedAt: 5 } },
      comicOverrides: {},
      seriesOverrides: {},
    };
    idb.set('state', stateA);
    remote.set('/Apps/Longbox/state.json', { body: JSON.stringify(stateA), rev: 1 });
    let release!: () => void;
    gates.set('/Apps/Longbox/state.json', new Promise<void>((r) => (release = r))); // a slow network

    let useStore = await freshPage();
    const booting = useStore.getState().boot();
    await vi.waitFor(() => expect(idb.get('owner')).toBe('dbid:A')); // the boot pull is on its way
    expect(await useStore.getState().signOut()).toBe('done');
    expect(idb.has('state')).toBe(false);
    release();
    await booting;
    await useStore.getState().saveNow(); // the page is hidden or closed
    expect(useStore.getState().phase).toBe('signed-out');
    expect(Object.keys(useStore.getState().state.reading)).toEqual([]);

    // Later, a different Dropbox account connects (a fresh page after the sign-in redirect).
    account.id = 'dbid:B';
    account.email = 'b@example.com';
    tokens.accountId = 'dbid:B';
    tokens.signedIn = true;
    remote.clear();
    uploads.length = 0;
    gates.clear();
    useStore = await freshPage();
    await useStore.getState().boot();
    await useStore.getState().flush();
    const leaked = uploads.filter((u) => u.body.includes('id:a1') || u.body.includes('a'.repeat(40)));
    expect(leaked).toEqual([]);
  });

  it('treats a cached library with no owner and no account on record as someone else’s', async () => {
    idb.set('state', {
      version: 1,
      settings: { roots: ['/Comics'], gapStart: 'one', comicvineKey: 'z'.repeat(40), updatedAt: 5 },
      reading: { 'id:z1': { read: true, page: 3, pages: 3, updatedAt: 5 } },
      comicOverrides: {},
      seriesOverrides: {},
    });
    const useStore = await freshPage();
    await useStore.getState().boot();
    await useStore.getState().flush();
    expect(useStore.getState().state.reading['id:z1']).toBeUndefined();
    expect(uploads.filter((u) => u.body.includes('id:z1'))).toEqual([]);
  });

  it('asks before Disconnect drops a cover choice or storyline not yet in Dropbox', async () => {
    idb.set('owner', 'dbid:B');
    const useStore = await freshPage();
    await useStore.getState().boot();
    net.offline = true;
    useStore.setState({ files: [fe('id:c1', '/C/Saga 001.cbz', '/C')] as never });
    useStore.getState().recordMeta('h-id:c1', { v: 1, info: null, customCover: 10, customCoverAt: 10, scannedAt: 10 });
    expect(await useStore.getState().signOut()).toBe('unsaved');
  });
});

describe('two tabs on one device (D8)', () => {
  it('a stale tab hiding or closing keeps progress another tab saved offline', async () => {
    idb.set('owner', 'dbid:B');
    idb.set('state', { version: 1, settings: { roots: [], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
    remote.set('/Apps/Longbox/state.json', { body: JSON.stringify(idb.get('state')), rev: 1 });

    const tab1 = await freshPage();
    await tab1.getState().boot();
    const tab2 = await freshPage();
    await tab2.getState().boot();

    net.offline = true; // on the train
    tab1.getState().recordPage('id:x', 7, 20);
    await tab1.getState().saveNow(); // tab 1 closes: its progress is only on the device
    await tab2.getState().saveNow(); // then the other, untouched tab is hidden or closed

    net.offline = false;
    const later = await freshPage();
    await later.getState().boot();
    expect(later.getState().state.reading['id:x']?.page).toBe(7);
  });
});

describe('settings on a device with nothing stamped yet (D6)', () => {
  it('picking folders before the first pull keeps the ComicVine key and gap setting', async () => {
    // What the other devices saved: every setting stamped.
    const key = 'k'.repeat(40);
    remote.set('/Apps/Longbox/state.json', {
      body: JSON.stringify({
        version: 1,
        settings: { roots: ['/Comics'], gapStart: 'first-owned', comicvineKey: key, updatedAt: 1000, changedAt: { roots: 1000, gapStart: 900, comicvineKey: 800 } },
        reading: {},
        comicOverrides: {},
        seriesOverrides: {},
      }),
      rev: 3,
    });
    net.offline = true; // a flaky connection while connecting the new phone
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(useStore.getState().phase).toBe('folders');
    await useStore.getState().setRoots(['/Comics']);
    net.offline = false;
    await useStore.getState().flush();
    const saved = JSON.parse(remote.get('/Apps/Longbox/state.json')!.body).settings;
    expect(saved.comicvineKey).toBe(key);
    expect(saved.gapStart).toBe('first-owned');
  });
});

describe('folders inside other folders, saved by 1.0 (D5)', () => {
  it('keeps comics listed only under the inner folder when the overlap is tidied away', async () => {
    idb.set('owner', 'dbid:B');
    // What 1.0 left after scanning ['/', '/Comics']: X under both, Y (added later) only under /Comics.
    idb.set('files', [fe('id:x', '/Comics/X 001.cbz', '/'), fe('id:x', '/Comics/X 001.cbz', '/Comics'), fe('id:y', '/Comics/Y 001.cbz', '/Comics')]);
    idb.set('cursors', { '/': 'cursor-root', '/Comics': 'cursor-comics' });
    idb.set('state', {
      version: 1,
      settings: { roots: ['/', '/Comics'], gapStart: 'one', updatedAt: 1 },
      reading: { 'id:y': { read: false, page: 3, pages: 20, updatedAt: 1 } },
      comicOverrides: {},
      seriesOverrides: {},
    });
    const useStore = await freshPage();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().scan.running).toBe(false));
    expect(useStore.getState().files.map((f) => f.id).sort()).toEqual(['id:x', 'id:y']);
  });

  it('precondition: 1.0 leaves a newly added comic listed only under the inner folder', async () => {
    const { applyScan } = await import('../lib/dropbox/scan');
    const X = (root: string) => fe('id:x', '/Comics/X 001.cbz', root);
    const Y = (root: string) => fe('id:y', '/Comics/Y 001.cbz', root);
    let files = applyScan([], { root: '/', cursor: 'c1', files: [X('/')] });
    files = applyScan(files, { root: '/Comics', cursor: 'c2', files: [X('/Comics')] });
    files = applyScan(files, { root: '/', cursor: 'c3', added: [Y('/')], removedPaths: [] });
    files = applyScan(files, { root: '/Comics', cursor: 'c4', added: [Y('/Comics')], removedPaths: [] });
    expect(files.filter((f) => f.id === 'id:y').map((f) => f.root)).toEqual(['/Comics']);
  });
});

describe('saving, pulling and conflicts (H4)', () => {
  const STATE = '/Apps/Longbox/state.json';
  const blank = () => ({ version: 1, settings: { roots: ['/Comics'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
  const inDropbox = () => JSON.parse(remote.get(STATE)!.body) as { reading: Record<string, { page: number }> };

  it('saves a page you read to Dropbox, and another device picks it up', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    phone.getState().recordPage('id:s1', 12, 24);
    await phone.getState().flush();
    expect(inDropbox().reading['id:s1']?.page).toBe(12);
    await phone.getState().saveNow();

    // The computer: a device of its own, the same Dropbox.
    idb.clear();
    const computer = await freshPage();
    await computer.getState().boot();
    expect(computer.getState().state.reading['id:s1']?.page).toBe(12);
  });

  it('keeps both devices’ reading when they save at the same time', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    // The computer saves its own reading after the phone last looked.
    remote.set(STATE, { body: JSON.stringify({ ...blank(), reading: { 'id:c2': { read: false, page: 5, pages: 30, updatedAt: Date.now() } } }), rev: 2 });
    phone.getState().recordPage('id:p1', 9, 20);
    await phone.getState().flush();
    expect(inDropbox().reading['id:p1']?.page).toBe(9);
    expect(inDropbox().reading['id:c2']?.page).toBe(5);
    expect(phone.getState().state.reading['id:c2']?.page).toBe(5);
    await phone.getState().saveNow();
  });

  it('takes the later reading of the same comic, whichever device saves last', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    phone.getState().recordPage('id:s1', 10, 24);
    // Meanwhile the computer read further, later.
    remote.set(STATE, { body: JSON.stringify({ ...blank(), reading: { 'id:s1': { read: false, page: 15, pages: 24, updatedAt: Date.now() + 60_000 } } }), rev: 2 });
    await phone.getState().flush();
    expect(inDropbox().reading['id:s1']?.page).toBe(15);
    expect(phone.getState().state.reading['id:s1']?.page).toBe(15);
    await phone.getState().saveNow();
  });

  it('keeps what you read offline and sends it once back online', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    net.offline = true;
    phone.getState().recordPage('id:o1', 3, 10);
    await phone.getState().flush();
    expect(phone.getState().sync.status).toBe('offline');
    expect(inDropbox().reading['id:o1']).toBeUndefined();

    net.offline = false;
    await phone.getState().flush();
    expect(inDropbox().reading['id:o1']?.page).toBe(3);
    expect(phone.getState().sync.status).toBe('idle');
    await phone.getState().saveNow();
  });
});

describe('reading lists and storyline orders (F2, C3)', () => {
  const LISTS = '/Apps/Longbox/lists.json';
  const item = (series: string, number: string) => ({ series, number, volume: 2015, year: 2015 });

  it('saves lists to lists.json, apart from the files older versions rewrite', async () => {
    idb.set('owner', 'dbid:B');
    const phone = await freshPage();
    await phone.getState().boot();
    const id = phone.getState().createList('Secret Wars', [item('Secret Wars', '1'), item('Battleworld', '1')]);
    expect(phone.getState().addToList(id, [item('Secret Wars', '1'), item('Secret Wars', '2')])).toBe(1);
    phone.getState().setStorylineOrder('cv-123', ['cv2', 'cv1']);
    await phone.getState().flush();
    const saved = JSON.parse(remote.get(LISTS)!.body);
    expect(saved.lists[id].items.map((i: { series: string; number: string }) => `${i.series} ${i.number}`)).toEqual(['Secret Wars 1', 'Battleworld 1', 'Secret Wars 2']);
    expect(saved.orders['cv-123'].keys).toEqual(['cv2', 'cv1']);
    expect(uploads.some((u) => u.path.endsWith('collection.json') && u.body.includes('Secret Wars'))).toBe(false);
    await phone.getState().saveNow();
  });

  it('keeps lists made on two devices, and a list deleted on one goes on both', async () => {
    idb.set('owner', 'dbid:B');
    const phone = await freshPage();
    await phone.getState().boot();
    const mine = phone.getState().createList('Phone list', [item('Saga', '1')]);
    await phone.getState().flush();
    await phone.getState().saveNow();

    // The computer, its own device, makes a list of its own and deletes the phone's.
    idb.clear();
    const computer = await freshPage();
    await computer.getState().boot();
    expect(computer.getState().library.listsById.get(mine)?.name).toBe('Phone list');
    computer.getState().createList('Computer list', [item('Hellboy', '1')]);
    computer.getState().deleteList(mine);
    await computer.getState().flush();
    expect(computer.getState().library.lists.map((l) => l.name)).toEqual(['Computer list']);
    await computer.getState().saveNow();

    idb.clear();
    const later = await freshPage();
    await later.getState().boot();
    expect(later.getState().library.lists.map((l) => l.name)).toEqual(['Computer list']);
    // Undo brings it back everywhere.
    later.getState().restoreList(mine);
    expect(later.getState().library.lists.map((l) => l.name).sort()).toEqual(['Computer list', 'Phone list']);
    await later.getState().saveNow();
  });

  it('keeps what two devices did to one list while neither saw the other', async () => {
    idb.set('owner', 'dbid:B');
    const phone = await freshPage();
    await phone.getState().boot();
    const id = phone.getState().createList('Wars', [item('Secret Wars', '1'), item('Secret Wars', '2'), item('Secret Wars', '3')]);
    await phone.getState().flush();
    const phoneDisk = new Map(idb);
    const [one, two, three] = phone.getState().lists.lists[id].items.map((i) => i.id);

    // The computer adds an issue and moves the last to the top.
    idb.clear();
    idb.set('owner', 'dbid:B');
    const computer = await freshPage();
    await computer.getState().boot();
    computer.getState().addToList(id, [item('Battleworld', '1')]);
    computer.getState().moveListItem(id, three, { after: null, before: one });
    await computer.getState().flush();

    // The phone, not knowing, renames the list, adds another and takes one out.
    await new Promise((r) => setTimeout(r, 5));
    idb.clear();
    for (const [k, v] of phoneDisk) idb.set(k, v);
    phone.getState().renameList(id, 'Secret Wars');
    phone.getState().addToList(id, [item('Thors', '1')]);
    phone.getState().removeListItem(id, two);
    await phone.getState().flush();

    const saved = JSON.parse(remote.get(LISTS)!.body).lists[id];
    expect(saved.name).toBe('Secret Wars');
    const order = (l: { items: Array<{ series: string; number: string }> }) => l.items.map((i) => `${i.series} ${i.number}`);
    expect(order(saved)).toEqual(['Secret Wars 3', 'Secret Wars 1', 'Battleworld 1', 'Thors 1']);
    expect(order(phone.getState().lists.lists[id])).toEqual(order(saved));
    expect(phone.getState().library.listsById.get(id)?.name).toBe('Secret Wars');
    await phone.getState().saveNow();
  });
});

describe('reading day by day (F9)', () => {
  const STATE = '/Apps/Longbox/state.json';
  const blank = () => ({ version: 1, settings: { roots: ['/Comics'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
  type Saved = { days?: Record<string, Record<string, { pages: number; finished: number }>>; reading: Record<string, { marked?: boolean }> };
  const inDropbox = () => JSON.parse(remote.get(STATE)!.body) as Saved;
  const today = async () => (await import('../lib/saveFile')).dayStamp();

  it('counts the pages you read each day, and each device adds its own', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    for (const p of [0, 1, 2, 3]) phone.getState().recordPage('id:s1', p, 4); // read to the end
    phone.getState().recordPage('id:s1', 1, 4); // back a page: nothing new
    await phone.getState().flush();
    const day = await today();
    expect(Object.values(inDropbox().days![day])).toEqual([{ pages: 4, finished: 1 }]);
    await phone.getState().saveNow();

    idb.clear();
    const computer = await freshPage();
    await computer.getState().boot();
    computer.getState().recordPage('id:c1', 0, 30);
    computer.getState().recordPage('id:c1', 2, 30); // a spread
    computer.getState().recordPage('id:c1', 25, 30); // the slider: just the page it lands on
    computer.getState().settleReading(); // closed, then opened again at once: the same page again isn't more reading
    computer.getState().recordPage('id:c1', 25, 30);
    computer.getState().recordPage('id:c1', 26, 30);
    await computer.getState().flush();
    const counts = Object.values(inDropbox().days![day]);
    expect(counts).toHaveLength(2);
    expect(counts.reduce((n, c) => n + c.pages, 0)).toBe(4 + 1 + 2 + 1 + 1);
    expect(counts.reduce((n, c) => n + c.finished, 0)).toBe(1);
    await computer.getState().saveNow();
  });

  it('notes an issue marked read from a menu, apart from one finished', async () => {
    idb.set('owner', 'dbid:B');
    remote.set(STATE, { body: JSON.stringify(blank()), rev: 1 });
    const phone = await freshPage();
    await phone.getState().boot();
    phone.getState().markRead(['id:m1', 'id:m2'], true);
    phone.getState().recordPage('id:r1', 9, 10);
    await phone.getState().flush();
    const saved = inDropbox();
    expect(saved.reading['id:m1'].marked).toBe(true);
    expect(saved.reading['id:r1'].marked).toBeUndefined();
    expect(Object.values(saved.days![await today()])).toEqual([{ pages: 1, finished: 1 }]); // marking read isn't reading
    const finished = phone.getState().state.reading['id:r1'];
    phone.getState().markRead(['id:r1'], true); // already read: stays as it was
    expect(phone.getState().state.reading['id:r1']).toEqual(finished);
    phone.getState().markRead(['id:m1'], false);
    expect(phone.getState().state.reading['id:m1'].marked).toBeUndefined();
    await phone.getState().saveNow();
  });
});
