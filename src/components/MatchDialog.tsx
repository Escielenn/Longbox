import { useEffect, useState } from 'react';
import { fetchVolume, rankCandidates, searchVolumes, type CvCandidate } from '../lib/comicvine';
import type { Series } from '../lib/library';
import { useStore } from '../store/store';
import { Modal } from './Modal';
import { toast } from './Toast';

/** Covers of the run's issues, fetched in the background once a series is matched. */
export function fetchCoversAfterMatch(volumeId: number) {
  useStore
    .getState()
    .loadCvCovers(volumeId)
    .catch((err) => toast(`Matched, but the covers didn’t load: ${(err as Error).message}`, 'error'));
}

/**
 * Link a series to its ComicVine entry. Longbox then knows every issue in
 * the run (exact gaps, including #0 and point issues), who worked on it, and
 * what the covers of the issues you don't have look like.
 */
export function MatchDialog({ series, onClose }: { series: Series; onClose: () => void }) {
  const key = useStore((s) => s.state.settings.comicvineKey);
  const setCvVolume = useStore((s) => s.setCvVolume);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const [query, setQuery] = useState(series.name);
  const [results, setResults] = useState<CvCandidate[] | null>(null);
  const [busy, setBusy] = useState<number | 'search' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const year = series.volumeLabel && /^\d{4}$/.test(series.volumeLabel) ? parseInt(series.volumeLabel, 10) : (series.years?.[0] ?? null);

  const search = async (text: string) => {
    if (!key) return;
    setBusy('search');
    setError(null);
    try {
      setResults(rankCandidates(await searchVolumes(key, text), series.name, year));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (key) void search(series.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = async (c: CvCandidate) => {
    if (!key) return;
    setBusy(c.id);
    setError(null);
    try {
      const vol = await fetchVolume(key, c.id);
      setCvVolume(vol);
      setSeriesOverride(series.key, { cvId: vol.id, noAutoMatch: undefined });
      toast(`Matched to ${vol.name}${vol.startYear ? ` (${vol.startYear})` : ''}: ${vol.issues.length} issues`);
      onClose();
      fetchCoversAfterMatch(vol.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open
      wide
      title="Match on ComicVine"
      onClose={onClose}
      footer={
        <>
          {series.cvId ? (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                // Taken off by hand: the files' tags won't match it again.
                setSeriesOverride(series.key, { cvId: undefined, noAutoMatch: true });
                toast('ComicVine match removed');
                onClose();
              }}
            >
              Remove match
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="button" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {!key ? (
        <div className="notice">
          <p>
            Matching uses ComicVine, which needs a free API key. Get one at{' '}
            <a className="text-link" href="https://comicvine.gamespot.com/api/" target="_blank" rel="noopener noreferrer">
              comicvine.gamespot.com/api
            </a>{' '}
            and add it under Settings.
          </p>
          <a className="button" href="#/settings">
            Open settings
          </a>
        </div>
      ) : (
        <>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void search(query);
            }}
          >
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Series to look up" autoComplete="off" />
            <button type="submit" className="button" disabled={busy === 'search'}>
              {busy === 'search' ? 'Searching' : 'Search'}
            </button>
          </form>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          {results && !results.length ? <p className="muted">No series by that name on ComicVine.</p> : null}
          <ul className="match-list">
            {(results ?? []).map((c) => (
              <li key={c.id}>
                <button type="button" className="match" onClick={() => void pick(c)} disabled={busy != null}>
                  {c.image ? <img src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="match-noimg" />}
                  <span className="match-body">
                    <strong>{c.name}</strong>
                    <span className="muted">
                      {[c.startYear, c.publisher, `${c.count} issues`].filter(Boolean).join(', ')}
                    </span>
                    {c.deck ? <span className="match-deck">{c.deck}</span> : null}
                  </span>
                  <span className="match-cta">{busy === c.id ? 'Matching' : series.cvId === c.id ? 'Matched' : 'Use this'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
