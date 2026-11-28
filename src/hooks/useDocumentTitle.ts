import { useEffect } from 'react';
import { issueLabel } from '../lib/format';
import type { Library } from '../lib/library';
import { useLocation, type Loc } from '../router';
import { useStore } from '../store/store';

/** What the page is called: "Saga", "Storylines", "Reading Saga No. 3". Null for Home. */
export function pageTitle(loc: Loc, library: Library): string | null {
  if (loc.read) {
    const comic = library.byId.get(loc.read);
    return comic ? `Reading ${comic.seriesName} ${issueLabel(comic)}` : 'Reader';
  }
  const r = loc.route;
  switch (r.name) {
    case 'home':
      return null;
    case 'series':
      return 'Series';
    case 'seriesDetail':
      return library.seriesByKey.get(r.key)?.name ?? 'Series';
    case 'storylines':
      return 'Storylines';
    case 'storylineDetail':
      return library.storylinesByKey.get(r.key)?.name ?? 'Storyline';
    case 'lists':
      return 'Reading lists';
    case 'listDetail':
      return library.listsById.get(r.id)?.name ?? 'Reading list';
    case 'creators':
      return 'Creators';
    case 'creatorDetail':
      return library.creatorsByKey.get(r.key)?.name ?? 'Creator';
    case 'characters':
      return 'Characters';
    case 'characterDetail':
      return library.charactersByKey.get(r.key)?.name ?? 'Character';
    case 'gaps':
      return 'Gaps';
    case 'bookmarks':
      return 'Bookmarks';
    case 'archived':
      return 'Archived';
    case 'notes':
      return 'Notes';
    case 'stats':
      return 'Reading stats';
    case 'new':
      return 'New issues';
    case 'search':
      return r.q ? `Search: ${r.q}` : 'Search';
    case 'settings':
      return 'Settings';
    case 'match':
      return 'Match series on ComicVine';
    case 'join':
      return 'Join Longbox';
  }
}

/**
 * The browser tab (and a screen reader's page name) says where you are:
 * "Saga · Longbox". Set once, for the whole app, from the address.
 */
export function useDocumentTitle(): void {
  const loc = useLocation();
  const library = useStore((s) => s.library);
  const title = pageTitle(loc, library);
  useEffect(() => {
    document.title = title ? `${title} · Longbox` : 'Longbox';
  }, [title]);
}
