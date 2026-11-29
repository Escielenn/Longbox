import { useEffect, useState } from 'react';
import { AccountSignIn } from '../components/AccountSignIn';
import { FolderPicker } from '../components/FolderPicker';
import { Icon, Mark } from '../components/Icon';
import { hasAccountSession } from '../lib/account/config';
import { configuredAppKey, getAppKey, redirectUri } from '../lib/dropbox/auth';
import { READER_ONLY_SHORT } from '../lib/readerOnly';
import { STATE_DIR, useStore } from '../store/store';
import { HomeScreenTip } from './settings/OtherDevices';

function ReaderOnlyNote() {
  return <p className="fine-print reader-only">{READER_ONLY_SHORT}</p>;
}

export function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="onboard">
      <div className="onboard-brand">
        <Mark size={34} />
        <span className="brand-word">Longbox</span>
      </div>
      <div className="onboard-card">{children}</div>
    </main>
  );
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <code aria-label={label}>{value}</code>
      <button
        type="button"
        className="button button-small"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** Signed in to a Longbox account whose Dropbox isn't kept yet, with no app key to connect one here. */
function AccountWithoutDropbox() {
  const member = useStore((s) => s.member);
  const [busy, setBusy] = useState(false);
  return (
    <section className="account-signin is-lead" aria-labelledby="no-dropbox-title">
      <h1 id="no-dropbox-title">Your account has no Dropbox yet</h1>
      <p>
        {member ? `Signed in as ${member.name}. ` : ''}On the device where Longbox already shows your comics, open Settings, Longbox account, and choose Keep this device’s
        Dropbox with my account. Then this device reads your comics too.
      </p>
      <div className="button-row">
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void useStore
              .getState()
              .accountSignedIn()
              .catch(() => undefined)
              .finally(() => setBusy(false));
          }}
        >
          {busy ? 'Looking' : 'I’ve done that'}
        </button>
        <button type="button" className="button" onClick={() => void useStore.getState().signOut(true)}>
          Sign out of this account
        </button>
      </div>
    </section>
  );
}

/**
 * First run: sign in to a Longbox account, which brings everything. Setting
 * up a Longbox from scratch (a Dropbox app key, which only its owner can
 * make) waits behind a disclosure.
 */
export function SetupView() {
  const saveAppKey = useStore((s) => s.saveAppKey);
  const authError = useStore((s) => s.authError);
  const [key, setKey] = useState(getAppKey() ?? '');
  const valid = /^[a-z0-9]{10,20}$/i.test(key.trim());
  return (
    <Frame>
      {authError ? (
        <p className="notice notice-error" role="alert">
          <Icon name="alert" size={18} /> {authError}
        </p>
      ) : null}
      {hasAccountSession() ? <AccountWithoutDropbox /> : <AccountSignIn lead />}
      <HomeScreenTip />
      <ReaderOnlyNote />
      <details className="own-longbox" open={!!getAppKey()}>
        <summary>Setting up a Longbox of your own?</summary>
        <div className="own-longbox-body">
          <h2>Connect Longbox to your Dropbox</h2>
          <p>
            Longbox reads your comics straight from Dropbox in this browser. Dropbox asks every app for its own key, so this one-time setup creates yours. It takes about
            two minutes.
          </p>
          <ol className="setup-steps">
            <li>
              Open the{' '}
              <a className="text-link" href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">
                Dropbox App Console
              </a>{' '}
              and create an app. Choose <strong>Scoped access</strong> and <strong>Full Dropbox</strong>, and name it anything you like.
            </li>
            <li>
              On the app’s <strong>Permissions</strong> tab, tick <code>files.metadata.read</code>, <code>files.content.read</code> and{' '}
              <code>files.content.write</code>, then press Submit.
            </li>
            <li>
              On the <strong>Settings</strong> tab, add this under OAuth 2 Redirect URIs:
              <CopyField value={redirectUri()} label="Redirect URI" />
            </li>
            <li>Copy the App key from the same Settings tab and paste it here.</li>
          </ol>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) saveAppKey(key.trim());
            }}
          >
            <label className="visually-hidden" htmlFor="app-key">
              Dropbox app key
            </label>
            <input id="app-key" className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="App key" autoComplete="off" spellCheck={false} />
            <button type="submit" className="button button-primary" disabled={!valid}>
              Save key
            </button>
          </form>
          <p className="fine-print">
            The key is not a secret and only works with the redirect address above. Write access is used for one folder, {STATE_DIR}, where your reading progress is kept.
          </p>
        </div>
      </details>
    </Frame>
  );
}

export function WelcomeView() {
  const connect = useStore((s) => s.connect);
  const authError = useStore((s) => s.authError);
  const member = useStore((s) => s.member);
  const [busy, setBusy] = useState(false);
  const signedIn = hasAccountSession();
  useEffect(() => {
    if (signedIn && !useStore.getState().member) void useStore.getState().loadMember().catch(() => undefined);
  }, [signedIn]);
  return (
    <Frame>
      {signedIn ? (
        <>
          <h1>Connect your Dropbox</h1>
          <p>
            {member ? `Signed in as ${member.name}. ` : ''}Your Longbox account doesn’t have a Dropbox yet. Connect it once and the account keeps the connection, so every
            device you sign in on reads your comics from it.
          </p>
        </>
      ) : (
        <>
          <h1>Your comics, from Dropbox, in the browser</h1>
          <p>Read CBR, CBZ, CB7, CBT and PDF comics, keep your place across devices, sort runs into series, look up creators, and see which issues are missing.</p>
        </>
      )}
      {authError ? (
        <p className="notice notice-error" role="alert">
          <Icon name="alert" size={18} /> {authError}
        </p>
      ) : null}
      <button
        type="button"
        className="button button-primary button-large"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void connect().catch(() => setBusy(false));
        }}
      >
        {busy ? 'Opening Dropbox' : 'Connect Dropbox'}
      </button>
      <HomeScreenTip />
      {signedIn ? (
        <p>
          <button type="button" className="text-button" onClick={() => void useStore.getState().signOut(true)}>
            Sign out of this account
          </button>
        </p>
      ) : (
        <AccountSignIn />
      )}
      <p className="fine-print">
        Comics stay in your Dropbox and are read directly by this browser. Reading progress is saved to {STATE_DIR} in your Dropbox so every device
        shares it. {READER_ONLY_SHORT}
        {!configuredAppKey() ? (
          <>
            {' '}
            <a className="text-link" href="#/" onClick={(e) => {
              e.preventDefault();
              useStore.setState({ phase: 'setup' });
            }}>
              Change app key
            </a>
          </>
        ) : null}
      </p>
    </Frame>
  );
}

export function FoldersView() {
  const setRoots = useStore((s) => s.setRoots);
  const account = useStore((s) => s.account);
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = (p: string) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s.filter((x) => !x.toLowerCase().startsWith(`${p.toLowerCase()}/`)), p]));
  return (
    <Frame>
      <h1>Where are your comics?</h1>
      <p>
        Choose the folders that hold your comics{account ? ` in ${account.name}’s Dropbox` : ''}. Longbox looks inside every folder below them
        too, and checks for new files each time you open it.
      </p>
      <FolderPicker selected={selected} onToggle={toggle} />
      <div className="onboard-foot">
        <span className="muted">{selected.length ? selected.join(', ') : 'No folders chosen yet'}</span>
        <button type="button" className="button button-primary" disabled={!selected.length} onClick={() => void setRoots(selected)}>
          Scan {selected.length > 1 ? `${selected.length} folders` : 'folder'}
        </button>
      </div>
    </Frame>
  );
}
