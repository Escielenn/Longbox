/**
 * File comics under another series: one issue from its card or menu, or every
 * issue of a series (from the series menu, or by dropping one series card on
 * another). The files stay put in Dropbox; the choice syncs as a correction.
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

export function MoveToSeriesDialog({ comicIds, onClose }: { comicIds: string[]; onClose: () => void }) {
  const library = useStore((s) => s.library);
  const comics = useMemo(() => comicIds.map((id) => library.byId.get(id)).filter((c): c is Comic => !!c), [comicIds, library]);
  const [query, setQuery] = useState('');
  const q = query.trim();
  const from = useMemo(() => new Set(comics.map((c) => c.seriesKey)), [comics]);
  const fromName = comics[0]?.seriesName ?? '';

  const options = useMemo(() => {
    const others = library.series.filter((s) => !from.has(s.key));
    if (q) {
      return others
        .filter((s) => matchesSeriesQuery(s.name, q))
        .sort((a, b) => nameSimilarity(q, b.name) - nameSimilarity(q, a.name) || naturalCompare(a.name, b.name))
        .slice(0, 60);
    }
    // Nothing typed yet: the series whose names are closest to this one.
    return others
      .map((s) => [s, nameSimilarity(fromName, s.name)] as const)
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1] || naturalCompare(a[0].name, b[0].name))
      .slice(0, 12)
      .map(([s]) => s);
  }, [library.series, from, q, fromName]);

  if (!comics.length) return null;
  const exact = q && library.series.some((s) => nameKey(s.name) === nameKey(q));
  const what = comics.length === 1 ? comics[0].label : plural(comics.length, 'issue');
  const pick = (target: Series | { name: string }) => {
    onClose();
    moveComicsWithUndo(comics, target);
  };

  return (
    <Modal open title={`Move ${what}`} onClose={onClose} className="move-dialog">
      <p className="muted">
        Pick the series {comics.length === 1 ? 'it belongs' : 'they belong'} to. The {comics.length === 1 ? 'file stays' : 'files stay'} where{' '}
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
            if (e.key === 'Enter' && options[0]) {
              e.preventDefault();
              pick(options[0]);
            }
          }}
        />
      </label>
      {!q && options.length ? <p className="kicker move-kicker">Closest names</p> : null}
      {options.length ? (
        <ul className="move-options">
          {options.map((s) => (
            <li key={s.key}>
              <button type="button" className="move-option" onClick={() => pick(s)}>
                <Cover file={s.cover.file} title={s.name} number={issueLabel(s.cover)} fallback={s.cover.cvCover} prefer={s.cover.preferCvCover} />
                <span className="move-option-text">
                  <strong>{s.name}</strong>
                  <span className="muted">{[s.volumeLabel, s.publisher, plural(s.comics.length, 'issue')].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : q ? (
        <p className="muted">No series by that name yet.</p>
      ) : (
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
