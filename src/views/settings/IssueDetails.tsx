/** Settings, ComicVine: looking up issue details (summaries, casts, storylines) in the background. */
import { pausedText, useLookupProgress } from '../../hooks/useLookups';
import { clearLookupProgress, lookUpIssues, stopLookups } from '../../lib/cvDetails';
import { plural } from '../../lib/format';
import { useStore } from '../../store/store';

/** Look up every matched issue on ComicVine, within its hourly limit. */
export function IssueDetails() {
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
