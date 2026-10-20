/** Settings, ComicVine: the self-test of the lookups Longbox depends on. */
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { runComicVineSelfTest, selfTestReport, type CheckStatus, type SelfTestCheck } from '../../lib/cvSelfTest';
import { APP_VERSION } from '../../lib/version';
import { useStore } from '../../store/store';
import { useState } from 'react';

export const STATUS_WORDS: Record<CheckStatus, string> = { running: 'Checking', ok: 'Works', problem: 'Problem', info: 'Result', skipped: 'Skipped' };

/** Runs the ComicVine checks with your key and shows what came back, ready to copy. */
export function ComicVineSelfTest() {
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
