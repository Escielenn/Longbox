/**
 * Suggested storylines: what to read next across series, from the storylines
 * Longbox already knows about (ComicVine arcs you added, arcs ComicVine names
 * in your issues' details, and StoryArc tags in your files).
 *
 * - Pick up: a storyline you've started and not finished, the one you read
 *   in most recently first.
 * - Ready to read: every issue on hand and none read yet.
 * - Fill in: ComicVine names this arc in several of your issues, but the
 *   whole storyline hasn't been added, so its reading order and the issues
 *   you don't have aren't known yet. Adding it fetches them.
 * - Read together: issues of yours that your files' tags put in one story.
 */
import type { ComicEntry, Storyline } from './library';

export type SuggestionKind = 'continue' | 'ready' | 'add' | 'tagged';

export interface StorylineSuggestion {
  storyline: Storyline;
  kind: SuggestionKind;
  reason: string;
  /** The next issue of yours to read in it, in reading order. */
  next: ComicEntry | null;
}

/** Storylines this small are a two-parter, not worth suggesting from tags or issue details alone. */
const MIN_FOUND = 2;

function yours(st: Storyline): ComicEntry[] {
  return st.entries.filter((e): e is ComicEntry => e.kind === 'comic');
}

function lastRead(st: Storyline): number {
  let at = 0;
  for (const e of yours(st)) at = Math.max(at, e.comic.reading?.readAt ?? 0, e.comic.reading?.openedAt ?? 0, e.comic.reading?.updatedAt ?? 0);
  return at;
}

const n = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

export function suggestStorylines(storylines: Storyline[], max = 8): StorylineSuggestion[] {
  const out: StorylineSuggestion[] = [];
  const used = new Set<string>();
  const add = (s: StorylineSuggestion) => {
    if (used.has(s.storyline.key)) return;
    used.add(s.storyline.key);
    out.push(s);
  };
  const nextOf = (st: Storyline) => yours(st).find((e) => e.comic.status !== 'read') ?? null;

  // Started, not finished: most recently read first.
  storylines
    .filter((st) => st.read > 0 && (st.read < st.owned || (st.total != null && st.owned < st.total)))
    .sort((a, b) => lastRead(b) - lastRead(a))
    .forEach((st) => {
      const next = nextOf(st);
      const of = st.total ?? st.owned;
      add({
        storyline: st,
        kind: 'continue',
        next,
        reason: next ? `You’ve read ${st.read.toLocaleString()} of ${n(of, 'issue')}` : `You’ve read all ${n(st.owned, 'issue')} you have; ${n(of - st.owned, 'issue')} to find`,
      });
    });

  // Every issue on hand, none read: the biggest first.
  storylines
    .filter((st) => st.complete && st.total != null && st.total > 0 && st.owned >= st.total && st.read === 0)
    .sort((a, b) => b.owned - a.owned)
    .forEach((st) => add({ storyline: st, kind: 'ready', next: nextOf(st), reason: `You have all ${n(st.owned, 'issue')}` }));

  // Named in your issues on ComicVine, not added whole: the most issues first.
  storylines
    .filter((st) => st.cvId != null && !st.complete && st.owned >= MIN_FOUND)
    .sort((a, b) => b.owned - a.owned || b.seriesKeys.length - a.seriesKeys.length)
    .forEach((st) =>
      add({
        storyline: st,
        kind: 'add',
        next: nextOf(st),
        reason: `${n(st.owned, 'issue')} of yours${st.seriesKeys.length > 1 ? ` across ${st.seriesKeys.length} series` : ''} are part of it`,
      }),
    );

  // From your files' tags, unread.
  storylines
    .filter((st) => st.sources.includes('tags') && st.owned >= MIN_FOUND && st.read === 0)
    .sort((a, b) => b.owned - a.owned)
    .forEach((st) => add({ storyline: st, kind: 'tagged', next: nextOf(st), reason: `Your files tag ${n(st.owned, 'issue')} as part of it` }));

  return out.slice(0, max);
}
