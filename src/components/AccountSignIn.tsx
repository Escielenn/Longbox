/**
 * Signing in to a Longbox account on a device that isn't signed in: type a
 * sign-in code made on a device that is (or paste a link), or use a passkey
 * where this Longbox has them switched on. The account brings its Dropbox,
 * so there's nothing to set up.
 *
 * A typed code is the way in for an iPad's Home Screen app, which opens
 * links in Safari, and Safari keeps its own data, apart from the app.
 */
import { useEffect, useState } from 'react';
import { readCode } from '../lib/account/codes';
import { passkeysOffered } from '../lib/account/config';
import { navigate } from '../router';
import { useStore } from '../store/store';
import { Icon } from './Icon';

/** Whether to offer Sign in with a passkey here: false until the account server says passkeys are on. */
export function usePasskeysOffered(): boolean {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    let live = true;
    void passkeysOffered().then((on) => {
      if (live) setOffered(on);
    });
    return () => {
      live = false;
    };
  }, []);
  return offered;
}

export function AccountSignIn({ lead = false, level }: { lead?: boolean; level?: 1 | 2 | 3 }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'code' | 'passkey' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const passkeys = usePasskeysOffered();
  const Title = `h${level ?? (lead ? 1 : 2)}` as 'h1' | 'h2' | 'h3';

  const signIn = async (how: 'code' | 'passkey') => {
    setBusy(how);
    setError(null);
    try {
      const s = useStore.getState();
      if (how === 'passkey') await s.signInWithPasskey();
      else if ((await s.signInWithCode(code)) === 'join') navigate({ name: 'join', code: readCode(code)!.code });
    } catch (err) {
      if ((err as { code?: string }).code !== 'cancelled') setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={`account-signin${lead ? ' is-lead' : ''}`} aria-labelledby="account-signin-title">
      <Title id="account-signin-title">{lead ? 'Sign in to Longbox' : 'Have a Longbox account?'}</Title>
      <p>
        {lead ? 'Using Longbox on another device already? Sign in and this one gets your library, your reading and your Dropbox, with nothing to set up.' : 'Sign in and this device reads your comics through your account, with nothing to set up.'}
      </p>
      {error ? (
        <p className="notice notice-error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </p>
      ) : null}
      <form
        className="signin-code-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim() && !busy) void signIn('code');
        }}
      >
        <label className="field-label" htmlFor="signin-code">
          Sign-in code
        </label>
        <div className="inline-form">
          <input
            id="signin-code"
            className="input input-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="XXXX-XXXX"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={2000}
            aria-describedby="signin-code-note"
          />
          <button type="submit" className={`button${lead ? ' button-primary' : ''}`} disabled={!!busy || !code.trim()}>
            {busy === 'code' ? 'Signing in' : 'Sign in'}
          </button>
        </div>
        <p className="field-note" id="signin-code-note">
          Make one on a device that’s signed in: Settings, Longbox account, Make a sign-in code. An invite or sign-in link works here too: paste it in.
        </p>
      </form>
      {passkeys ? (
        <button type="button" className="button" disabled={!!busy} onClick={() => void signIn('passkey')}>
          {busy === 'passkey' ? 'Signing in' : 'Sign in with a passkey'}
        </button>
      ) : null}
      {lead ? <p className="fine-print">New to Longbox? Accounts are by invitation: the person who runs this Longbox sends you a link.</p> : null}
    </section>
  );
}
