import { describe, expect, it } from 'vitest';
import { buildLibrary, relinkMovedFiles, relinkReading, surnameSort, type LibraryInput } from './library';
import type { ComicMeta, FileEntry, ReadingRecord } from './types';

function file(path: string, root = '/Comics'): FileEntry {
  return {
    id: `id:${path}`,
    path,
    pathLower: path.toLowerCase(),
    name: path.split('/').pop()!,
    size: 1000,
    hash: `hash:${path}`,
    modified: '2026-01-01T00:00:00Z',
    root,
  };
}

function lib(files: FileEntry[], extra: Partial<LibraryInput> = {}) {
  return buildLibrary({
    files,
    meta: {},
    reading: {},
    comicOverrides: {},
    seriesOverrides: {},
    cv: {},
    gapStart: 'one',
    ...extra,
  });
}

describe('storylines and characters', () => {
  const xmen = [141, 142].map((n) => file(`/Comics/Marvel/Uncanny X-Men (1963)/Uncanny X-Men ${n} (1981).cbr`));
  const saga = [file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz'), file('/Comics/Image/Saga (2012)/Saga 002 (2012).cbz')];
  const arc = {
    id: 55691,
    name: 'Days of Future Past',
    publisher: 'Marvel',
    deck: 'A dark future.',
    description: 'Kitty Pryde travels back.',
    image: null,
    url: null,
    issues: [
      { id: 1, volumeId: 2133, volumeName: 'Uncanny X-Men', number: '141', coverDate: '1981-01-01' },
      { id: 2, volumeId: 2133, volumeName: 'Uncanny X-Men', number: '142', coverDate: '1981-02-01' },
      { id: 3, volumeId: 9999, volumeName: 'Excalibur', number: '52', coverDate: '1992-07-01', image: 'scale_medium/x/e52.jpg' },
    ],
    fetchedAt: 1,
    updatedAt: 1,
  };

  it('maps a ComicVine storyline onto your series by name and year, with the issues you lack', () => {
    const l = lib([...xmen, ...saga], { arcs: { '55691': arc } });
    const st = l.storylinesByKey.get('cv-55691')!;
    expect(st.complete).toBe(true);
    expect(st.entries.map((e) => (e.kind === 'comic' ? e.comic.label : `missing ${e.seriesName} ${e.number}`))).toEqual([
      'Uncanny X-Men #141',
      'Uncanny X-Men #142',
      'missing Excalibur 52',
    ]);
    expect(st.owned).toBe(2);
    expect(st.total).toBe(3);
    expect(st.seriesCount).toBe(2);
    expect(st.seriesKeys).toHaveLength(1);
    expect(st.years).toEqual([1981, 1992]);
    const gap = st.entries[2];
    expect(gap.kind === 'missing' && gap.image).toBe('https://comicvine.gamespot.com/a/uploads/scale_medium/x/e52.jpg');
    expect(l.byId.get(xmen[0].id)!.storylines).toEqual([{ key: 'cv-55691', name: 'Days of Future Past' }]);
  });

  it('keeps a storyline in the order you set, with issues you never placed after their neighbours (C3)', () => {
    const l = lib([...xmen, ...saga], { arcs: { '55691': arc }, orders: { 'cv-55691': { keys: ['cv3', 'cv1'], updatedAt: 5 } } });
    const st = l.storylinesByKey.get('cv-55691')!;
    expect(st.ordered).toBe(true);
    expect(st.entries.map((e) => (e.kind === 'comic' ? e.key : e.id))).toEqual(['cv3', 'cv1', 'cv2']);
    // No keys: back to ComicVine's order.
    const back = lib([...xmen, ...saga], { arcs: { '55691': arc }, orders: { 'cv-55691': { keys: [], updatedAt: 6 } } }).storylinesByKey.get('cv-55691')!;
    expect(back.ordered).toBe(false);
    expect(back.entries.map((e) => (e.kind === 'comic' ? e.key : e.id))).toEqual(['cv1', 'cv2', 'cv3']);
  });

  it('keeps an order set before the whole storyline was fetched, when its issues were known by file', () => {
    const keys = [`f:${xmen[1].id}`, `f:${xmen[0].id}`];
    const st = lib([...xmen, ...saga], { arcs: { '55691': arc }, orders: { 'cv-55691': { keys, updatedAt: 5 } } }).storylinesByKey.get('cv-55691')!;
    expect(st.ordered).toBe(true);
    expect(st.entries.flatMap((e) => (e.kind === 'comic' ? [e.comic.label] : []))).toEqual(['Uncanny X-Men #142', 'Uncanny X-Men #141']);
    // An order none of whose keys are in the storyline isn't one.
    const stale = lib([...xmen, ...saga], { arcs: { '55691': arc }, orders: { 'cv-55691': { keys: ['f:gone'], updatedAt: 5 } } }).storylinesByKey.get('cv-55691')!;
    expect(stale.ordered).toBe(false);
  });

  it('finds a reading list’s issues by file, by ComicVine id, or by series, start year and number (F2)', () => {
    const later = [file('/Comics/Marvel/Uncanny X-Men (2013)/Uncanny X-Men 001 (2013).cbz')];
    const early = file('/Comics/Marvel/Uncanny X-Men (1963)/Uncanny X-Men 001 (1963).cbr');
    const l = lib([...xmen, ...saga, ...later, early], {
      lists: {
        abc: {
          name: 'Mixed',
          createdAt: 1,
          updatedAt: 2,
          items: [
            { id: 'i1', series: 'Saga', number: '2', f: saga[1].id },
            { id: 'i2', series: 'Uncanny X-Men', number: '1', volume: 2013 },
            { id: 'i3', series: 'Uncanny X-Men', number: '1', volume: 1963 },
            { id: 'i4', series: 'Uncanny X-Men', number: '143', volume: 1963 },
            { id: 'i5', series: 'Excalibur', number: '52', volume: 1988 },
          ],
        },
        gone: { name: 'Deleted', createdAt: 1, updatedAt: 3, items: [], deleted: true },
      },
    });
    expect(l.lists.map((x) => x.name)).toEqual(['Mixed']);
    const list = l.listsById.get('abc')!;
    expect(list.entries.map((e) => (e.kind === 'comic' ? e.comic.id : `missing ${e.seriesName} ${e.number}${e.seriesKey ? ' (yours)' : ''}`))).toEqual([
      saga[1].id,
      later[0].id,
      early.id,
      'missing Uncanny X-Men 143 (yours)',
      'missing Excalibur 52',
    ]);
    expect(list.owned).toBe(3);
  });

  it("doesn't put a storyline's issue in a same-named series from another era", () => {
    const later = [file('/Comics/Marvel/Uncanny X-Men (2013)/Uncanny X-Men 141 (2016).cbz')];
    const l = lib([...xmen, ...later], { arcs: { '55691': arc } });
    const ids = l.storylinesByKey.get('cv-55691')!.entries.flatMap((e) => (e.kind === 'comic' ? [e.comic.id] : []));
    expect(ids).toEqual([xmen[0].id, xmen[1].id]);
  });

  it('hides a storyline you took off', () => {
    const l = lib(xmen, { arcs: { '55691': { ...arc, hidden: true } } });
    expect(l.storylines).toHaveLength(0);
  });

  it('groups StoryArc tags across series, in part order', () => {
    const meta = {
      [saga[0].hash]: { v: 1, scannedAt: 1, info: { series: 'Saga', number: '1', storyArc: ['Big Crossover'], storyArcNumber: ['2'], characters: ['Hazel', 'Alana'], creators: {} } },
      [xmen[0].hash]: { v: 1, scannedAt: 1, info: { series: 'Uncanny X-Men', number: '141', storyArc: ['Big Crossover'], storyArcNumber: ['1'], teams: ['X-Men'], characters: ['Kitty Pryde'], creators: {} } },
    } satisfies Record<string, ComicMeta>;
    const l = lib([...xmen, ...saga], { meta });
    const st = l.storylinesByKey.get('tag-big crossover')!;
    expect(st.sources).toEqual(['tags']);
    expect(st.entries.map((e) => (e.kind === 'comic' ? e.comic.label : ''))).toEqual(['Uncanny X-Men #141', 'Saga #1']);
    expect(st.seriesKeys).toHaveLength(2);
    expect(l.charactersByKey.get('hazel')?.comicIds).toEqual([saga[0].id]);
    expect(l.charactersByKey.get('x men')?.team).toBe(true);
  });

  it('uses ComicVine issue details for summaries, casts and storylines', () => {
    const key = lib(xmen).series[0].key;
    const l = lib(xmen, {
      seriesOverrides: { [key]: { cvId: 2133, updatedAt: 1 } },
      cv: {
        '2133': {
          id: 2133,
          name: 'Uncanny X-Men',
          startYear: 1963,
          publisher: 'Marvel',
          countOfIssues: 544,
          issues: ['141', '142'],
          people: [],
          url: null,
          image: null,
          fetchedAt: 1,
          characters: [{ id: 7, name: 'Wolverine', count: 300 }],
          issueIds: { '141': 1, '142': 2 },
          detailV: 1,
        },
      },
      cvIssues: {
        '1': {
          id: 1,
          volumeId: 2133,
          number: '141',
          name: 'Days of Future Past',
          deck: null,
          description: 'Kitty Pryde wakes in 2013.',
          coverDate: '1981-01-01',
          characters: [{ id: 8, name: 'Kitty Pryde' }],
          teams: [{ id: 9, name: 'X-Men' }],
          arcs: [{ id: 55691, name: 'Days of Future Past' }],
          url: null,
          fetchedAt: 1,
        },
      },
    });
    const c141 = l.byId.get(xmen[0].id)!;
    expect(c141.cvIssueId).toBe(1);
    expect(c141.summary).toEqual({ text: 'Kitty Pryde wakes in 2013.', source: 'comicvine' });
    expect(c141.characters).toEqual(['Kitty Pryde']);
    expect(c141.storylines).toEqual([{ key: 'cv-55691', name: 'Days of Future Past' }]);
    const st = l.storylinesByKey.get('cv-55691')!;
    expect(st.complete).toBe(false);
    expect(st.owned).toBe(1);
    const wolverine = l.charactersByKey.get('wolverine')!;
    expect(wolverine.comicIds).toEqual([]);
    expect(wolverine.series).toEqual([{ key, count: 300 }]);
  });
});

describe('ComicVine covers', () => {
  it('gives missing issues and owned comics their ComicVine cover', () => {
    const files = [file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz'), file('/Comics/Image/Saga (2012)/Saga 002 (2012).cbz')];
    const key = lib(files).series[0].key;
    const l = lib(files, {
      seriesOverrides: { [key]: { cvId: 7, updatedAt: 1 } },
      cv: {
        '7': {
          id: 7,
          name: 'Saga',
          startYear: 2012,
          publisher: 'Image',
          countOfIssues: 3,
          issues: ['1', '2', '3'],
          people: [],
          url: null,
          image: null,
          fetchedAt: 1,
          covers: { '1': 'scale_medium/6/1.jpg', '3': 'https://example.com/3.jpg' },
          coversAt: 1,
        },
      },
    });
    const s = l.series[0];
    expect(s.run.missing.map((c) => c.key)).toEqual(['3']);
    expect(s.cvCovers?.['3']).toBe('https://example.com/3.jpg');
    expect(s.comics[0].cvCover).toBe('https://comicvine.gamespot.com/a/uploads/scale_medium/6/1.jpg');
    expect(s.comics[1].cvCover).toBeNull();
  });

  it('has none for unmatched series', () => {
    const s = lib([file('/Comics/Saga/Saga 001.cbz')]).series[0];
    expect(s.cvCovers).toBeNull();
    expect(s.comics[0].cvCover).toBeNull();
  });
});

describe('buildLibrary', () => {
  it('groups a Mylar-style series folder and takes its volume year', () => {
    const l = lib([
      file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz'),
      file('/Comics/Image/Saga (2012)/Saga 002 (2012).cbz'),
      file('/Comics/Image/Saga (2012)/Saga 004 (2012).cbz'),
    ]);
    expect(l.series).toHaveLength(1);
    const s = l.series[0];
    expect(s.name).toBe('Saga');
    expect(s.volumeLabel).toBe('2012');
    expect(s.publisher).toBe('Image');
    expect(s.comics.map((c) => c.number)).toEqual(['1', '2', '4']);
    expect(s.run.missing.map((c) => c.label)).toEqual(['3']);
  });

  it('uses the folder name when files are only numbered', () => {
    const l = lib([file('/Comics/Saga/001.cbz'), file('/Comics/Saga/002.cbz')]);
    expect(l.series).toHaveLength(1);
    expect(l.series[0].name).toBe('Saga');
    expect(l.series[0].comics.map((c) => c.number)).toEqual(['1', '2']);
  });

  it('does not use the library root as a series name', () => {
    const l = lib([file('/Comics/Saga 001.cbz'), file('/Comics/Batman 001.cbz')]);
    expect(l.series.map((s) => s.name).sort()).toEqual(['Batman', 'Saga']);
  });

  it('separates volumes and formats', () => {
    const l = lib([
      file('/Comics/X-Men/X-Men v1 001.cbr'),
      file('/Comics/X-Men/X-Men v2 001.cbr'),
      file('/Comics/X-Men/X-Men Annual 01.cbr'),
      file('/Comics/X-Men/X-Men v01 - Dark Phoenix (TPB).cbr'),
    ]);
    const keys = l.series.map((s) => `${s.name}|${s.volumeLabel ?? ''}|${s.format}`).sort();
    expect(keys).toEqual(['X-Men Annual||annual', 'X-Men|Vol. 1|issue', 'X-Men|Vol. 2|issue', 'X-Men||collected']);
  });

  it('splits two eras of the same title sitting in one folder', () => {
    const l = lib([
      file('/Comics/Batman/Batman 001 (1940).cbr'),
      file('/Comics/Batman/Batman 002 (1940).cbr'),
      file('/Comics/Batman/Batman 001 (2016).cbz'),
      file('/Comics/Batman/Batman 002 (2016).cbz'),
      file('/Comics/Batman/Batman 050 (2018).cbz'),
    ]);
    expect(l.series).toHaveLength(2);
    const labels = l.series.map((s) => `${s.name} ${s.volumeLabel}: ${s.comics.map((c) => c.number).join(',')}`).sort();
    expect(labels).toEqual(['Batman 1940: 1,2', 'Batman 2016: 1,2,50']);
  });

  it('folds undated files into the single dated volume of the same name', () => {
    const l = lib([
      file('/Comics/Hawkeye (2012-2015) #1.cbz'),
      file('/Comics/Hawkeye (2012-2015) #2.cbz'),
      file('/Comics/Hawkeye 3.cbz'),
    ]);
    expect(l.series).toHaveLength(1);
    expect(l.series[0].comics).toHaveLength(3);
  });

  it('prefers ComicInfo metadata and indexes creators', () => {
    const meta: Record<string, ComicMeta> = {
      'hash:/Comics/misc/dfp.cbz': {
        v: 1,
        scannedAt: 1,
        info: {
          series: 'Uncanny X-Men',
          number: '141',
          volume: 1963,
          year: 1981,
          publisher: 'Marvel',
          creators: { writer: ['Chris Claremont'], penciller: ['John Byrne'] },
        },
      },
      'hash:/Comics/misc/dfp2.cbz': {
        v: 1,
        scannedAt: 1,
        info: { series: 'Uncanny X-Men', number: '142', volume: 1963, creators: { writer: ['Chris Claremont'] } },
      },
    };
    const l = lib([file('/Comics/misc/dfp.cbz'), file('/Comics/misc/dfp2.cbz')], { meta });
    expect(l.series).toHaveLength(1);
    expect(l.series[0].name).toBe('Uncanny X-Men');
    expect(l.series[0].volumeLabel).toBe('1963');
    expect(l.series[0].creators.writer).toEqual(['Chris Claremont']);
    const claremont = l.creators.find((c) => c.name === 'Chris Claremont')!;
    expect(claremont.comicIds).toHaveLength(2);
    expect(claremont.roles).toEqual(['writer']);
    expect(l.creators.map((c) => c.name)).toEqual(['John Byrne', 'Chris Claremont']);
  });

  it('tracks reading status and what to read next', () => {
    const files = [1, 2, 3, 4].map((n) => file(`/Comics/Saga/Saga 00${n}.cbz`));
    const reading: Record<string, ReadingRecord> = {
      [files[0].id]: { read: true, page: 21, pages: 22, updatedAt: 10 },
      [files[1].id]: { read: true, page: 21, pages: 22, updatedAt: 20 },
    };
    const s = lib(files, { reading }).series[0];
    expect(s.readCount).toBe(2);
    expect(s.nextUp?.number).toBe('3');
    expect(s.run.cells.map((c) => c.status)).toEqual(['read', 'read', 'unread', 'unread']);

    reading[files[2].id] = { read: false, page: 5, pages: 22, updatedAt: 30 };
    const s2 = lib(files, { reading }).series[0];
    expect(s2.nextUp?.number).toBe('3');
    expect(s2.nextUp?.status).toBe('reading');
    expect(s2.lastActivity).toBe(30);
  });

  it('applies per-series run ranges', () => {
    const files = [57, 58, 500].map((n) => file(`/Comics/ASM (1999)/Amazing Spider-Man ${n}.cbr`));
    const l = lib(files);
    const key = l.series[0].key;
    const ranged = lib(files, { seriesOverrides: { [key]: { ranges: '57-58, 500-501', updatedAt: 1 } } });
    expect(ranged.series[0].run.missing.map((c) => c.label)).toEqual(['501']);
  });
});

describe('relinkReading', () => {
  it('moves a record to a re-uploaded file by content hash', () => {
    const f = file('/Comics/Saga/Saga 001.cbz');
    const moved = { ...f, id: 'id:new' };
    const patch = relinkReading([moved], { [f.id]: { read: true, page: 1, pages: 2, updatedAt: 1, h: f.hash, p: f.path } });
    expect(patch).toEqual({ 'id:new': expect.objectContaining({ read: true }) });
  });
});

describe('surnameSort', () => {
  it('indexes by last name', () => {
    expect(surnameSort('Chris Claremont')).toBe('Claremont Chris');
    expect(surnameSort('Stan Lee Jr.')).toBe('Lee Stan Jr.');
    expect(surnameSort('Moebius')).toBe('Moebius');
  });
});

describe('dated file names, moving issues and publishers', () => {
  it('groups date-first file names into one series with their titles and cover dates', () => {
    const l = lib([
      file('/Comics/1981-01 Uncanny X-Men 141 - Days of Future Past.cbr'),
      file('/Comics/1981-02 Uncanny X-Men 142 - Mind Out of Time.cbr'),
      file('/Comics/1981-04 Uncanny X-Men 144.cbr'),
      file('/Comics/1975-08 Giant-Size X-Men 001.cbr'),
    ]);
    expect(l.series.map((s) => s.name).sort()).toEqual(['Giant-Size X-Men', 'Uncanny X-Men']);
    const xm = l.series.find((s) => s.name === 'Uncanny X-Men')!;
    expect(xm.comics.map((c) => [c.number, c.title, c.year, c.month])).toEqual([
      ['141', 'Days of Future Past', 1981, 1],
      ['142', 'Mind Out of Time', 1981, 2],
      ['144', null, 1981, 4],
    ]);
    expect(xm.run.missing.map((m) => m.label)).toContain('143');
  });

  it('files a moved issue under the exact series it was dropped on', () => {
    const files = [
      file('/Comics/Marvel/Uncanny X-Men (1963)/Uncanny X-Men 141 (1981).cbr'),
      file('/Comics/Marvel/Uncanny X-Men (1963)/Uncanny X-Men 142 (1981).cbr'),
      file('/Comics/Misc/X Men 143.cbr'),
    ];
    const before = lib(files);
    expect(before.series).toHaveLength(2);
    const target = before.series.find((s) => s.comics.length === 2)!;
    const stray = before.series.find((s) => s.comics.length === 1)!;
    expect(stray.name).toBe('X Men');

    const after = lib(files, {
      comicOverrides: { [stray.comics[0].id]: { seriesKey: target.key, series: target.name, updatedAt: 1 } },
      seriesOverrides: { [target.key]: { name: 'X-Men (Claremont era)', updatedAt: 1 } },
    });
    expect(after.series).toHaveLength(1);
    const s = after.series[0];
    expect(s.key).toBe(target.key);
    expect(s.name).toBe('X-Men (Claremont era)');
    expect(s.comics.map((c) => c.number)).toEqual(['141', '142', '143']);
    expect(s.run.missing).toHaveLength(140);
  });

  it('shows spellings of one publisher as one, and merges others by hand', () => {
    const files = ['Avengers 1', 'Thor 1', 'Hulk 1', 'Sgt Fury 1', 'Saga 1', 'Hellboy 1'].map((n) => file(`/Comics/${n}.cbr`));
    const pub: Record<string, string> = {
      'Avengers 1': 'Marvel',
      'Thor 1': 'Marvel Comics',
      'Hulk 1': 'Marvel Entertainment',
      'Sgt Fury 1': 'Atlas Comics',
      'Saga 1': 'Image Comics',
      'Hellboy 1': 'Dark Horse Comics',
    };
    const meta: Record<string, ComicMeta> = {};
    for (const f of files) meta[f.hash] = { v: 1, info: { publisher: pub[f.name.replace('.cbr', '')], creators: {} } as never, scannedAt: 1 };

    const auto = lib(files, { meta });
    expect(auto.publishers.map((p) => p.name)).toEqual(['Atlas', 'Dark Horse', 'Image', 'Marvel']);
    const marvel = auto.publishers.find((p) => p.name === 'Marvel')!;
    expect(marvel.seriesCount).toBe(3);
    expect(marvel.spellings).toEqual(['Marvel', 'Marvel Comics', 'Marvel Entertainment']);
    expect(auto.series.find((s) => s.name === 'Thor')!.publisher).toBe('Marvel');

    const merged = lib(files, { meta, publisherNames: { atlas: 'Marvel' } });
    expect(merged.publishers.map((p) => p.name)).toEqual(['Dark Horse', 'Image', 'Marvel']);
    const m = merged.publishers.find((p) => p.name === 'Marvel')!;
    expect(m.seriesCount).toBe(4);
    expect(m.mergedKeys).toEqual(['atlas']);
    expect(merged.series.find((s) => s.name === 'Sgt Fury')!.publisher).toBe('Marvel');
  });
});

describe('relinkMovedFiles (D9)', () => {
  const file = (id: string, path: string, hash = `h-${id}`): FileEntry => ({ id, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1, hash, modified: '', root: '/C' });

  it('moves reading and corrections to the file re-uploaded at the same path', () => {
    const before = [file('id:old', '/C/Saga 001.cbz', 'h1')];
    const after = [file('id:new', '/C/Saga 001.cbz', 'h2')];
    const out = relinkMovedFiles(before, after, { 'id:old': { read: true, page: 5, pages: 6, updatedAt: 9 } }, { 'id:old': { number: '1', title: 'Chapter One', updatedAt: 8 } });
    expect(out?.reading['id:new']).toMatchObject({ read: true, h: 'h2', p: '/C/Saga 001.cbz' });
    expect(out?.overrides['id:new']).toMatchObject({ title: 'Chapter One', h: 'h2' });
    expect(out?.moved).toEqual(['id:old']);
  });

  it('follows the same content to a new place, but only when it’s unambiguous', () => {
    const before = [file('id:old', '/C/In/Saga 001.cbz', 'h1')];
    const one = relinkMovedFiles(before, [file('id:new', '/C/Saga/Saga 001.cbz', 'h1')], {}, { 'id:old': { number: '1', updatedAt: 1 } });
    expect(Object.keys(one?.overrides ?? {})).toEqual(['id:new']);
    const two = relinkMovedFiles(before, [file('id:a', '/C/A/Saga 001.cbz', 'h1'), file('id:b', '/C/B/Saga 001.cbz', 'h1')], {}, { 'id:old': { number: '1', updatedAt: 1 } });
    expect(two).toBeNull();
  });

  it('uses the path a record carries when the old file list doesn’t have it', () => {
    const out = relinkMovedFiles([], [file('id:new', '/C/Saga 001.cbz')], {}, { 'id:old': { number: '1', updatedAt: 1, p: '/C/Saga 001.cbz' } });
    expect(out?.overrides['id:new']?.number).toBe('1');
  });

  it('leaves alone a file that already has records of its own', () => {
    const before = [file('id:old', '/C/Saga 001.cbz')];
    const after = [file('id:new', '/C/Saga 001.cbz')];
    const out = relinkMovedFiles(before, after, { 'id:old': { read: true, page: 1, pages: 2, updatedAt: 1 }, 'id:new': { read: false, page: 0, pages: 2, updatedAt: 2 } }, {});
    expect(out).toBeNull();
  });

  it('leaves the records of a folder you stopped including alone', () => {
    const before = [file('id:a', '/Old/Saga 001.cbz', 'h1')];
    const after = [file('id:b', '/C/Saga 001.cbz', 'h1')];
    expect(relinkMovedFiles(before, after, { 'id:a': { read: true, page: 1, pages: 2, updatedAt: 1 } }, {}, ['/C'])).toBeNull();
    expect(relinkMovedFiles(before, after, { 'id:a': { read: true, page: 1, pages: 2, updatedAt: 1 } }, {}, ['/'])).not.toBeNull();
  });

  it('only prunes an old id when everything under it moved', () => {
    const before = [file('id:old', '/C/Saga 001.cbz')];
    const after = [file('id:new', '/C/Saga 001.cbz')];
    const out = relinkMovedFiles(
      before,
      after,
      { 'id:old': { read: true, page: 1, pages: 2, updatedAt: 1 } },
      { 'id:old': { number: '1', updatedAt: 1 }, 'id:new': { number: '2', updatedAt: 2 } },
    );
    expect(Object.keys(out?.reading ?? {})).toEqual(['id:new']);
    expect(out?.moved).toEqual([]);
  });
});

describe('printed page numbers', () => {
  it('gives each issue the file page you set as printed page 1', () => {
    const f = file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz');
    expect(lib([f]).byId.get(f.id)?.pageOne).toBeNull();
    expect(lib([f], { comicOverrides: { [f.id]: { pageOne: 2, updatedAt: 1 } } }).byId.get(f.id)?.pageOne).toBe(2);
  });
});

describe('archiving', () => {
  const saga = [
    file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz'),
    file('/Comics/Image/Saga (2012)/Saga 002 (2012).cbz'),
    file('/Comics/Image/Saga (2012)/Saga 003 (2012).cbz'),
  ];
  const paper = [file('/Comics/Image/Paper Girls (2015)/Paper Girls 001 (2015).cbz')];

  it('keeps an archived series out of the lists, but can still find it', () => {
    const key = lib([...saga, ...paper]).series.find((s) => s.name === 'Saga')!.key;
    const l = lib([...saga, ...paper], { seriesOverrides: { [key]: { archived: true, updatedAt: 1 } } });
    expect(l.series.map((s) => s.name)).toEqual(['Paper Girls']);
    expect(l.comics.map((c) => c.seriesName)).toEqual(['Paper Girls']);
    expect(l.archived.series.map((s) => s.name)).toEqual(['Saga']);
    expect(l.archived.comics).toEqual([]);
    expect(l.seriesByKey.get(key)?.comics).toHaveLength(3);
    expect(l.byId.get(saga[0].id)?.archived).toBe(true);
    expect(l.publishers.find((p) => p.name === 'Image')?.seriesCount).toBe(1);
  });

  it('keeps archived issues out of their series, which stays without them', () => {
    const l = lib([...saga, ...paper], { comicOverrides: { [saga[1].id]: { archived: true, updatedAt: 1 } } });
    const s = l.series.find((x) => x.name === 'Saga')!;
    expect(s.comics.map((c) => c.number)).toEqual(['1', '3']);
    expect(l.comics).toHaveLength(3);
    expect(l.archived.series).toEqual([]);
    expect(l.archived.comics.map((c) => c.label)).toEqual(['Saga #2']);
    expect(l.archived.comics[0].seriesKey).toBe(s.key);
    expect(l.byId.get(saga[1].id)?.archived).toBe(true);
  });

  it('drops a series whose every issue is archived', () => {
    const comicOverrides = Object.fromEntries(paper.map((f) => [f.id, { archived: true, updatedAt: 1 }]));
    const l = lib([...saga, ...paper], { comicOverrides });
    expect(l.series.map((s) => s.name)).toEqual(['Saga']);
    expect(l.archived.comics.map((c) => c.label)).toEqual(['Paper Girls #1']);
  });
});
