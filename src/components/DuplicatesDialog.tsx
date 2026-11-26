/**
 * Find duplicates: series that look like one series split in two (merge them
 * in one go), and issues you have more than one file of (Longbox never
 * deletes files, so it shows where each copy is).
 */
import { useMemo, useState } from 'react';
import { bytes, issueLabel, plural, seriesTitle } from '../lib/format';
import type { Series } from '../lib/library';
import { findDuplicateIssues, findDuplicateSeries } from '../lib/tidy';
import { useStore } from '../store/store';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { dropboxWebUrl } from './IssueTile';
import { Modal } from './Modal';
import { moveComicsWithUndo } from './moveComics';

const DISMISSED = 'longbox.notDuplicates';

function loadDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(DISMISSED) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveDismissed(ids: Set<string>) {
  try {
    window.localStorage.setItem(DISMISSED, JSON.stringify([...ids]));
  } catch {
    /* private mode: it just won't be remembered */
  }
}

function range(s: Series): string {
  const nums = s.comics.filter((c) => c.number != null);
  if (!nums.length) return plural(s.comics.length, 'issue');
  const first = issueLabel(nums[0]);
  const last = issueLabel(nums[nums.length - 1]);
  return `${plural(s.comics.length, 'issue')}, ${first === last ? first : `${first} to ${last}`}`;
}

export function DuplicatesDialog({ onClose }: { onClose: () => void }) {
  const library = useStore((s) => s.library);
  const [dismissed, setDismissed] = useState(loadDismissed);
  const [keep, setKeep] = useState<Record<string, string>>({});
  const groups = useMemo(() => findDuplicateSeries(library, dismissed), [library, dismissed]);
  const twice = useMemo(() => findDuplicateIssues(library), [library]);

  const dismiss = (id: string) => {
    const next = new Set(dismissed).add(id);
    saveDismissed(next);
    setDismissed(next);
  };

  return (
    <Modal open wide title="Find duplicates" onClose={onClose} className="tidy-dialog">
      <section aria-label="Series that look like one">
        <h3 className="tidy-head">Series that look like one</h3>
        {groups.length ? (
          <ul className="dup-groups">
            {groups.map((g) => {
              const target = g.series.find((s) => s.key === keep[g.id]) ?? g.series[0];
              return (
                <li key={g.id} className="dup-group">
                  <p className="muted">{g.reason}.</p>
                  <div className="dup-choices" role="radiogroup" aria-label="Keep the name of">
                    {g.series.map((s) => (
                      <label key={s.key} className={`dup-choice${s === target ? ' is-kept' : ''}`}>
                        <input type="radio" name={g.id} checked={s === target} onChange={() => setKeep({ ...keep, [g.id]: s.key })} />
                        <Cover file={s.cover.file} title={s.name} number={issueLabel(s.cover)} fallback={s.cover.cvCover} prefer={s.cover.preferCvCover} />
                        <span className="dup-text">
                          <strong>{seriesTitle(s)}</strong>
                          <span className="muted">{[s.publisher, range(s)].filter(Boolean).join(' · ')}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button button-primary"
                      onClick={() => moveComicsWithUndo(g.series.filter((s) => s !== target).flatMap((s) => s.comics), target)}
                    >
                      <Icon name="merge" size={18} /> Merge into {target.name}
                    </button>
                    <button type="button" className="button button-quiet" onClick={() => dismiss(g.id)}>
                      They’re different
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">None found. Series with the same name but repeating issue numbers (two volumes of Batman, say) are left apart.</p>
        )}
        {dismissed.size ? (
          <button
            type="button"
            className="button button-quiet button-small"
            onClick={() => {
              saveDismissed(new Set());
              setDismissed(new Set());
            }}
          >
            Show the ones I said were different
          </button>
        ) : null}
      </section>

      <section aria-label="Issues you have twice" className="tidy-section">
        <h3 className="tidy-head">Issues you have more than once</h3>
        {twice.length ? (
          <>
            <p className="muted">Longbox never deletes files. Remove the copy you don’t want in Dropbox and it drops off at the next scan.</p>
            <ul className="dup-issues">
              {twice.map((d) => (
                <li key={`${d.series.key}|${d.label}`}>
                  <strong>{d.label}</strong>
                  <ul>
                    {d.comics.map((c) => (
                      <li key={c.id}>
                        <span className="dup-file" title={c.file.path}>
                          {c.file.name}
                        </span>
                        <span className="muted">{bytes(c.file.size)}</span>
                        <a className="text-link" href={dropboxWebUrl(c.file.path)} target="_blank" rel="noopener noreferrer">
                          Show in Dropbox
                        </a>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">None. Every issue is here once.</p>
        )}
      </section>
    </Modal>
  );
}
