/**
 * A made-up library of any size for the speed checks: series of 1 to 25
 * issues (a few runs in the hundreds), most tagged with ComicInfo.xml
 * (creators, characters, storylines, a summary), some read, a few rated.
 * The same size always gives the same library.
 */
import type { LibraryInput } from '../library';
import type { ComicMeta, CvIssueDetail, FileEntry, IssueNote, ReadingRecord } from '../types';

const WORDS =
  'amazing uncanny dark knight spider man iron star wars saga walking dead batman superman wonder woman flash green lantern aquaman hulk thor avengers x men fantastic four daredevil punisher wolverine deadpool hellboy invincible monstress paper girls sandman preacher hawkeye moon knight black panther captain marvel'.split(
    ' ',
  );
const NAMES =
  'Brian Michael Bendis,Jonathan Hickman,Ed Brubaker,Greg Rucka,Fiona Staples,Sean Phillips,Jim Lee,Scott Snyder,Greg Capullo,Tom King,Mitch Gerads,Matt Fraction,David Aja,Kelly Thompson,Chip Zdarsky,Al Ewing,Joe Bennett,Donny Cates,Ryan Stegman,Gail Simone'.split(
    ',',
  );
const SUMMARY =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ';

export interface SynthLibrary {
  files: FileEntry[];
  meta: Record<string, ComicMeta>;
  reading: Record<string, ReadingRecord>;
  notes: Record<string, IssueNote>;
  cvIssues: Record<string, CvIssueDetail>;
}

export function synthLibrary(comics: number, opts: { tagged?: number; cvIssues?: number } = {}): SynthLibrary {
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)];
  const characters = Array.from({ length: 400 }, (_, i) => `Character ${i} ${pick(WORDS)}`);
  const arcs = Array.from({ length: 1500 }, (_, i) => `Arc ${i} ${pick(WORDS)} ${pick(WORDS)}`);
  const tagged = opts.tagged ?? 0.8;

  const out: SynthLibrary = { files: [], meta: {}, reading: {}, notes: {}, cvIssues: {} };
  for (let s = 1; out.files.length < comics; s++) {
    const name = `${pick(WORDS)} ${pick(WORDS)} ${s}`.replace(/\b\w/g, (c) => c.toUpperCase());
    const year = 1960 + Math.floor(rand() * 60);
    const issues = rand() < 0.05 ? 300 + Math.floor(rand() * 300) : 1 + Math.floor(rand() * 25);
    const folder = `/Comics/${pick(['Marvel', 'DC', 'Image', 'Dark Horse'])}/${name} (${year})`;
    for (let n = 1; n <= issues && out.files.length < comics; n++) {
      const i = out.files.length;
      const id = `id:f${i}`;
      const hash = (i * 2654435761).toString(16).padStart(64, '0').slice(-64);
      const fileName = `${name} ${String(n).padStart(3, '0')} (${year + Math.floor(n / 12)}) (Digital).cbz`;
      const path = `${folder}/${fileName}`;
      out.files.push({ id, path, pathLower: path.toLowerCase(), name: fileName, size: 30_000_000, hash, modified: '2024-01-01T00:00:00Z', root: '/Comics' });
      out.meta[hash] =
        rand() < tagged
          ? {
              v: 1,
              scannedAt: 1_700_000_000_000 + i,
              pages: 24,
              info: {
                series: name,
                number: String(n),
                volume: year,
                year: year + Math.floor(n / 12),
                month: 1 + (n % 12),
                title: `${pick(WORDS)} ${pick(WORDS)}`,
                publisher: 'Marvel',
                summary: SUMMARY.repeat(2 + Math.floor(rand() * 4)),
                genre: ['Superhero'],
                characters: Array.from({ length: 12 }, () => pick(characters)),
                teams: [pick(characters), pick(characters)],
                storyArc: rand() < 0.4 ? [pick(arcs)] : undefined,
                creators: {
                  writer: [pick(NAMES)],
                  penciller: [pick(NAMES)],
                  inker: [pick(NAMES)],
                  colorist: [pick(NAMES)],
                  letterer: [pick(NAMES)],
                  coverArtist: [pick(NAMES), pick(NAMES)],
                  editor: [pick(NAMES)],
                },
              },
            }
          : { v: 1, scannedAt: 1_700_000_000_000, pages: 22, info: null };
      if (rand() < 0.35) out.reading[id] = { read: true, page: 21, pages: 22, updatedAt: 1_700_000_000_000 + i, readAt: 1, h: hash, p: path };
      if (rand() < 0.05) out.notes[`${name.toLowerCase()}|${year}|#${n}`] = { rating: 4, updatedAt: 1, f: id };
    }
  }
  for (let i = 0; i < (opts.cvIssues ?? 0); i++) {
    out.cvIssues[String(100000 + i)] = {
      id: 100000 + i,
      volumeId: 1,
      number: String(i),
      name: 'An issue',
      deck: null,
      description: SUMMARY.repeat(5).slice(0, 1200),
      coverDate: '1990-01-01',
      characters: Array.from({ length: 30 }, (_, k) => ({ id: k, name: pick(characters) })),
      teams: [{ id: 1, name: 'Team' }],
      arcs: rand() < 0.3 ? [{ id: Math.floor(rand() * 1500), name: pick(arcs) }] : [],
      url: 'https://comicvine.gamespot.com/x/',
      fetchedAt: 1,
    };
  }
  return out;
}

/** The library's input for buildLibrary. */
export function synthInput(lib: SynthLibrary): LibraryInput {
  return {
    files: lib.files,
    meta: lib.meta,
    reading: lib.reading,
    comicOverrides: {},
    seriesOverrides: {},
    cv: {},
    cvIssues: lib.cvIssues,
    arcs: {},
    gapStart: 'one',
    notes: lib.notes,
    bookmarks: {},
  };
}
