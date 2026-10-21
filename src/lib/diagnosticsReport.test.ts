import { describe, expect, it } from 'vitest';
import { recordError } from './diagnostics';
import { diagnosticsReport, namesToScrub, scrub, type DiagnosticsInput } from './diagnosticsReport';

const base: DiagnosticsInput = {
  version: '1.5.0-beta.2',
  phase: 'ready',
  library: { files: 5000, comics: 4990, series: 300, matchedSeries: 250, storylines: 12, characters: 40, bookmarks: 3 },
  folders: 2,
  sync: { status: 'idle', error: null, lastSaved: 1_000 },
  scan: { running: false, error: null, lastScan: 2_000 },
  comicvine: { hasKey: true, issueDetails: 1200, lookupsThisHour: 30 },
  cache: { archives: 4, archiveBytes: 300 * 1024 * 1024, archiveBudgetMB: 1000, coversHave: 4800, coversTotal: 5000 },
};

describe('diagnostics: what a copied report says (H5)', () => {
  it('says whether a Longbox account is signed in and how Dropbox is reached, without who', async () => {
    expect(await diagnosticsReport(base)).not.toContain('Account:');
    const owner = await diagnosticsReport({ ...base, account: { signedIn: true, role: 'owner', dropbox: 'account' } });
    expect(owner).toContain('Account: signed in (owner); Dropbox through the account');
    const none = await diagnosticsReport({ ...base, account: { signedIn: false, role: null, dropbox: 'device' } });
    expect(none).toContain('Account: none; Dropbox connected by this device');
  });

  it('counts the library and says how things stand', async () => {
    const report = await diagnosticsReport(base, 62_000);
    expect(report).toContain('Longbox 1.5.0-beta.2 diagnostics');
    expect(report).toContain('Library: 5000 files, 4990 comics in 300 series (250 matched on ComicVine), 12 storylines, 40 characters, 3 bookmarks');
    expect(report).toContain('Sync: idle; last saved 61 s ago');
    expect(report).toContain('ComicVine: key saved; 1200 issue details; 30 lookups this hour');
    expect(report).toContain('Kept comics: 4 (300.0 MB of 1000 MB); covers on this device: 4800 of 5000');
    expect(report).toContain('Recent problems: none');
  });

  it('counts reading lists, sizes the synced files, and counts offline downloads (S3)', async () => {
    const report = await diagnosticsReport(
      {
        ...base,
        library: { ...base.library, readingLists: 7 },
        syncedSizes: { state: 200 * 1024, meta: 3.5 * 1024 * 1024, metaLargest: 400 * 1024, collection: 10 * 1024, lists: 48 * 1024 },
        offline: { count: 42, bytes: 1.5 * 1024 * 1024 * 1024, groups: 3, budgetMB: 4000 },
      },
      62_000,
    );
    expect(report).toContain('3 bookmarks, 7 reading lists');
    expect(report).toContain('Synced files: state 200 KB, metadata 3.5 MB (largest part 400 KB), collection 10 KB, lists 48 KB');
    expect(report).toContain('Offline: 42 comics (1536.0 MB of 4000 MB) for 3 series, storylines and lists');
    expect(await diagnosticsReport({ ...base, syncedSizes: { meta: null } }, 62_000)).toContain('Synced files: state ?, metadata ?, collection ?, lists ?');
  });

  it('takes names, paths, keys and addresses out of the problems it lists', async () => {
    const files = [{ name: 'Saga 001 (2012).cbz', path: '/Comics/Image/Saga (2012)/Saga 001 (2012).cbz' }];
    recordError('reader', new Error('“Saga 001 p01.jpg” wasn’t found in the archive.'));
    recordError('promise', new Error('Couldn’t open /Comics/Image/Saga (2012)/Saga 001 (2012).cbz: it moved'));
    recordError('promise', new Error('Request to https://comicvine.gamespot.com/api/issues/?api_key=0123456789abcdef0123456789abcdef01234567 failed'));
    recordError('window', 'Signed in as jason@example.com with token sl.ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
    const report = await diagnosticsReport(
      { ...base, sync: { status: 'error', error: 'Couldn’t save Saga 001 (2012) right now', lastSaved: null }, knownNames: namesToScrub(files, ['/Comics']) },
      62_000,
    );
    expect(report).not.toMatch(/Saga|Comics|0123456789abcdef|jason@|ABCDEFGHIJ/);
    expect(report).toContain('Recent problems (4):');
    expect(report).toContain('“[name]” wasn’t found in the archive.');
    expect(report).toContain('Couldn’t open [name]: it moved');
    expect(report).toContain('Request to https://comicvine.gamespot.com/… failed');
    expect(report).toContain('Signed in as [email] with token sl.[key]');
    expect(report).toContain('Sync: error (Couldn’t save [name] right now); last saved never');
  });

  it('scrubs paths and comic files it has never seen, and leaves ordinary messages alone', () => {
    expect(scrub('Couldn’t read /Other/Batman 1.cbr: gone')).toBe('Couldn’t read [path]: gone');
    expect(scrub('Bad file Batman_001.cbz in the list')).toBe('Bad file [file] in the list');
    expect(scrub('Cannot read properties of undefined (reading \'pages\')')).toBe('Cannot read properties of undefined (reading \'pages\')');
    expect(scrub('Failed to fetch dynamically imported module: https://longbox-six.vercel.app/assets/Reader-abc.js')).toBe(
      'Failed to fetch dynamically imported module: https://longbox-six.vercel.app/…',
    );
  });

  it('lists the longest names first, so a path goes before the file inside it', () => {
    const names = namesToScrub([{ name: 'Saga 001.cbz', path: '/Comics/Saga/Saga 001.cbz' }], ['/Comics', '/']);
    expect(names).toEqual(['/Comics/Saga/Saga 001.cbz', 'Saga 001.cbz', 'Saga 001', '/Comics']);
  });
});
