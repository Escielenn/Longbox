/** Settings, Metron: your Metron sign-in, and filling in each issue's credits for matched series. */
import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { plural } from '../../lib/format';
import { checkAccount } from '../../lib/metron';
import { creditsProgress, stopCredits, subscribeCredits, type CreditsProgress } from '../../lib/metronCredits';
import { creditsToFill, fillMetronCredits } from '../../store/metronCredits';
import { useStore } from '../../store/store';
import { Section } from './common';

/** Progress of a credits run, wherever it was started. */
export function useCreditsProgress(): CreditsProgress | null {
  const [p, setP] = useState<CreditsProgress | null>(() => creditsProgress());
  useEffect(() => subscribeCredits(setP), []);
  return p;
}

/** "Filled in 12 of 40 issues" and what went wrong, for a run's end. */
export function creditsSummary(p: CreditsProgress): string {
  const parts = [`Credits for ${plural(p.found, 'issue')} from Metron`];
  if (p.missingSeries.length) parts.push(`Metron doesn’t have ${p.missingSeries.slice(0, 3).join(', ')}${p.missingSeries.length > 3 ? ` and ${p.missingSeries.length - 3} more` : ''}`);
  if (p.error) parts.push(p.error);
  return parts.join('. ');
}

export function MetronSection() {
  const account = useStore((s) => s.local.metron);
  const setLocal = useStore((s) => s.setLocal);
  // Subscribed so the count of issues still to fill stays current as credits come in.
  useStore((s) => s.library);
  useStore((s) => s.meta.comics);
  const [user, setUser] = useState(account?.user ?? '');
  const [password, setPassword] = useState(account?.password ?? '');
  const [status, setStatus] = useState<string | null>(null);
  const progress = useCreditsProgress();
  const toFill = account ? creditsToFill() : null;

  return (
    <Section
      title="Metron"
      description="Optional. Fills in who worked on each issue (writer, artist, colorist, letterer, cover artist, editor) for series you’ve matched on ComicVine, so you can find your comics by creator. Uses your own free Metron account."
    >
      <form
        className="inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const next = user.trim() && password ? { user: user.trim(), password } : undefined;
          setLocal({ metron: next });
          if (!next) {
            setStatus('Sign-in removed from this device.');
            return;
          }
          setStatus('Checking the sign-in');
          try {
            await checkAccount(next);
            setStatus('Sign-in works.');
          } catch (err) {
            setStatus((err as Error).message);
          }
        }}
      >
        <label className="visually-hidden" htmlFor="metron-user">
          Metron username
        </label>
        <input id="metron-user" className="input" value={user} onChange={(e) => setUser(e.target.value)} placeholder="Metron username" autoComplete="username" spellCheck={false} />
        <label className="visually-hidden" htmlFor="metron-password">
          Metron password
        </label>
        <input
          id="metron-password"
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoComplete="current-password"
        />
        <button type="submit" className="button">
          Save
        </button>
      </form>
      <p className="muted">
        {status ?? (
          <>
            Make a free account at{' '}
            <a className="text-link" href="https://metron.cloud/accounts/signup/" target="_blank" rel="noopener noreferrer">
              metron.cloud
            </a>
            . It stays in this browser (until you sign out) and isn’t saved to Dropbox; the credits it finds sync to your other devices. Use a password you don’t use
            anywhere else.
          </>
        )}
      </p>
      {account ? (
        progress?.running ? (
          <div className="cover-run" role="status">
            <div className="meter" role="progressbar" aria-label="Issues looked up" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
            </div>
            <p className="muted">
              Looking up credits: {progress.done.toLocaleString()} of {plural(progress.total, 'issue')}. Metron allows 20 lookups a minute, so a big library takes a while. You can leave this page; it carries on.
            </p>
            <div className="button-row">
              <button type="button" className="button" onClick={stopCredits}>
                Stop
              </button>
            </div>
          </div>
        ) : (
          <div className="settings-row">
            <div>
              <strong>Fill in credits</strong>
              <div className="muted">
                {toFill && toFill.issues
                  ? `${plural(toFill.issues, 'issue')} in ${plural(toFill.series, 'matched series', 'matched series')} have no credits from Metron yet. About ${Math.max(1, Math.ceil((toFill.issues * 3.1) / 60))} minutes.`
                  : 'Every issue in your matched series has its credits from Metron.'}
                {progress && !progress.running ? ` Last run: ${creditsSummary(progress)}.` : ''}
              </div>
            </div>
            <button
              type="button"
              className="button"
              disabled={!toFill?.issues}
              onClick={() =>
                void fillMetronCredits().then(
                  (p) => toast(creditsSummary(p), p.error ? 'error' : 'info'),
                  (err) => toast((err as Error).message, 'error'),
                )
              }
            >
              <Icon name="users" size={18} /> Fill in credits
            </button>
          </div>
        )
      ) : null}
    </Section>
  );
}
