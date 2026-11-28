/**
 * Opening an invite link: make a Longbox account (or, with a sign-in link,
 * sign in to yours), save a passkey where this Longbox has them switched on,
 * give the account its Dropbox, and make a sign-in code for the next device.
 */
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { SignInCodeMaker } from '../components/SignInCode';
import type { InviteInfo } from '../lib/account/client';
import { readCode } from '../lib/account/codes';
import { hasAccountSession, passkeysOffered } from '../lib/account/config';
import { suggestHomeScreen } from '../lib/device';
import { dropbox } from '../lib/dropbox/api';
import { navigate } from '../router';
import { useStore } from '../store/store';
import { Frame } from './Onboarding';

type Step = 'checking' | 'invalid' | 'details' | 'passkey' | 'dropbox' | 'done';

const accountCode = () => import('../lib/account/client');

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function Problem({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="notice notice-error" role="alert">
      <Icon name="alert" size={18} /> {text}
    </p>
  );
}

export function JoinView({ code }: { code: string }) {
  const [step, setStep] = useState<Step>('checking');
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const member = useStore((s) => s.member);
  const account = useStore((s) => s.account);

  useEffect(() => {
    let live = true;
    void accountCode()
      .then((a) => a.checkInvite(code))
      .then(
        (i) => {
          if (!live) return;
          setInfo(i);
          setStep('details');
        },
        (err) => {
          if (!live) return;
          setError(errorText(err));
          setStep('invalid');
        },
      );
    return () => {
      live = false;
    };
  }, [code]);

  /** Run one step's work, showing its error if it fails. */
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      if ((err as { code?: string }).code !== 'cancelled') setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** Signed in: save a passkey next, where this Longbox offers them, or go straight on to Dropbox. */
  const afterSignIn = async () => {
    if (await passkeysOffered()) setStep('passkey');
    else await afterPasskey();
  };

  const afterPasskey = async () => {
    const m = await useStore.getState().loadMember();
    // The account already has a Dropbox and this device has none: read it, and that's everything.
    if (m?.dropbox && !dropbox.signedIn) {
      await useStore.getState().accountSignedIn();
      setStep('done');
      return;
    }
    setStep('dropbox');
  };

  let body: React.ReactNode;
  if (step === 'checking') {
    body = <p className="muted">Checking your invite link…</p>;
  } else if (step === 'invalid') {
    body = (
      <>
        <h1>This link won’t open Longbox</h1>
        <Problem text={error} />
        <a className="button" href="#/">
          Open Longbox
        </a>
      </>
    );
  } else if (step === 'details' && info?.kind === 'recover') {
    const who = info.account?.name ?? 'a Longbox member';
    const masked = info.account?.email;
    // A short sign-in code is made by a member for their own device; arriving as a link from someone else, it would sign you in to their account.
    const ownCode = readCode(code)?.typed ?? false;
    body = (
      <>
        <h1>Sign in to Longbox</h1>
        <p>
          This signs this device in to the Longbox account of <strong>{who}</strong>
          {masked ? ` (${masked})` : ''}. It works once.
        </p>
        <p className="notice">
          {ownCode
            ? `Only use a sign-in link you made yourself. If someone else sent it to you, it signs you in to their account, and anything you connect (like your Dropbox) would go to them.`
            : `Only go on if that’s your account. If it isn’t, close this page.`}
        </p>
        {hasAccountSession() ? <p className="notice">This device is signed in to a Longbox account now. Going on signs that one out on this device.</p> : null}
        <Problem text={error} />
        <button
          type="button"
          className="button button-primary button-large"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await (await accountCode()).acceptInvite(code);
              await afterSignIn();
            })
          }
        >
          {busy ? 'Signing in' : 'Sign me in'}
        </button>
      </>
    );
  } else if (step === 'details') {
    const valid = name.trim().length > 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    body = (
      <>
        <h1>You’re invited to Longbox</h1>
        <p>
          Longbox reads comics from your own Dropbox, keeps your place, your ratings and your notes, and works on every device you sign in on.
          {info?.label ? ` This link is for ${info.label}.` : ''}
        </p>
        {hasAccountSession() ? <p className="notice">This device is signed in to another Longbox account. Making a new one here signs that one out on this device.</p> : null}
        <Problem text={error} />
        <form
          className="join-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            void run(async () => {
              await (await accountCode()).acceptInvite(code, name.trim(), email.trim());
              await afterSignIn();
            });
          }}
        >
          <label className="field">
            <span className="field-label">Your name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} required />
          </label>
          <label className="field">
            <span className="field-label">Your email</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required aria-describedby="join-email-note" />
            <span className="field-note" id="join-email-note">
              It names your account. Longbox doesn’t send you mail.
            </span>
          </label>
          <button type="submit" className="button button-primary button-large" disabled={busy || !valid}>
            {busy ? 'Making your account' : 'Make my account'}
          </button>
        </form>
      </>
    );
  } else if (step === 'passkey') {
    body = (
      <>
        <h1>Save a passkey</h1>
        <p>
          A passkey signs you in to Longbox with Face ID, Touch ID or your device’s PIN. If your passwords sync (iCloud Keychain, Google Password Manager), your
          other devices have it too.
        </p>
        <Problem text={error} />
        <div className="button-row">
          <button
            type="button"
            className="button button-primary button-large"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await (await accountCode()).registerPasskey();
                await afterPasskey();
              })
            }
          >
            {busy ? 'Saving' : 'Save a passkey'}
          </button>
          <button type="button" className="button" disabled={busy} onClick={() => void run(afterPasskey)}>
            Not now
          </button>
        </div>
      </>
    );
  } else if (step === 'dropbox') {
    const own = dropbox.signedIn && !dropbox.viaAccount;
    const same = own && member?.dropbox && dropbox.accountId === member.dropbox.accountId;
    body = (
      <>
        <h1>Your Dropbox</h1>
        {member ? (
          <p className="muted">
            Signed in to Longbox as <strong>{member.name}</strong>
            {member.email ? ` (${member.email})` : ''}. A Dropbox you keep here goes with this account.
          </p>
        ) : null}
        {member?.dropbox ? (
          own && !same ? (
            <p>
              Your account reads {member.dropbox.name ?? 'a Dropbox'}’s comics, but this device is connected to {account?.name ?? 'another Dropbox'}. It stays as it is; you can
              switch in Settings.
            </p>
          ) : (
            <p>Your account already has your Dropbox ({member.dropbox.name ?? member.dropbox.email}). This device can read it through your account.</p>
          )
        ) : own ? (
          <p>
            This device reads {account?.name ? `${account.name}’s` : 'your'} Dropbox. Keep that connection with your account, and every device you sign in on reads it
            too, with nothing to set up.
          </p>
        ) : (
          <p>Connect your Dropbox once. Your account keeps the connection, so every device you sign in on reads your comics from it.</p>
        )}
        <Problem text={error} />
        <div className="button-row">
          {member?.dropbox ? (
            same ? (
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void run(async () => {
                await useStore.getState().useAccountDropbox();
                setStep('done');
              })}>
                Use it through my account
              </button>
            ) : null
          ) : own ? (
            <button type="button" className="button button-primary" disabled={busy} onClick={() => void run(async () => {
              await useStore.getState().keepDropboxWithAccount();
              setStep('done');
            })}>
              {busy ? 'Keeping it' : 'Keep it with my account'}
            </button>
          ) : (
            <button type="button" className="button button-primary button-large" disabled={busy} onClick={() => void run(() => useStore.getState().connect())}>
              {busy ? 'Opening Dropbox' : 'Connect Dropbox'}
            </button>
          )}
          {member?.dropbox && !same ? (
            <button type="button" className="button" onClick={() => setStep('done')}>
              Done
            </button>
          ) : own ? (
            <button type="button" className="button" disabled={busy} onClick={() => setStep('done')}>
              Not now
            </button>
          ) : null}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <h1>You’re all set</h1>
        <p>
          To use Longbox on your iPad or another device, make a sign-in code here and type it into Longbox there. You can make one any time in Settings, Longbox
          account.
        </p>
        {suggestHomeScreen() ? (
          <p className="notice">
            For this {/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad'}: add Longbox to your Home Screen (Share, then Add to Home Screen), open it from there, and type
            a code from here. The Home Screen app keeps its own data, apart from Safari, so it signs in once itself.
          </p>
        ) : null}
        <SignInCodeMaker />
        <button type="button" className="button button-primary button-large" onClick={() => navigate({ name: 'home' }, true)}>
          Go to Longbox
        </button>
      </>
    );
  }

  return (
    <Frame>
      <div className="join" aria-live="polite">
        {body}
      </div>
    </Frame>
  );
}
