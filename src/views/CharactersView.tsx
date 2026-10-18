import { useMemo, useState } from 'react';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural } from '../lib/format';
import { sortableName, type CharacterEntry } from '../lib/library';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { PeopleTabs } from './CreatorsView';

type Kind = 'all' | 'characters' | 'teams';

function initialOf(c: CharacterEntry): string {
  const ch = sortableName(c.name).charAt(0).toUpperCase();
  return /[A-Z]/.test(ch) ? ch : '#';
}

export function characterCount(c: CharacterEntry): string {
  if (c.comicIds.length) return plural(c.comicIds.length, 'issue');
  return `in ${plural(c.series.length, 'series', 'series')}`;
}

export function CharactersView() {
  const characters = useStore((s) => s.library.characters);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>('all');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = characters.filter((c) => (!needle || c.name.toLowerCase().includes(needle)) && (kind === 'all' || (kind === 'teams') === c.team));
    const map = new Map<string, CharacterEntry[]>();
    for (const c of list) {
      const k = initialOf(c);
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    return [...map.entries()];
  }, [characters, q, kind]);
  const total = groups.reduce((n, [, l]) => n + l.length, 0);

  if (!characters.length) {
    return (
      <div className="page">
        <PageHeader title="Characters" />
        <PeopleTabs current="characters" />
        <EmptyState title="No characters yet">
          <p>
            Characters come from the Characters and Teams tags in your files’ ComicInfo.xml, and from ComicVine: a matched series brings its cast, and
            looking up a series’ issues on ComicVine (from its menu) adds who’s in each one.
          </p>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title={
          <>
            Characters <span className="count-pill">{total.toLocaleString()}</span>
          </>
        }
      />
      <PeopleTabs current="characters" />
      <div className="toolbar">
        <div className="segmented" role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'Everyone'],
              ['characters', 'Characters'],
              ['teams', 'Teams'],
            ] as Array<[Kind, string]>
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'is-on' : ''} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <input className="input input-filter" type="search" placeholder="Find a character" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a character" />
      </div>
      <nav className="letter-index" aria-label="Jump to letter">
        {groups.map(([letter]) => (
          <a
            key={letter}
            href="#/characters"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(`char-${letter}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            {letter}
          </a>
        ))}
      </nav>
      <div className="creator-index">
        {groups.map(([letter, list]) => (
          <section key={letter} className="creator-group" aria-labelledby={`char-${letter}`}>
            <h2 id={`char-${letter}`} className="letter">
              {letter}
            </h2>
            <ul>
              {list.map((c) => (
                <li key={c.key}>
                  <a className="creator-row" href={routeHref({ name: 'characterDetail', key: c.key })}>
                    <span className="creator-name">{c.name}</span>
                    <span className="creator-roles">{c.team ? 'Team' : ''}</span>
                    <span className="creator-count">{characterCount(c)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
