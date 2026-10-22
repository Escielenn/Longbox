/**
 * Make a sign-in code for another device: large enough to read off this
 * screen and type there (an iPad's Home Screen app can't open a link). It
 * works once, for a few minutes; a link with the same code is there too, for
 * a device that can open one.
 */
import { useEffect, useState } from 'react';
import { showCode } from '../lib/account/codes';
import { CopyField } from '../views/Onboarding';
import { Icon } from './Icon';

const accountCode = () => import('../lib/account/client');

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function SignInCodeMaker({ primary = false }: { primary?: boolean }) {
  const [made, setMade] = useState<{ code: string; expiresAt: string; link: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  // Show when it has run out, rather than leave a code up that no longer works.
  useEffect(() => {
    if (!made) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, Date.parse(made.expiresAt) - Date.now()) + 250);
    return () => clearTimeout(t);
  }, [made]);
  const live = made && Date.parse(made.expiresAt) > Date.now() ? made : null;

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const a = await accountCode();
      const inv = await a.createInvite('recover');
      setMade({ code: inv.code, expiresAt: inv.expiresAt, link: a.inviteLink(inv.code) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin-code">
      <div role="status" aria-live="polite">
        {live ? (
          <div className="signin-code-made">
            <p className="signin-code-value" translate="no">
              {showCode(live.code)}
            </p>
            <p>
              On the other device, open Longbox and type this under Sign in to Longbox. It works once, until {clock(live.expiresAt)}.
            </p>
            <details className="signin-code-link">
              <summary>A link instead, for a device that can open one</summary>
              <CopyField value={live.link} label="Sign-in link" />
            </details>
          </div>
        ) : made ? (
          <p className="muted">That code has run out. Make another when you’re ready to type it.</p>
        ) : null}
      </div>
      {error ? (
        <p className="notice notice-error" role="alert">
          <Icon name="alert" size={18} /> {error}
        </p>
      ) : null}
      <button type="button" className={`button${primary && !live ? ' button-primary' : ''}`} disabled={busy} onClick={() => void make()}>
        {busy ? 'Making a code' : live ? 'Make a new code' : 'Make a sign-in code'}
      </button>
    </div>
  );
}
