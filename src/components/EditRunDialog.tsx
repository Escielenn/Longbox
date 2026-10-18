import { useMemo, useState } from 'react';
import { computeRun, describeMissing, parseRanges } from '../lib/gaps';
import type { Series } from '../lib/library';
import { useStore } from '../store/store';
import { Modal } from './Modal';
import { RunStrip } from './RunStrip';

/** Tell Longbox which issue numbers make up this run, for series that renumbered or that you only collect part of. */
export function EditRunDialog({ series, onClose }: { series: Series; onClose: () => void }) {
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const gapStart = useStore((s) => s.state.settings.gapStart);
  const [mode, setMode] = useState<'auto' | 'ranges'>(series.override?.ranges ? 'ranges' : 'auto');
  const owned = series.comics
    .filter((c) => c.number != null && c.numberValue != null && Number.isInteger(c.numberValue) && c.numberValue > 0)
    .map((c) => c.numberValue!);
  const suggestion = owned.length ? `${Math.min(...owned)}-${Math.max(...owned)}` : '1-12';
  const [text, setText] = useState(series.override?.ranges ?? suggestion);
  const ranges = mode === 'ranges' ? parseRanges(text) : null;

  const preview = useMemo(() => {
    const ownedIssues = series.comics.filter((c) => c.number != null).map((c) => ({ number: c.number!, value: c.numberValue, status: c.status }));
    return computeRun(ownedIssues, {
      ranges: mode === 'ranges' && ranges ? text : null,
      knownIssues: mode === 'auto' ? (series.cv?.issues ?? null) : null,
      count: Math.max(0, ...series.comics.map((c) => c.count ?? 0)) || null,
      startFrom: gapStart,
      printed: new Set([...series.notes].filter(([, n]) => n.print).map(([k]) => k)),
    });
  }, [series, mode, text, ranges, gapStart]);

  const save = () => {
    if (mode === 'ranges' && !ranges) return;
    setSeriesOverride(series.key, { ranges: mode === 'ranges' ? text.trim() : undefined });
    onClose();
  };

  return (
    <Modal
      open
      title="Set the run"
      onClose={onClose}
      footer={
        <>
          <span />
          <div className="button-row">
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="button button-primary" onClick={save} disabled={mode === 'ranges' && !ranges}>
              Save run
            </button>
          </div>
        </>
      }
    >
      <fieldset className="choice-list">
        <legend className="visually-hidden">How to work out the run</legend>
        <label className="choice">
          <input type="radio" name="run-mode" checked={mode === 'auto'} onChange={() => setMode('auto')} />
          <span>
            <strong>Automatic</strong>
            <span className="muted">
              {series.cv
                ? 'Every issue ComicVine lists for this series.'
                : gapStart === 'one'
                  ? 'From #1 to the highest issue you own (or the series total, if the files name one).'
                  : 'From the first issue you own to the highest.'}
            </span>
          </span>
        </label>
        <label className="choice">
          <input type="radio" name="run-mode" checked={mode === 'ranges'} onChange={() => setMode('ranges')} />
          <span>
            <strong>These issue numbers</strong>
            <span className="muted">For renumbered series or partial runs, for example 1-58, 500-700.</span>
          </span>
        </label>
      </fieldset>
      {mode === 'ranges' ? (
        <label className="field">
          <span>Issue numbers</span>
          <input value={text} onChange={(e) => setText(e.target.value)} autoFocus aria-invalid={!ranges} autoComplete="off" />
          {!ranges ? <span className="field-error">Use numbers and ranges separated by commas, like 1-12, 14.</span> : null}
        </label>
      ) : null}
      <div className="run-preview">
        <RunStrip run={preview} />
        <p className="muted">
          {preview.cells.length
            ? preview.missing.length
              ? `${preview.ownedInRun} of ${preview.expectedCount} owned. Missing ${describeMissing(preview.missing, 8)}.`
              : `Complete: all ${preview.expectedCount} owned.`
            : 'No numbered issues to chart.'}
        </p>
      </div>
    </Modal>
  );
}
