import { useMemo } from 'react';
import { LetterRail } from '../components/LetterRail';
import { EmptyState, PageHeader } from '../components/Shell';
import { ROLE_LABELS, type CreatorRole } from '../lib/comicInfo';
import { surnameSort, type CreatorEntry, type CreatorRoleOrContributor } from '../lib/library';
import { plural } from '../lib/format';
import { initialLetter } from '../lib/letters';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { useRemembered } from '../hooks/useRemembered';

type RoleFilter = 'all' | 'writer' | 'artist' | 'coverArtist' | 'colorist' | 'letterer' | 'editor';

const ROLE_FILTERS: Record<RoleFilter, { label: string; roles: CreatorRoleOrContributor[] }> = {
  all: { label: 'Everyone', roles: [] },
  writer: { label: 'Writers', roles: ['writer'] },
  artist: { label: 'Artists', roles: ['penciller', 'inker'] },
  coverArtist: { label: 'Cover artists', roles: ['coverArtist'] },
  colorist: { label: 'Colorists', roles: ['colorist'] },
  letterer: { label: 'Letterers', roles: ['letterer'] },
  editor: { label: 'Editors', roles: ['editor'] },
};

/** Switches between the creators and characters indexes. */
export function PeopleTabs({ current }: { current: 'creators' | 'characters' }) {
  return (
    <nav className="page-tabs" aria-label="People">
      <a href="#/creators" aria-current={current === 'creators' ? 'page' : undefined}>
        Creators
      </a>
      <a href="#/characters" aria-current={current === 'characters' ? 'page' : undefined}>
        Characters
      </a>
    </nav>
  );
}

export function roleLabel(role: CreatorRoleOrContributor): string {
  return role === 'contributor' ? 'Contributor' : ROLE_LABELS[role as CreatorRole];
}

/** Enough names that jumping by letter beats scrolling. */
export const RAIL_FROM = 24;

const initialOf = (c: CreatorEntry) => initialLetter(surnameSort(c.name));
const creatorLetter = (letter: string) => document.getElementById(`letter-${letter}`);

export function CreatorsView() {
  const creators = useStore((s) => s.library.creators);
  const [q, setQ] = useRemembered('creators.q', '');
  const [role, setRole] = useRemembered<RoleFilter>('creators.role', 'all');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const wanted = ROLE_FILTERS[role].roles;
    const list = creators.filter((c) => (!needle || c.name.toLowerCase().includes(needle)) && (!wanted.length || c.roles.some((r) => wanted.includes(r))));
    const map = new Map<string, CreatorEntry[]>();
    for (const c of list) {
      const k = initialOf(c);
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    return [...map.entries()];
  }, [creators, q, role]);
  const letters = useMemo(() => new Set(groups.map(([l]) => l)), [groups]);

  const total = groups.reduce((n, [, l]) => n + l.length, 0);

  if (!creators.length) {
    return (
      <div className="page">
        <PageHeader title="Creators" />
        <PeopleTabs current="creators" />
        <EmptyState title="No credits yet">
          <p>
            Credits come from the ComicInfo.xml that many CBZ files carry (written by tools like ComicTagger and Mylar). Longbox reads it as covers load, so
            names appear here as you browse. You can also match a series on ComicVine, or add names to an issue with Edit details.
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
            Creators <span className="count-pill">{total.toLocaleString()}</span>
          </>
        }
      />
      <PeopleTabs current="creators" />
      <div className="toolbar">
        <div className="segmented" role="radiogroup" aria-label="Role">
          {(Object.keys(ROLE_FILTERS) as RoleFilter[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={role === k} className={role === k ? 'is-on' : ''} onClick={() => setRole(k)}>
              {ROLE_FILTERS[k].label}
            </button>
          ))}
        </div>
        <input className="input input-filter" type="search" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a creator" />
      </div>
      {total >= RAIL_FROM ? <LetterRail present={letters} target={creatorLetter} label="Jump to creators by letter" /> : null}
      <div className="creator-index">
        {groups.map(([letter, list]) => (
          <section key={letter} className="creator-group" aria-labelledby={`letter-${letter}`}>
            <h2 id={`letter-${letter}`} className="letter">
              {letter}
            </h2>
            <ul>
              {list.map((c) => (
                <li key={c.key}>
                  <a className="creator-row" href={routeHref({ name: 'creatorDetail', key: c.key })}>
                    <span className="creator-name">{c.name}</span>
                    <span className="creator-roles">{c.roles.map(roleLabel).join(', ')}</span>
                    <span className="creator-count">
                      {c.comicIds.length ? plural(c.comicIds.length, 'issue') : plural(c.seriesKeys.length, 'series', 'series')}
                    </span>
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
