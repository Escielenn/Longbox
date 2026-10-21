/**
 * Sign in to a Longbox account with a passkey, on the first screens a new
 * device sees: the account brings its Dropbox, so there's nothing to set up.
 */
import { useState } from 'react';
import { passkeysSupported } from '../lib/account/config';
import { useStore } from '../store/store';
import { Icon } from './Icon';

export function AccountSignIn({ lead = false }: { lead?: boolean }) {
  const signIn = useStore((s) => s.signInWithPasskey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!passkeysSupported()) return null;
  return (
    <section className={`account-signin${lead ? ' is-lead' : ''}`} aria-labelledby="account-signin-title">
      <h2 id="account-signin-title">{lead ? 'Sign in to Longbox' : 'Have a Longbox account?'}</h2>
      <p>Sign in with your passkey (Face ID, Touch ID or your device’s PIN) and this device gets your library, with nothing to set up.</p>
      {error ? (
        <p className="notice notice-error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </p>
      ) : null}
      <button
        type="button"
        className={`button${lead ? ' button-primary button-large' : ''}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await signIn();
          } catch (err) {
            const code = (err as { code?: string }).code;
            if (code !== 'cancelled') setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Signing in' : 'Sign in with a passkey'}
      </button>
      <p className="fine-print">Accounts are by invitation: the person who runs this Longbox sends you a link.</p>
    </section>
  );
}
