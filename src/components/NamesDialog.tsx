/**
 * Clean up names: series whose names could be tidier, with Longbox's
 * suggestion from the file names (editable), and a ComicVine search for the
 * official name when you have a key. Renames sync and can be undone.
 */
import { useMemo, useState } from 'react';
import { fetchVolume, rankCandidates, searchVolumes, type CvCandidate } from '../lib/comicvine';
import { plural, seriesTitle } from '../lib/format';
import type { Series } from '../lib/library';
import { suggestNames } from '../lib/tidy';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { fetchCoversAfterMatch } from './MatchDialog';
import { Modal } from './Modal';
import { toast } from './Toast';

type Lookup = { loading: true } | { loading: false; results: CvCandidate[] } | { loading: false; error: string };

export function NamesDialog({ onClose }: { onClose: () => void }) {
  const library = useStore((s) => s.library);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const setCvVolume = useStore((s) => s.setCvVolume);
  const suggestions = useMemo(() => suggestNames(library), [library]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [lookups, setLookups] = useState<Record<string, Lookup>>({});

  const rename = (pairs: Array<{ series: Series; name: string }>) => {
    const before = pairs.map(({ series }) => ({ key: series.key, name: series.override?.name }));
    for (const { series, name } of pairs) setSeriesOverride(series.key, { name });
    toast(pairs.length === 1 ? `Renamed to ${pairs[0].name}` : `Renamed ${plural(pairs.length, 'series', 'series')}`, 'info', {
      label: 'Undo',
      run: () => {
        for (const b of before) setSeriesOverride(b.key, { name: b.name });
      },
    });
  };

  const lookUp = async (s: Series, text: string) => {
    if (!cvKey) return;
    setLookups((l) => ({ ...l, [s.key]: { loading: true } }));
    try {
      const year = s.years?.[0] ?? null;
      const results = rankCandidates(await searchVolumes(cvKey, text), text, year).slice(0, 4);
      setLookups((l) => ({ ...l, [s.key]: { loading: false, results } }));
    } catch (err) {
      setLookups((l) => ({ ...l, [s.key]: { loading: false, error: (err as Error).message } }));
    }
  };

  const applyMatch = async (s: Series, c: CvCandidate) => {
    try {
      const vol = await fetchVolume(cvKey!, c.id);
      setCvVolume(vol);
      const before = s.override?.name;
      setSeriesOverride(s.key, { cvId: vol.id, name: vol.name });
      toast(`Renamed to ${vol.name} and matched on ComicVine`, 'info', { label: 'Undo', run: () => setSeriesOverride(s.key, { name: before, cvId: s.cvId ?? undefined }) });
      fetchCoversAfterMatch(vol.id);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const pending = suggestions.filter((x) => (edits[x.series.key] ?? x.suggestion).trim() && (edits[x.series.key] ?? x.suggestion).trim() !== x.series.name);

  return (
    <Modal
      open
      wide
      title="Clean up names"
      onClose={onClose}
      className="tidy-dialog"
      footer={
        <>
          <span className="muted">{suggestions.length ? `${plural(suggestions.length, 'series', 'series')} could be tidier.` : 'Every series name looks tidy.'}</span>
          <div className="button-row">
            <button type="button" className="button" onClick={onClose}>
              Done
            </button>
            {pending.length > 1 ? (
              <button
                type="button"
                className="button button-primary"
                onClick={() => rename(pending.map((x) => ({ series: x.series, name: (edits[x.series.key] ?? x.suggestion).trim() })))}
              >
                Use all {pending.length}
              </button>
            ) : null}
          </div>
        </>
      }
    >
      <p className="muted">
        Names are read from the file names, folders and ComicInfo.xml every time, cover dates and tags taken out. These are the ones that could still be
        better. Change a suggestion before using it if you like{cvKey ? ', or search ComicVine for the official name' : ''}.
      </p>
      {!cvKey ? <p className="muted">Add a ComicVine key in Settings to search for official names too.</p> : null}
      {suggestions.length ? (
        <ul className="name-rows">
          {suggestions.map(({ series: s, suggestion, reason }) => {
            const value = edits[s.key] ?? suggestion;
            const lookup = lookups[s.key];
            return (
              <li key={s.key} className="name-row">
                <div className="name-current">
                  <span className="kicker">{reason}</span>
                  <strong>{seriesTitle(s)}</strong>
                  <span className="muted">{plural(s.comics.length, 'issue')}</span>
                </div>
                <form
                  className="name-fix"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (value.trim() && value.trim() !== s.name) rename([{ series: s, name: value.trim() }]);
                  }}
                >
                  <input className="input" value={value} aria-label={`New name for ${s.name}`} onChange={(e) => setEdits({ ...edits, [s.key]: e.target.value })} />
                  <button type="submit" className="button" disabled={!value.trim() || value.trim() === s.name}>
                    Use
                  </button>
                  {cvKey ? (
                    <button type="button" className="button button-quiet" onClick={() => void lookUp(s, value.trim() || s.name)}>
                      <Icon name="search" size={16} /> ComicVine
                    </button>
                  ) : null}
                </form>
                {lookup ? (
                  lookup.loading ? (
                    <p className="muted">Searching ComicVine</p>
                  ) : 'error' in lookup ? (
                    <p className="form-error">{lookup.error}</p>
                  ) : lookup.results.length ? (
                    <ul className="cv-picks">
                      {lookup.results.map((c) => (
                        <li key={c.id}>
                          <button type="button" className="cv-pick" onClick={() => void applyMatch(s, c)}>
                            <strong>{c.name}</strong>
                            <span className="muted">{[c.startYear, c.publisher, plural(c.count, 'issue')].filter(Boolean).join(' · ')}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">Nothing on ComicVine by that name.</p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>Every series name looks tidy.</p>
      )}
    </Modal>
  );
}
