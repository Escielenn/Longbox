import { useEffect, useState } from 'react';
import { FolderPicker } from '../components/FolderPicker';
import { openDuplicates, openNameCleanup, openPublishers, openWhatsNew } from '../components/IssueSheet';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/Shell';
import { toast } from '../components/Toast';
import { searchVolumes } from '../lib/comicvine';
import { runComicVineSelfTest, selfTestReport, type CheckStatus, type SelfTestCheck } from '../lib/cvSelfTest';
import { clearLookupProgress, lookupBudget, lookUpIssues, stopLookups } from '../lib/cvDetails';
import { diagnosticsReport, namesToScrub } from '../lib/diagnosticsReport';
import { pausedText, useLookupProgress } from '../hooks/useLookups';
import { bulkProgress, countCovers, findMissingCovers, forgetCovers, stopFindingCovers, subscribeBulk, type BulkProgress } from '../lib/covers';
import { configuredAppKey } from '../lib/dropbox/auth';
import { ago, bytes, plural } from '../lib/format';
import { fetchLockStatus, lockThisDevice, type LockStatus } from '../lib/lock';
import { clearOffline, offlineUsage, removeOffline, stopOfflineDownloads, subscribeOfflineChanges, type OfflineUsage } from '../lib/offline';
import { archiveCacheUsage, clearArchives, clearCovers } from '../lib/storage';
import { useOfflineProgress } from '../components/OfflineControls';
import type { ThemeChoice } from '../lib/types';
import { APP_VERSION, versionLabel } from '../lib/version';
import { STATE_DIR, useStore, type FitMode, type LayoutMode } from '../store/store';

function Section({ title, children, description }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="settings-section">
      <div className="settings-label">
        <h2>{title}</h2>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      <div className="settings-body">{children}</div>
    </section>
  );
}

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'is-on' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const PROBLEMS_SHOWN = 40;

/** Comics downloaded for offline reading: the space they may use, what's kept, and the download under way. */
function OfflineSection() {
  const budget = useStore((s) => s.local.offlineMB);
  const setLocal = useStore((s) => s.setLocal);
  const progress = useOfflineProgress();
  const [usage, setUsage] = useState<OfflineUsage | null>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => void offlineUsage().then((u) => live && setUsage(u));
    refresh();
    const off = subscribeOfflineChanges(refresh);
    return () => {
      live = false;
      off();
    };
  }, []);
  const options = [500, 1000, 2000, 4000, 8000];
  if (!options.includes(budget)) options.push(budget);
  return (
    <Section
      title="Offline reading"
      description="Series, storylines and reading lists you download (from their ⋯ menus) stay on this device until you remove them, for reading with no connection."
    >
      <label className="field">
        <span>Space for offline reading</span>
        <select className="select" value={budget} onChange={(e) => setLocal({ offlineMB: parseInt(e.target.value, 10) })}>
          {options
            .sort((a, b) => a - b)
            .map((mb) => (
              <option key={mb} value={mb}>
                Up to {mb < 1000 ? `${mb} MB` : `${+(mb / 1000).toFixed(1)} GB`}
              </option>
            ))}
        </select>
      </label>
      {progress ? (
        <div className="settings-row">
          <div>
            {/* Read out as it changes: so only what's worth hearing, not every percent. */}
            <div role="status">
              <strong>{progress.paused ? 'Waiting for a connection' : `Downloading${progress.label ? ` ${progress.label}` : ''}`}</strong>
              <div className="muted">
                {plural(progress.waiting, 'issue')} to go
                {progress.error ? `. One couldn’t be downloaded: ${progress.error}` : ''}
              </div>
            </div>
            {progress.total && !progress.paused ? (
              <span className="storyline-bar" aria-hidden="true">
                <span style={{ width: `${Math.round((progress.loaded / progress.total) * 100)}%` }} />
              </span>
            ) : null}
          </div>
          <button type="button" className="button" onClick={stopOfflineDownloads}>
            Stop
          </button>
        </div>
      ) : null}
      {usage?.groups.length ? (
        <ul className="offline-groups">
          {usage.groups.map((g) => (
            <li key={g.key} className="settings-row">
              <div>
                <strong>{g.label}</strong>
                <div className="muted">
                  {g.key.startsWith('series:') ? 'Series' : g.key.startsWith('storyline:') ? 'Storyline' : 'Reading list'} · {plural(g.count, 'issue')}, {bytes(g.bytes)}
                </div>
              </div>
              <button
                type="button"
                className="button button-small"
                aria-label={`Remove ${g.label} from this device`}
                onClick={() => void removeOffline(g.key).then(() => toast(`${g.label} taken off this device`))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing downloaded for offline reading yet.</p>
      )}
      {usage?.count ? (
        <>
          <p className="muted">
            {plural(usage.count, 'comic')} kept, {bytes(usage.bytes)} of {budget < 1000 ? `${budget} MB` : `${+(budget / 1000).toFixed(1)} GB`}.
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button"
              onClick={() => void clearOffline().then(() => toast('Offline copies removed from this device'))}
            >
              Remove all offline copies
            </button>
          </div>
        </>
      ) : null}
    </Section>
  );
}

/** Put the diagnostics report on the clipboard. */
async function copyDiagnostics(): Promise<void> {
  const st = useStore.getState();
  const lib = st.library;
  const usage = await archiveCacheUsage().catch(() => ({ count: 0, bytes: 0 }));
  const covers = await countCovers(st.files).catch(() => null);
  const text = await diagnosticsReport({
    version: APP_VERSION,
    phase: st.phase,
    library: {
      files: st.files.length,
      comics: lib.comics.length,
      series: lib.series.length,
      matchedSeries: lib.series.filter((s) => s.cvId).length,
      storylines: lib.storylines.length,
      characters: lib.characters.length,
      bookmarks: Object.values(st.collection.bookmarks).filter((b) => !b.deleted).length,
    },
    folders: st.state.settings.roots.length,
    sync: st.sync,
    scan: { running: st.scan.running, error: st.scan.error, lastScan: st.scan.lastScan },
    comicvine: { hasKey: !!st.state.settings.comicvineKey, issueDetails: Object.keys(st.meta.cvIssues ?? {}).length, lookupsThisHour: lookupBudget().used },
    cache: { archives: usage.count, archiveBytes: usage.bytes, archiveBudgetMB: st.local.archiveCacheMB, coversHave: covers?.have ?? null, coversTotal: covers?.total ?? null },
    knownNames: namesToScrub(st.files, st.state.settings.roots),
  });
  try {
    await navigator.clipboard.writeText(text);
    toast('Diagnostics copied');
  } catch {
    toast('Couldn’t reach the clipboard here', 'error');
  }
}

function CoversSection() {
  const files = useStore((s) => s.files);
  const shareCovers = useStore((s) => s.local.shareCovers);
  const setLocal = useStore((s) => s.setLocal);
  const [counts, setCounts] = useState<{ have: number; total: number } | null>(null);
  const [progress, setProgress] = useState<BulkProgress | null>(() => bulkProgress());
  const [cleared, setCleared] = useState(0);

  // Progress shows once a second at most (and at once when the run ends): a run over thousands of
  // comics would otherwise redraw this section, and recount covers, for every cover made.
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latest: BulkProgress | null = null;
    const flush = () => {
      timer = null;
      last = Date.now();
      setProgress(latest);
    };
    const unsubscribe = subscribeBulk((p) => {
      latest = p;
      if (!p?.running) {
        if (timer) clearTimeout(timer);
        flush();
      } else if (Date.now() - last >= 1000) flush();
      else if (!timer) timer = setTimeout(flush, 1000 - (Date.now() - last));
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    let live = true;
    void countCovers(files).then((c) => live && setCounts(c));
    return () => {
      live = false;
    };
  }, [files, progress?.done, progress?.running, cleared]);

  const running = !!progress?.running;
  const missing = counts ? counts.total - counts.have : 0;
  const problems = progress?.problems ?? [];

  return (
    <Section title="Covers" description="A comic’s cover is its first page. Covers are made as you browse and kept on this device.">
      <p>
        {counts
          ? counts.total === 0
            ? 'No comics yet.'
            : missing
              ? `${counts.have.toLocaleString()} of ${plural(counts.total, 'comic')} have covers on this device.`
              : `All ${plural(counts.total, 'comic')} have covers on this device.`
          : 'Counting covers'}
      </p>
      {running && progress ? (
        <div className="cover-run" role="status">
          <div className="meter" role="progressbar" aria-label="Covers made" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
          <p className="muted">
            Making covers: {progress.done.toLocaleString()} of {progress.total.toLocaleString()}. You can leave this page; it carries on.
          </p>
          <div className="button-row">
            <button type="button" className="button" onClick={stopFindingCovers}>
              Stop
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="button-row">
            <button type="button" className="button" disabled={!missing} onClick={() => void findMissingCovers(files)}>
              <Icon name="sync" size={18} /> Find missing covers
            </button>
            <button
              type="button"
              className="button"
              onClick={async () => {
                await clearCovers();
                forgetCovers();
                setCleared((n) => n + 1);
                toast('Cover thumbnails cleared. They’ll reload as you browse.');
              }}
            >
              Clear covers
            </button>
          </div>
          {missing && !progress ? (
            <p className="muted">Finds or makes the rest, behind whatever you’re looking at. A few comics need downloading in full; they go one at a time.</p>
          ) : null}
          {progress && progress.total > 0 ? (
            <p className="muted">
              Made {plural(progress.made, 'cover')}
              {problems.length ? `. ${plural(problems.length, 'comic')} couldn’t give one:` : '.'}
            </p>
          ) : null}
        </>
      )}
      {problems.length ? (
        <ul className="cover-problems">
          {problems.slice(0, PROBLEMS_SHOWN).map((p) => (
            <li key={p.hash}>
              <strong title={p.path}>{p.name}</strong>
              <span>{p.reason}</span>
            </li>
          ))}
          {problems.length > PROBLEMS_SHOWN ? <li className="muted">and {plural(problems.length - PROBLEMS_SHOWN, 'more')}</li> : null}
        </ul>
      ) : null}
      <label className="check">
        <input type="checkbox" checked={shareCovers} onChange={(e) => setLocal({ shareCovers: e.target.checked })} />
        <span>Save cover thumbnails to Dropbox so other devices skip making them</span>
      </label>
    </Section>
  );
}

export function SettingsView() {
  const s = useStore();
  const [picking, setPicking] = useState(false);
  const [draftRoots, setDraftRoots] = useState<string[]>([]);
  const [cvKey, setCvKey] = useState(s.state.settings.comicvineKey ?? '');
  const [cvStatus, setCvStatus] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ count: number; bytes: number } | null>(null);
  const [lock, setLock] = useState<LockStatus | null | undefined>(undefined);

  useEffect(() => {
    void archiveCacheUsage().then(setUsage);
    void fetchLockStatus().then(setLock);
  }, []);

  const roots = s.state.settings.roots;
  const countByRoot = (r: string) => s.files.filter((f) => f.root === r).length;

  return (
    <div className="page page-settings">
      <PageHeader title="Settings" />

      <Section title="Dropbox" description="Longbox reads comics straight from Dropbox. Nothing is uploaded anywhere else.">
        <div className="settings-row">
          <div>
            <strong>{s.account?.name ?? 'Connected'}</strong>
            {s.account?.email ? <div className="muted">{s.account.email}</div> : null}
          </div>
          <button
            type="button"
            className="button"
            onClick={async () => {
              if ((await s.signOut()) !== 'unsaved') return;
              if (window.confirm('Your latest changes haven’t reached Dropbox yet, perhaps because you’re offline. Disconnecting now loses them. Disconnect anyway?')) {
                await s.signOut(true);
              }
            }}
          >
            Disconnect
          </button>
        </div>
        <p className="muted">
          Reading progress, corrections and run settings are saved to <code>{STATE_DIR}</code> so every device you use shares them. Last saved{' '}
          {ago(s.sync.lastSaved)}. Disconnecting clears this account’s library from this device; it stays in your Dropbox.
        </p>
        {s.sync.status === 'error' && s.sync.error ? (
          <p className="notice notice-error" role="alert">
            <Icon name="alert" size={18} /> Couldn’t save to Dropbox: {s.sync.error}
          </p>
        ) : null}
      </Section>

      <Section title="Password" description="Keeps the whole site behind a password, so nobody else can open your Longbox.">
        {lock === undefined ? (
          <p className="muted">Checking…</p>
        ) : lock?.enabled ? (
          <>
            <div className="settings-row">
              <div>
                <strong>On</strong>
                <div className="muted">
                  {lock.expires ? `This device stays unlocked until ${new Date(lock.expires).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.` : 'This device is unlocked.'}
                </div>
              </div>
              <button
                type="button"
                className="button"
                onClick={async () => {
                  await s.flush();
                  await lockThisDevice();
                }}
              >
                Lock this device
              </button>
            </div>
            <p className="muted">To change the password, edit LONGBOX_PASSWORD in your Vercel project and redeploy. Every device will need the new one.</p>
          </>
        ) : (
          <p className="muted">
            Off. To turn it on, add an environment variable named <code>LONGBOX_PASSWORD</code> in your Vercel project (Settings, then Environment Variables), then
            redeploy.
          </p>
        )}
      </Section>

      <Section title="Comic folders" description="Every folder inside these is included.">
        <ul className="root-list">
          {roots.map((r) => (
            <li key={r}>
              <Icon name="folder" size={20} />
              <span className="root-path">{r === '/' ? 'Whole Dropbox' : r}</span>
              <span className="muted">{plural(countByRoot(r), 'comic')}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Stop scanning ${r}`}
                onClick={() => {
                  if (window.confirm(`Stop including ${r}? Its comics leave the library; nothing is deleted from Dropbox.`)) void s.setRoots(roots.filter((x) => x !== r));
                }}
              >
                <Icon name="trash" size={18} />
              </button>
            </li>
          ))}
        </ul>
        <div className="button-row">
          <button
            type="button"
            className="button"
            onClick={() => {
              setDraftRoots(roots);
              setPicking(true);
            }}
          >
            <Icon name="plus" size={18} /> Change folders
          </button>
          <button type="button" className="button" disabled={s.scan.running} onClick={() => void s.rescan(true)}>
            <Icon name="sync" size={18} /> {s.scan.running ? 'Scanning' : 'Rescan everything'}
          </button>
        </div>
        <p className="muted">
          {plural(s.files.length, 'comic')} found. Last checked {ago(s.scan.lastScan)}.{s.scan.error ? ` ${s.scan.error}` : ''}
        </p>
      </Section>

      <Section title="Gaps" description="Where a run starts when Longbox looks for missing issues. A series can override this with its own run.">
        <Choice
          label="Count gaps from"
          value={s.state.settings.gapStart}
          options={[
            ['one', 'Issue #1'],
            ['first-owned', 'First issue I own'],
          ]}
          onChange={(v) => s.setSettings({ gapStart: v })}
        />
      </Section>

      <Section
        title="ComicVine"
        description="Optional. Match a series to ComicVine for its full issue list, description, credits, cast, and covers of the issues you don’t have; look up its issues for what each one is about, who’s in it and its storylines. Uses your own free API key."
      >
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const key = cvKey.trim();
            s.setSettings({ comicvineKey: key || undefined });
            if (!key) {
              setCvStatus('Key removed.');
              return;
            }
            setCvStatus('Checking the key');
            try {
              await searchVolumes(key, 'Saga');
              setCvStatus('Key works.');
            } catch (err) {
              setCvStatus((err as Error).message);
            }
          }}
        >
          <label className="visually-hidden" htmlFor="cv-key">
            ComicVine API key
          </label>
          <input id="cv-key" className="input" type="password" value={cvKey} onChange={(e) => setCvKey(e.target.value)} placeholder="ComicVine API key" autoComplete="off" spellCheck={false} />
          <button type="submit" className="button">
            Save key
          </button>
        </form>
        <p className="muted">
          {cvStatus ?? (
            <>
              Get a key at{' '}
              <a className="text-link" href="https://comicvine.gamespot.com/api/" target="_blank" rel="noopener noreferrer">
                comicvine.gamespot.com/api
              </a>
              . It syncs with your reading state.
            </>
          )}
        </p>
        {s.state.settings.comicvineKey ? (
          <div className="settings-row">
            <div>
              <strong>Match series</strong>
              <div className="muted">Series tagged by ComicTagger or Mylar match on their own. Match the rest in batches, the sure ones in one go.</div>
            </div>
            <a className="button" href="#/match">
              <Icon name="link" size={18} /> Match series
            </a>
          </div>
        ) : null}
        <ComicVineSelfTest />
      </Section>

      <Section title="Issue details" description="What each issue is about, who’s in it and the storylines it’s part of, from ComicVine, for series you’ve matched.">
        <IssueDetails />
      </Section>

      <Section title="Reading" description="Defaults for this device. The reader’s own controls change them too.">
        <div className="settings-stack">
          <Choice<LayoutMode>
            label="Pages"
            value={s.local.reader.layout}
            options={[
              ['auto', 'Two pages when wide'],
              ['single', 'One page'],
              ['double', 'Two pages'],
            ]}
            onChange={(v) => s.setReaderPrefs({ layout: v })}
          />
          <Choice<FitMode>
            label="Fit"
            value={s.local.reader.fit}
            options={[
              ['page', 'Whole page'],
              ['width', 'Width'],
              ['height', 'Height'],
              ['original', 'Actual size'],
            ]}
            onChange={(v) => s.setReaderPrefs({ fit: v })}
          />
          <Choice
            label="Background"
            value={s.local.reader.background}
            options={[
              ['ink', 'Black'],
              ['slate', 'Grey'],
              ['paper', 'White'],
            ]}
            onChange={(v) => s.setReaderPrefs({ background: v })}
          />
        </div>
      </Section>

      <Section title="Appearance">
        <Choice<ThemeChoice>
          label="Theme"
          value={s.local.theme}
          options={[
            ['system', 'Match device'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
          onChange={(v) => s.setLocal({ theme: v })}
        />
      </Section>

      <Section title="This device" description="Recently read comics are kept here so they reopen instantly and work offline.">
        <label className="field">
          <span>Keep recent comics</span>
          <select className="select" value={s.local.archiveCacheMB} onChange={(e) => s.setLocal({ archiveCacheMB: parseInt(e.target.value, 10) })}>
            <option value={0}>Don’t keep</option>
            <option value={300}>Up to 300 MB</option>
            <option value={600}>Up to 600 MB</option>
            <option value={1500}>Up to 1.5 GB</option>
            <option value={4000}>Up to 4 GB</option>
          </select>
        </label>
        <p className="muted">{usage ? `${plural(usage.count, 'comic')} kept, ${bytes(usage.bytes)}.` : null}</p>
        <div className="button-row">
          <button
            type="button"
            className="button"
            onClick={async () => {
              await clearArchives();
              setUsage(await archiveCacheUsage());
              toast('Kept comics cleared');
            }}
          >
            Clear kept comics
          </button>
        </div>
      </Section>

      <OfflineSection />

      <CoversSection />

      <Section title="Library tools" description="Tidy up how your comics are filed. Nothing here touches the files in Dropbox, and every change can be undone.">
        <div className="button-row">
          <button type="button" className="button" onClick={openDuplicates}>
            <Icon name="merge" size={18} /> Find duplicates
          </button>
          <button type="button" className="button" onClick={openNameCleanup}>
            <Icon name="sparkle" size={18} /> Clean up names
          </button>
          <button type="button" className="button" onClick={openPublishers}>
            <Icon name="edit" size={18} /> Merge publishers
          </button>
        </div>
        <p className="muted">
          On the Series page you can also drag one series onto another to combine them, and any issue can move to another series from its ⋯ menu.
        </p>
      </Section>

      <Section title="About">
        <div className="settings-row">
          <div>
            <strong>Longbox {versionLabel()}</strong>
            <div className="muted">Version {APP_VERSION}</div>
          </div>
          <button type="button" className="button" onClick={openWhatsNew}>
            What’s new
          </button>
        </div>
        <div className="settings-row">
          <div>
            <strong>Diagnostics</strong>
            <div className="muted">
              How Longbox is doing on this device: sizes, syncing and recent problems, with file and folder names, keys and email addresses taken out. Paste it
              into a message when something goes wrong.
            </div>
          </div>
          <button type="button" className="button" onClick={() => void copyDiagnostics()}>
            <Icon name="copy" size={18} /> Copy diagnostics
          </button>
        </div>
        <p className="muted">
          Longbox reads CBR (RAR 4 and 5) and CBZ files. Series come from folders, file names and ComicInfo.xml. Press <kbd>/</kbd> to search. In the
          reader, arrow keys turn pages, <kbd>Esc</kbd> brings back the controls (press it again to leave full screen), <kbd>F</kbd> goes full screen,{' '}
          <kbd>D</kbd> switches one or two pages, and <kbd>M</kbd> flips reading direction.
        </p>
        {!configuredAppKey() ? (
          <button type="button" className="button button-quiet" onClick={() => useStore.setState({ phase: 'setup' })}>
            Change Dropbox app key
          </button>
        ) : null}
      </Section>

      <Modal
        open={picking}
        wide
        title="Comic folders"
        onClose={() => setPicking(false)}
        footer={
          <>
            <span className="muted">{draftRoots.length ? draftRoots.join(', ') : 'No folders chosen'}</span>
            <div className="button-row">
              <button type="button" className="button" onClick={() => setPicking(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                disabled={!draftRoots.length}
                onClick={() => {
                  setPicking(false);
                  void s.setRoots(draftRoots);
                }}
              >
                Save folders
              </button>
            </div>
          </>
        }
      >
        <FolderPicker
          selected={draftRoots}
          onToggle={(p) =>
            setDraftRoots((d) => (d.includes(p) ? d.filter((x) => x !== p) : [...d.filter((x) => !x.toLowerCase().startsWith(`${p.toLowerCase()}/`)), p]))
          }
        />
      </Modal>
    </div>
  );
}

/** Look up every matched issue on ComicVine, within its hourly limit. */
function IssueDetails() {
  const comics = useStore((s) => s.library.comics);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const progress = useLookupProgress();
  const matched = comics.filter((c) => c.cvIssueId);
  const todo = matched.filter((c) => !c.cvDetail);
  if (!cvKey) return <p className="muted">Add a ComicVine key above first.</p>;
  if (!matched.length) return <p className="muted">Match a series on ComicVine (from its page’s menu) and its issues can be looked up here.</p>;
  return (
    <div className="settings-stack">
      <p>
        {(matched.length - todo.length).toLocaleString()} of {plural(matched.length, 'issue')} in matched series have their details.
      </p>
      {progress?.running ? (
        <div className="cover-run" role="status">
          <span>
            Looking up {progress.done.toLocaleString()} of {progress.total.toLocaleString()}
            {progress.failed ? `, ${progress.failed} failed` : ''}
            {progress.pausedUntil ? `. ${pausedText(progress)}.` : ''}
          </span>
          <button type="button" className="button button-small" onClick={stopLookups}>
            Stop
          </button>
        </div>
      ) : (
        <div className="button-row">
          {todo.length ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                clearLookupProgress();
                lookUpIssues(todo.map((c) => c.cvIssueId!));
              }}
            >
              Look up {plural(todo.length, 'issue')}
            </button>
          ) : null}
          {progress && !progress.running ? (
            <span className="muted">
              {progress.error ? progress.error : `Looked up ${progress.done.toLocaleString()}${progress.failed ? `, ${progress.failed} failed` : ''}.`}
            </span>
          ) : null}
        </div>
      )}
      <p className="muted">
        ComicVine allows about 200 issue lookups an hour, so a big library fills in over a few hours while Longbox is open. The issue cards you open
        are looked up first.
      </p>
    </div>
  );
}

const STATUS_WORDS: Record<CheckStatus, string> = { running: 'Checking', ok: 'Works', problem: 'Problem', info: 'Result', skipped: 'Skipped' };

/** Runs the ComicVine checks with your key and shows what came back, ready to copy. */
function ComicVineSelfTest() {
  const key = useStore((s) => s.state.settings.comicvineKey);
  const cv = useStore((s) => s.meta.cv);
  const arcs = useStore((s) => s.meta.arcs);
  const [checks, setChecks] = useState<SelfTestCheck[] | null>(null);
  const [running, setRunning] = useState(false);
  if (!key) return null;

  const run = async () => {
    setRunning(true);
    // Your own biggest matched series and a storyline you've added, when there are any.
    const volume = Object.values(cv).sort((a, b) => b.issues.length - a.issues.length)[0];
    const arc = Object.values(arcs ?? {}).find((a) => !a.hidden);
    try {
      await runComicVineSelfTest(key, { volumeId: volume?.id, arcId: arc?.id }, setChecks);
    } finally {
      setRunning(false);
    }
  };

  const copy = async () => {
    if (!checks) return;
    try {
      await navigator.clipboard.writeText(selfTestReport(checks, APP_VERSION));
      toast('Results copied');
    } catch {
      toast('Couldn’t copy. Select the results and copy them instead.', 'error');
    }
  };

  return (
    <div className="self-test">
      <div className="button-row">
        <button type="button" className="button" disabled={running} onClick={() => void run()}>
          <Icon name="sync" size={18} /> {running ? 'Testing ComicVine' : checks ? 'Test again' : 'Test ComicVine'}
        </button>
        {checks && !running ? (
          <button type="button" className="button" onClick={() => void copy()}>
            <Icon name="copy" size={18} /> Copy results
          </button>
        ) : null}
      </div>
      {checks ? (
        <ol className="self-test-list" aria-live="polite">
          {checks.map((c) => (
            <li key={c.id} className={`self-test-item is-${c.status}`}>
              <span className="self-test-mark" aria-hidden="true">
                {c.status === 'ok' ? <Icon name="check" size={16} strokeWidth={2.4} /> : c.status === 'problem' ? <Icon name="alert" size={16} /> : c.status === 'running' ? <Icon name="sync" size={16} /> : <Icon name="more" size={16} />}
              </span>
              <div>
                <strong>{c.label}</strong>
                <span className="visually-hidden">: {STATUS_WORDS[c.status]}.</span>
                <p>{c.summary}</p>
                {c.details.length ? (
                  <details>
                    <summary>What came back</summary>
                    <ul>
                      {c.details.map((d) => (
                        <li key={d}>
                          <code>{d}</code>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">Checks the ComicVine lookups Longbox depends on, with your key. It uses about eight of ComicVine’s hourly lookups.</p>
      )}
    </div>
  );
}
