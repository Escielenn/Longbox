/**
 * Find a storyline (a crossover or story arc) on ComicVine and add it: Longbox
 * fetches every issue in it, from every series, and lines them up with yours.
 */
import { useEffect, useState } from 'react';
import { plural } from '../lib/format';
import { searchArcs, type CvArcCandidate } from '../lib/comicvine';
import { navigate } from '../router';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { toast } from './Toast';

export function AddStorylineDialog({ onClose, initial = '' }: { onClose: () => void; initial?: string }) {
  const key = useStore((s) => s.state.settings.comicvineKey);
  const arcs = useStore((s) => s.meta.arcs);
  const addStoryline = useStore((s) => s.addStoryline);
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<CvArcCandidate[] | null>(null);
  const [busy, setBusy] = useState<number | 'search' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async (text: string) => {
    if (!key || !text.trim()) return;
    setBusy('search');
    setError(null);
    try {
      setResults(await searchArcs(key, text.trim()));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (key && initial) void search(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = async (c: CvArcCandidate) => {
    setBusy(c.id);
    setError(null);
    try {
      const arc = await addStoryline(c.id);
      toast(`Added ${arc.name}: ${plural(arc.issues.length, 'issue')}`);
      onClose();
      navigate({ name: 'storylineDetail', key: `cv-${arc.id}` });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open wide title="Add a storyline" onClose={onClose} className="add-storyline">
      {!key ? (
        <div className="notice">
          <p>
            Storylines come from ComicVine, which needs a free API key. Get one at{' '}
            <a className="text-link" href="https://comicvine.gamespot.com/api/" target="_blank" rel="noopener noreferrer">
              comicvine.gamespot.com/api
            </a>{' '}
            and add it under Settings.
          </p>
          <a className="button" href="#/settings" onClick={onClose}>
            Open settings
          </a>
        </div>
      ) : (
        <>
          <p className="muted">
            A storyline gathers a crossover or story arc from every series it runs through, in reading order, and shows the issues you don’t have.
          </p>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void search(query);
            }}
          >
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Secret Wars, Crisis on Infinite Earths, Inferno…"
              aria-label="Storyline to look up"
              autoComplete="off"
              autoFocus
            />
            <button type="submit" className="button" disabled={busy === 'search' || !query.trim()}>
              {busy === 'search' ? 'Searching' : 'Search'}
            </button>
          </form>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          {results && !results.length ? <p className="muted">No storylines by that name on ComicVine.</p> : null}
          <ul className="match-list">
            {(results ?? []).map((c) => {
              const have = arcs?.[String(c.id)] && !arcs[String(c.id)].hidden;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    className="match"
                    disabled={busy != null}
                    onClick={() => {
                      if (have) {
                        onClose();
                        navigate({ name: 'storylineDetail', key: `cv-${c.id}` });
                      } else void add(c);
                    }}
                  >
                    {c.image ? <img src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="match-noimg" />}
                    <span className="match-body">
                      <strong>{c.name}</strong>
                      <span className="muted">{[c.publisher, c.count ? plural(c.count, 'issue') : null, c.firstIssue ? `starts in ${c.firstIssue}` : null].filter(Boolean).join(', ')}</span>
                      {c.deck ? <span className="match-deck">{c.deck}</span> : null}
                    </span>
                    <span className="match-cta">
                      {busy === c.id ? (
                        'Adding'
                      ) : have ? (
                        'Open'
                      ) : (
                        <>
                          <Icon name="plus" size={16} /> Add
                        </>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}
