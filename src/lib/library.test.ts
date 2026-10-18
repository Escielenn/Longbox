import { describe, expect, it } from 'vitest';
import { buildLibrary, relinkReading, surnameSort, type LibraryInput } from './library';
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
