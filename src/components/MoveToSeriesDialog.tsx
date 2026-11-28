/**
 * File comics under another series: one issue from its card or menu, every
 * issue of a series (from the series menu, or by dropping one series card on
 * another), or several picked at once and merged into one series. The files
 * stay put in Dropbox; the choice syncs as a correction.
 */
import { useMemo, useState } from 'react';
import { issueLabel, plural } from '../lib/format';
import type { Comic, Series } from '../lib/library';
import { naturalCompare } from '../lib/naturalSort';
import { seriesKey as nameKey } from '../lib/parseFilename';
import { useStore } from '../store/store';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { matchesSeriesQuery, moveComicsWithUndo, nameSimilarity } from './moveComics';

export function MoveToSeriesDialog({
  comicIds,
  onClose,
  merge = false,
  onMoved,
}: {
  comicIds: string[];
  onClose: () => void;
  /** Picked from a selection: say "merge" rather than "move". */
  merge?: boolean;
  /** After the issues have moved (not when the dialog is just closed). */
  onMoved?: () => void;
}) {
  const library = useStore((s) => s.library);
  const comics = useMemo(() => comicIds.map((id) => library.byId.get(id)).filter((c): c is Comic => !!c), [comicIds, library]);
  const [query, setQuery] = useState('');
  const q = query.trim();
  const from = useMemo(() => new Set(comics.map((c) => c.seriesKey)), [comics]);
  const fromName = comics[0]?.seriesName ?? '';
  // Issues from more than one series can merge into one of those series too.
  const picked = useMemo(
    () =>
      from.size > 1
        ? [...from]
            .map((k) => library.seriesByKey.get(k))
            .filter((s): s is Series => !!s)
            .sort((a, b) => b.comics.length - a.comics.length || naturalCompare(a.name, b.name))
        : [],
    [from, library.seriesByKey],
  );

  const options = useMemo(() => {
    const others = library.series.filter((s) => picked.length || !from.has(s.key));
    if (q) {
      return others
        .filter((s) => matchesSeriesQuery(s.name, q))
        .sort((a, b) => nameSimilarity(q, b.name) - nameSimilarity(q, a.name) || naturalCompare(a.name, b.name))
        .slice(0, 60);
    }
    // Nothing typed yet: the series whose names are closest to this one.
    return others
      .filter((s) => !from.has(s.key))
      .map((s) => [s, nameSimilarity(fromName, s.name)] as const)
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1] || naturalCompare(a[0].name, b[0].name))
      .slice(0, 12)
      .map(([s]) => s);
  }, [library.series, from, q, fromName, picked.length]);

  if (!comics.length) return null;
  const exact = q && library.series.some((s) => nameKey(s.name) === nameKey(q));
  const what = comics.length === 1 ? comics[0].label : plural(comics.length, 'issue');
  const first = q ? options[0] : (picked[0] ?? options[0]);
  const pick = (target: Series | { name: string }) => {
    onClose();
    moveComicsWithUndo(comics, target);
    onMoved?.();
  };

  return (
    <Modal open title={merge ? `Merge ${what} into one series` : `Move ${what}`} onClose={onClose} className="move-dialog">
      <p className="muted">
        Pick the series {comics.length === 1 ? 'it belongs' : 'they belong'} to{picked.length ? `: one of the ${picked.length} they’re in now, another, or a new one` : ''}. The {comics.length === 1 ? 'file stays' : 'files stay'} where{' '}
        {comics.length === 1 ? 'it is' : 'they are'} in Dropbox, and every device files {comics.length === 1 ? 'it' : 'them'} the new way.
      </p>
      <label className="field field-wide">
        <span>Find a series</span>
        <input
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type part of the name"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && first) {
              e.preventDefault();
              pick(first);
            }
          }}
        />
      </label>
      {!q && picked.length ? (
        <>
          <p className="kicker move-kicker">The series they’re in now</p>
          <ul className="move-options">
            {picked.map((s) => (
              <SeriesOption key={s.key} series={s} onPick={pick} />
            ))}
          </ul>
        </>
      ) : null}
      {!q && options.length ? <p className="kicker move-kicker">Closest names</p> : null}
      {options.length ? (
        <ul className="move-options">
          {options.map((s) => (
            <SeriesOption key={s.key} series={s} onPick={pick} />
          ))}
        </ul>
      ) : q ? (
        <p className="muted">No series by that name yet.</p>
      ) : picked.length ? null : (
        <p className="muted">Type to find the series.</p>
      )}
      {q && !exact ? (
        <button type="button" className="button move-new" onClick={() => pick({ name: q })}>
          <Icon name="plus" size={18} /> Start a new series called “{q}”
        </button>
      ) : null}
    </Modal>
  );
}

function SeriesOption({ series: s, onPick }: { series: Series; onPick: (s: Series) => void }) {
  return (
    <li>
      <button type="button" className="move-option" onClick={() => onPick(s)}>
        <Cover file={s.cover.file} title={s.name} number={issueLabel(s.cover)} fallback={s.cover.cvCover} prefer={s.cover.preferCvCover} />
        <span className="move-option-text">
          <strong>{s.name}</strong>
          <span className="muted">{[s.volumeLabel, s.publisher, plural(s.comics.length, 'issue')].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
    </li>
  );
}
