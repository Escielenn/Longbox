/**
 * Settings, Longbox account: who's signed in here, the Dropbox the account
 * keeps, sign-in codes for other devices, Google and Apple sign-in and
 * passkeys (where this Longbox has them switched on), and for the owner the people who use this Longbox and
 * their invite links.
 */
import { useCallback, useEffect, useState } from 'react';
import { AccountSignIn, usePasskeysOffered, useProvidersOffered } from '../../components/AccountSignIn';
import { Icon } from '../../components/Icon';
import { SignInCodeMaker } from '../../components/SignInCode';
import { toast } from '../../components/Toast';
import type { MadeInvite, Passkey, PendingInvite, Person } from '../../lib/account/client';
import { hasAccountSession, LINK_NOTICE_KEY, serverInfo, type Provider } from '../../lib/account/config';
import type { UserIdentity } from '@supabase/auth-js';
import { dropbox } from '../../lib/dropbox/api';
import { useStore } from '../../store/store';
import { CopyField } from '../Onboarding';
import { Section } from './common';

const accountCode = () => import('../../lib/account/client');

const shortDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null);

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

/** Run something that can fail; its failure shows where `fail` puts it, and a cancelled passkey prompt isn't one. */
async function attempt(work: () => Promise<void>, fail: (text: string | null) => void, busy: (b: boolean) => void) {
  busy(true);
  fail(null);
  try {
    await work();
  } catch (err) {
    if ((err as { code?: string }).code !== 'cancelled') fail(errorText(err));
  } finally {
    busy(false);
  }
}

/** Passkeys aren't switched on for this Longbox: say so, and (to the owner) where they're switched on. */
function PasskeysOff({ owner }: { owner: boolean }) {
  return (
    <div className="account-block">
      <h3 className="account-heading">Passkeys</h3>
      <p className="muted">
        Passkeys aren’t switched on for this Longbox, so other devices sign in with a code.
        {owner
          ? ` To sign in with Face ID or Touch ID as well, switch on Passkeys in this Longbox’s Supabase project (Authentication, then Passkeys, with ${window.location.host} as the site), then come back here to save one.`
          : ''}
      </p>
    </div>
  );
}

const PROVIDER_NAME: Record<string, string> = { google: 'Google', apple: 'Apple' };

/** What linking Google or Apple came to, left by the trip there and back (see boot). */
function takeLinkNotice(): { text: string; tone: 'info' | 'error' } | null {
  try {
    const raw = window.sessionStorage.getItem(LINK_NOTICE_KEY);
    window.sessionStorage.removeItem(LINK_NOTICE_KEY);
    return raw ? (JSON.parse(raw) as { text: string; tone: 'info' | 'error' }) : null;
  } catch {
    return null;
  }
}

/** Google and Apple as ways into the account: which are linked, and linking (or unlinking) them. */
function SignInMethods() {
  const offered = useProvidersOffered();
  const [list, setList] = useState<UserIdentity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setList(await (await accountCode()).identities());
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => {
    const notice = takeLinkNotice();
    if (notice?.tone === 'error') setError(notice.text);
    else if (notice) toast(notice.text);
    void load();
  }, [load]);
  const linked = (list ?? []).filter((i) => i.provider === 'google' || i.provider === 'apple');
  const unlinked = offered.filter((p) => !linked.some((i) => i.provider === p));
  if (!offered.length && !linked.length) return null;
  return (
    <div className="account-block">
      <h3 className="account-heading">Google and Apple</h3>
      <p className="muted">Link Google or Apple to your account and any device can sign in with it, no code needed.</p>
      <Problem text={error} />
      {linked.length ? (
        <ul className="sign-in-methods">
          {linked.map((i) => (
            <li key={i.identity_id}>
              <span>
                <strong>{PROVIDER_NAME[i.provider]}</strong>
                {typeof i.identity_data?.email === 'string' ? <span className="muted"> {i.identity_data.email}</span> : null}
              </span>
              <button
                type="button"
                className="button button-small button-quiet"
                disabled={busy || (list?.length ?? 0) < 2}
                onClick={() => {
                  if (!window.confirm(`Stop signing in with ${PROVIDER_NAME[i.provider]}? Devices already signed in stay signed in.`)) return;
                  void attempt(
                    async () => {
                      await (await accountCode()).unlinkProvider(i);
                      await load();
                      toast(`${PROVIDER_NAME[i.provider]} unlinked`);
                    },
                    setError,
                    setBusy,
                  );
                }}
              >
                Unlink
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {list && unlinked.length ? (
        <div className="signin-providers">
          {unlinked.map((p: Provider) => (
            <button key={p} type="button" className="button" disabled={busy} onClick={() => void attempt(async () => (await accountCode()).linkProvider(p), setError, setBusy)}>
              Link {PROVIDER_NAME[p]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Passkeys({ owner }: { owner: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void serverInfo().then((i) => {
      if (live) setOn(i.passkeys);
    });
    return () => {
      live = false;
    };
  }, []);
  if (on === null) return null;
  return on ? <PasskeyList /> : <PasskeysOff owner={owner} />;
}

function PasskeyList() {
  const [list, setList] = useState<Passkey[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = usePasskeysOffered();
  const load = useCallback(async () => {
    try {
      setList(await (await accountCode()).passkeys());
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="account-block">
      <h3 className="account-heading">Passkeys</h3>
      {list === null && !error ? <p className="muted">Looking up your passkeys…</p> : null}
      {list?.length === 0 ? <p className="muted">No passkeys yet. Other devices sign in with a code.</p> : null}
      {list?.length ? (
        <ul className="account-list" role="list">
          {list.map((p) => (
            <li key={p.id}>
              <span>
                <strong>{p.friendly_name || 'Passkey'}</strong>
                <span className="muted">
                  {' '}
                  · saved {shortDate(p.created_at)}
                  {p.last_used_at ? `, last used ${shortDate(p.last_used_at)}` : ''}
                </span>
              </span>
              <button
                type="button"
                className="button button-small button-quiet"
                disabled={busy}
                aria-label={`Remove the passkey ${p.friendly_name || ''} saved ${shortDate(p.created_at)}`}
                onClick={() => {
                  if (list.length === 1 && !window.confirm('This is your only passkey. Without it, other devices sign in with a code from a device that’s signed in. Remove it?')) return;
                  void attempt(async () => {
                    await (await accountCode()).removePasskey(p.id);
                    await load();
                  }, setError, setBusy);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Problem text={error} />
      {supported ? (
        <button
          type="button"
          className="button button-small"
          disabled={busy}
          onClick={() =>
            void attempt(async () => {
              await (await accountCode()).registerPasskey();
              await load();
              toast('Passkey saved');
            }, setError, setBusy)
          }
        >
          Add a passkey on this device
        </button>
      ) : null}
    </div>
  );
}

/** A sign-in code for a device that isn't signed in yet: typed there, it signs in once. */
function AnotherDevice() {
  const passkeys = usePasskeysOffered();
  return (
    <div className="account-block">
      <h3 className="account-heading">Sign in another device</h3>
      <p className="muted">
        Make a sign-in code here and type it into Longbox on the other device, your iPad say. It works once, for 15 minutes.
        {passkeys ? ' A device that has your passkey (through iCloud Keychain or Google Password Manager) can choose Sign in with a passkey instead.' : ''}
      </p>
      <SignInCodeMaker />
    </div>
  );
}

function People({ lockOn }: { lockOn: boolean }) {
  const [data, setData] = useState<{ invites: PendingInvite[]; members: Person[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<(MadeInvite & { link: string; forName?: string }) | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await (await accountCode()).people());
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const makeLink = (kind: 'join' | 'recover', person?: Person) =>
    void attempt(
      async () => {
        const a = await accountCode();
        const inv = await a.createInvite(kind, kind === 'join' ? { label: label.trim() || undefined } : { userId: person!.userId });
        setMade({ ...inv, link: a.inviteLink(inv.code), forName: person?.name });
        setLabel('');
        await load();
      },
      setError,
      setBusy,
    );

  const open = data?.invites.filter((i) => !i.usedAt && !i.expired) ?? [];
  return (
    <div className="account-block">
      <h3 className="account-heading">People</h3>
      {data === null && !error ? <p className="muted">Looking up who uses this Longbox…</p> : null}
      {data ? (
        <ul className="account-list" role="list">
          {data.members.map((m) => (
            <li key={m.userId}>
              <span>
                <strong>{m.name}</strong>
                {m.role === 'owner' ? <span className="tag">Owner</span> : null}
                <span className="muted">
                  {m.email ? ` · ${m.email}` : ''}
                  {m.lastSignIn ? ` · signed in ${shortDate(m.lastSignIn)}` : ''}
                </span>
              </span>
              {m.role !== 'owner' ? (
                <span className="account-actions">
                  <button type="button" className="button button-small button-quiet" disabled={busy} onClick={() => makeLink('recover', m)}>
                    Sign-in link
                  </button>
                  <button
                    type="button"
                    className="button button-small button-quiet"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Remove ${m.name}? Their account and its Dropbox connection go; their comics and reading stay in their own Dropbox.`)) return;
                      void attempt(async () => {
                        await (await accountCode()).removeMember(m.userId);
                        await load();
                        toast(`${m.name} removed`);
                      }, setError, setBusy);
                    }}
                  >
                    Remove
                  </button>
                </span>
              ) : null}
            </li>
          ))}
          {open.map((i) => (
            <li key={i.id}>
              <span>
                <strong>
                  {i.kind === 'recover' ? `Sign-in ${i.own ? 'code' : 'link'} for ${i.forName ?? 'a member'}` : i.label ? `Invite for ${i.label}` : 'Invite link'}
                </strong>
                <span className="muted"> · not used yet, until {shortDate(i.expiresAt)}</span>
              </span>
              <button
                type="button"
                className="button button-small button-quiet"
                disabled={busy}
                onClick={() =>
                  void attempt(async () => {
                    await (await accountCode()).revokeInvite(i.id);
                    if (made?.id === i.id) setMade(null);
                    await load();
                  }, setError, setBusy)
                }
              >
                Withdraw
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Problem text={error} />
      {made ? (
        <div className="notice account-made" role="status">
          <p>
            {made.kind === 'recover'
              ? `Send this to ${made.forName ?? 'them'}. It signs them in once, until ${shortDate(made.expiresAt)}: they open it, or paste it into Longbox under Sign in to Longbox.`
              : `Send this link to the person you’re inviting. It works once, until ${shortDate(made.expiresAt)}.`}
          </p>
          <CopyField value={made.link} label={made.kind === 'recover' ? 'Sign-in link' : 'Invite link'} />
        </div>
      ) : null}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          makeLink('join');
        }}
      >
        <label className="visually-hidden" htmlFor="invite-label">
          Who the invite is for
        </label>
        <input id="invite-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Who it’s for (optional)" maxLength={80} />
        <button type="submit" className="button" disabled={busy}>
          Make an invite link
        </button>
      </form>
      <p className="muted">
        Each person connects their own Dropbox, with your Dropbox app. If Dropbox says the app is in development, open it in the Dropbox App Console and choose Enable
        additional users.{lockOn ? ' The site password is on, so they need it too.' : ''}
      </p>
    </div>
  );
}

export function AccountSection({ lockOn }: { lockOn: boolean }) {
  const member = useStore((s) => s.member);
  const account = useStore((s) => s.account);
  const signedIn = hasAccountSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (signedIn) void useStore.getState().loadMember().catch((err) => setError(errorText(err)));
  }, [signedIn]);

  const description = 'Your account keeps your Dropbox connection, so each device you use only signs in, and needs nothing else.';
  if (!signedIn) {
    return (
      <Section title="Longbox account" description={description}>
        <p className="muted">This device isn’t signed in to a Longbox account. Accounts are by invitation.</p>
        <AccountSignIn level={3} />
      </Section>
    );
  }

  const via = dropbox.viaAccount;
  const own = dropbox.signedIn && !via;
  const linked = member?.dropbox ?? null;
  const sameAccount = own && linked && dropbox.accountId === linked.accountId;
  return (
    <Section title="Longbox account" description={description}>
      {member ? (
        <>
          <div className="settings-row">
            <div>
              <strong>{member.name}</strong>
              {member.role === 'owner' ? <span className="tag">Owner</span> : null}
              {member.email ? <div className="muted">{member.email}</div> : null}
            </div>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={async () => {
                const s = useStore.getState();
                if ((await s.signOut()) !== 'unsaved') return;
                if (window.confirm('Your latest changes haven’t reached Dropbox yet, perhaps because you’re offline. Signing out now loses them. Sign out anyway?')) await s.signOut(true);
              }}
            >
              Sign out on this device
            </button>
          </div>
          <div className="account-block">
            <h3 className="account-heading">Dropbox</h3>
            {linked && via ? (
              <p className="muted">
                This device reads {linked.name ? `${linked.name}’s` : 'your'} Dropbox{linked.email ? ` (${linked.email})` : ''} through your account. Any device you sign in on
                does the same.
              </p>
            ) : linked && sameAccount ? (
              <p className="muted">Your account keeps this Dropbox, but this device still connects to it itself. Use your account’s connection, and this device needs nothing of its own.</p>
            ) : linked && own ? (
              <p className="muted">
                This device connects to {account?.name ? `${account.name}’s` : 'another'} Dropbox, not the one your account keeps ({linked.name ?? linked.email}). Switching shows
                your account’s library here instead.
              </p>
            ) : own ? (
              <p className="muted">Your account doesn’t keep a Dropbox yet. Keep this device’s connection with it, and every device you sign in on reads your comics from it.</p>
            ) : (
              <p className="muted">Your account doesn’t keep a Dropbox yet.</p>
            )}
            <Problem text={error} />
            <div className="button-row">
              {!linked && own ? (
                <button type="button" className="button button-small" disabled={busy} onClick={() => void attempt(() => useStore.getState().keepDropboxWithAccount(), setError, setBusy)}>
                  Keep this device’s Dropbox with my account
                </button>
              ) : null}
              {linked && own ? (
                <button type="button" className="button button-small" disabled={busy} onClick={() => void attempt(() => useStore.getState().useAccountDropbox(), setError, setBusy)}>
                  Use my account’s Dropbox here
                </button>
              ) : null}
              {linked ? (
                <button
                  type="button"
                  className="button button-small button-quiet"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm('Take Dropbox off your account? Every device signed in to it loses Dropbox until you connect it again.')) return;
                    void attempt(() => useStore.getState().removeDropboxFromAccount(), setError, setBusy);
                  }}
                >
                  Take Dropbox off my account
                </button>
              ) : null}
            </div>
          </div>
          <AnotherDevice />
          <SignInMethods />
          <Passkeys owner={member.role === 'owner'} />
          {member.role === 'owner' ? <People lockOn={lockOn} /> : null}
        </>
      ) : error ? (
        <Problem text={error} />
      ) : (
        <p className="muted">Looking up your account…</p>
      )}
    </Section>
  );
}
