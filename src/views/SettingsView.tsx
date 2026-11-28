import { FolderPicker } from '../components/FolderPicker';
import { Icon } from '../components/Icon';
import { openDuplicates, openNameCleanup, openPublishers, openShortcuts, openWhatsNew } from '../components/IssueSheet';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/Shell';
import { toast } from '../components/Toast';
import { searchVolumes } from '../lib/comicvine';
import { crashReportsAvailable, crashReportsOn, setCrashReports } from '../lib/crashReport';
import { configuredAppKey } from '../lib/dropbox/auth';
import { ago, bytes, plural } from '../lib/format';
import { fetchLockStatus, lockThisDevice, type LockStatus } from '../lib/lock';
import { archiveCacheUsage, clearArchives } from '../lib/storage';
import type { ThemeChoice } from '../lib/types';
import { APP_VERSION, versionLabel } from '../lib/version';
import { STATE_DIR, useStore, type FitMode, type LayoutMode } from '../store/store';
import { BackupsSection } from './settings/BackupsSection';
import { ComicVineSelfTest } from './settings/ComicVineSelfTest';
import { CoversSection } from './settings/CoversSection';
import { MetronSection } from './settings/MetronSection';
import { NotesSection } from './settings/NotesSection';
import { IssueDetails } from './settings/IssueDetails';
import { OfflineSection } from './settings/OfflineSection';
import { OtherDevices } from './settings/OtherDevices';
import { AccountSection } from './settings/AccountSection';
import { dropbox } from '../lib/dropbox/api';
import { SyncedFiles } from './settings/SyncedFiles';
import { Choice, Section } from './settings/common';
import { copyDiagnostics } from './settings/diagnostics';
import { useEffect, useState } from 'react';

/** Settings: folders, look, reader, covers, offline reading, ComicVine, sync and about. */
export function SettingsView() {
  const s = useStore();
  const [picking, setPicking] = useState(false);
  const [draftRoots, setDraftRoots] = useState<string[]>([]);
  const [cvKey, setCvKey] = useState(s.state.settings.comicvineKey ?? '');
  const [cvStatus, setCvStatus] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ count: number; bytes: number } | null>(null);
  const [lock, setLock] = useState<LockStatus | null | undefined>(undefined);
  const [sendCrashes, setSendCrashes] = useState(crashReportsOn);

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
            {dropbox.viaAccount ? <div className="muted">Through your Longbox account</div> : null}
          </div>
          {!dropbox.viaAccount ? (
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
          ) : null}
        </div>
        <p className="muted">
          Reading progress, corrections and run settings are saved to <code>{STATE_DIR}</code> so every device you use shares them. Last saved{' '}
          {ago(s.sync.lastSaved)}.{' '}
          {dropbox.viaAccount
            ? 'Signing out (under Longbox account) clears the library from this device; it stays in your Dropbox.'
            : 'Disconnecting clears this account’s library from this device; it stays in your Dropbox.'}
        </p>
        <SyncedFiles />
        <OtherDevices />
        {s.sync.status === 'error' && s.sync.error ? (
          <p className="notice notice-error" role="alert">
            <Icon name="alert" size={18} /> Couldn’t save to Dropbox: {s.sync.error}
          </p>
        ) : null}
      </Section>

      <AccountSection lockOn={!!lock?.enabled} />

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

      <MetronSection />

      <Section title="Issue details" description="What each issue is about, who’s in it and the storylines it’s part of, from ComicVine, for series you’ve matched.">
        <IssueDetails />
      </Section>

      <NotesSection />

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

      <BackupsSection />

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
            <strong>Keyboard shortcuts</strong>
            <div className="muted">Every key, in Longbox and in the reader. Press ? anywhere to see them.</div>
          </div>
          <button type="button" className="button" onClick={openShortcuts}>
            Shortcuts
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
        {crashReportsAvailable() ? (
          <label className="check">
            <input
              type="checkbox"
              checked={sendCrashes}
              onChange={(e) => {
                setCrashReports(e.target.checked);
                setSendCrashes(e.target.checked);
              }}
            />
            <span>
              Send crash reports from this device: when part of Longbox fails, whoever runs this Longbox hears what went wrong, with names, keys and addresses taken
              out as above. Nothing about your comics is sent.
            </span>
          </label>
        ) : null}
        <p className="muted">
          Longbox reads CBR (RAR 4 and 5), CBZ, CB7 (7-Zip), CBT (tar) and PDF comics; PDFs show up when they’re inside the folders you chose. Series come from folders, file names and ComicInfo.xml. Press <kbd>/</kbd> to search, and{' '}
          <kbd>?</kbd> for every keyboard shortcut.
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
