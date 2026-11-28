/**
 * Picking several things at once: series on the series list, issues on a
 * series page. A bar along the bottom says how many are picked and moves
 * every picked issue into one series.
 */
import { useCallback, useEffect, useState } from 'react';
import { plural } from '../lib/format';
import { Icon } from './Icon';

export interface Selection {
  on: boolean;
  ids: Set<string>;
  start: () => void;
  stop: () => void;
  toggle: (id: string) => void;
  setAll: (ids: string[]) => void;
}

export function useSelection(): Selection {
  const [on, setOn] = useState(false);
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  const stop = useCallback(() => {
    setOn(false);
    setIds(new Set());
  }, []);
  const start = useCallback(() => setOn(true), []);
  const toggle = useCallback(
    (id: string) =>
      setIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const setAll = useCallback((list: string[]) => setIds(new Set(list)), []);

  // Escape leaves selecting, unless a dialog is open on top.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, stop]);

  return { on, ids, start, stop, toggle, setAll };
}

/** The "Select" button that starts picking, or "Done" while picking. */
export function SelectToggle({ selection, label }: { selection: Selection; label: string }) {
  return selection.on ? (
    <button type="button" className="button" onClick={selection.stop}>
      Done
    </button>
  ) : (
    <button type="button" className="button" onClick={selection.start} aria-label={label}>
      <Icon name="tick" size={18} /> Select
    </button>
  );
}

/** The bar along the bottom while picking. */
export function SelectionBar({
  selection,
  noun,
  issueCount,
  allIds,
  onMerge,
  action = 'Merge into one series',
}: {
  selection: Selection;
  /** What's being picked: "series" or "issue". */
  noun: string;
  /** How many issues the picked items hold, when that differs from what's picked. */
  issueCount?: number;
  allIds: string[];
  onMerge: () => void;
  action?: string;
}) {
  if (!selection.on) return null;
  const n = selection.ids.size;
  const allPicked = allIds.length > 0 && allIds.every((id) => selection.ids.has(id));
  const what = noun === 'series' ? `${n.toLocaleString()} series` : plural(n, noun);
  return (
    <div className="selection-bar" role="region" aria-label="Selected">
      <span className="selection-count" aria-live="polite">
        {n ? what : `Pick ${noun === 'series' ? 'series' : 'issues'}`}
        {n && issueCount != null ? <span className="muted"> · {plural(issueCount, 'issue')}</span> : null}
      </span>
      <button type="button" className="button button-quiet" onClick={() => selection.setAll(allPicked ? [] : allIds)}>
        {allPicked ? 'Clear' : 'Select all'}
      </button>
      <button type="button" className="button button-primary" disabled={!n} onClick={onMerge}>
        <Icon name="merge" size={18} /> {action}
      </button>
      <button type="button" className="icon-button" onClick={selection.stop} aria-label="Stop selecting">
        <Icon name="close" size={20} />
      </button>
    </div>
  );
}
