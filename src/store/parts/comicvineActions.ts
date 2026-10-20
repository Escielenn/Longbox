/**
 * ComicVine in the store: series matched to volumes (by hand, or from the
 * files' tags), their issue covers and details, and storylines.
 */
import { matchTaggedSeries, taggedUnmatched, type TagMatchResult } from '../../lib/autoMatch';
import { CV_DETAIL_VERSION, fetchArc, fetchIssueCovers, fetchVolume } from '../../lib/comicvine';
import { lookupBudget, lookUpIssue, LookupLimitError } from '../../lib/cvDetails';
import type { CvArc, CvVolume, SyncedMeta, SyncedState } from '../../lib/types';
import { storeEvents } from './events';
import type { Store, StoreActions } from './types';

export interface ComicVineContext {
  get(): Store;
  set(partial: { meta: SyncedMeta }): void;
  updateState(mutate: (s: SyncedState) => SyncedState, rebuild?: 'now' | 'later' | 'reading'): void;
  rebuildNow(): void;
  rebuildSoon(delay?: number): void;
  persistLocal(): void;
  scheduleMetaSave(delay?: number): void;
  /** A change that must reach Dropbox before this account is disconnected. */
  markPrecious(): void;
  /** Which session this is: work started in an earlier one (before a sign-out) is dropped. */
  session(): number;
}

type ComicVineActions = Pick<
  StoreActions,
  'setCvVolume' | 'loadCvCovers' | 'ensureCvDetails' | 'recordCvIssue' | 'addStoryline' | 'setStorylineHidden' | 'refreshCvVolume' | 'matchSeries' | 'matchTagged'
>;

export interface ComicVinePart {
  actions: ComicVineActions;
  /** Match series from their files' tags a little after new tags arrive (they come in a trickle as covers load). */
  scheduleTagMatch(delay?: number): void;
  /** Another account: forget what this one's tags couldn't place. */
  forget(): void;
}

export function comicvinePart(ctx: ComicVineContext): ComicVinePart {
  const { get, set } = ctx;
  /** Matching series from their files' tags: running now, and waiting to run (after a scan or new tags). */
  let tagMatching: Promise<TagMatchResult> | null = null;
  let tagMatchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Tagged ComicVine issue ids that couldn't be placed this session. */
  const tagMisses = new Set<number>();
  /** ComicVine cover lookups in flight, by volume id, so one series isn't fetched twice at once. */
  const coverFetches = new Map<number, Promise<number>>();
  /** Volume detail and storyline lookups in flight, the same way. */
  const detailFetches = new Map<number, Promise<void>>();
  const arcFetches = new Map<number, Promise<CvArc>>();

  /** Link a series to a ComicVine volume without rebuilding at once: many may come in a row. */
  function linkVolume(seriesKey: string, volume: CvVolume) {
    const prev = get().meta.cv[String(volume.id)];
    const next = volume.covers || !prev?.covers ? volume : { ...volume, covers: prev.covers, coversAt: prev.coversAt };
    set({ meta: { ...get().meta, cv: { ...get().meta.cv, [String(volume.id)]: next } } });
    ctx.scheduleMetaSave(4000);
    ctx.updateState(
      (s) => ({
        ...s,
        seriesOverrides: { ...s.seriesOverrides, [seriesKey]: { ...s.seriesOverrides[seriesKey], cvId: volume.id, noAutoMatch: undefined, updatedAt: Date.now() } },
      }),
      'later',
    );
  }

  function scheduleTagMatch(delay = 8000) {
    if (tagMatchTimer) clearTimeout(tagMatchTimer);
    tagMatchTimer = setTimeout(() => {
      tagMatchTimer = null;
      if (tagMatching || !get().state.settings.comicvineKey || get().phase !== 'ready') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!taggedUnmatched(get().library.series, tagMisses).length) return;
      void get()
        .matchTagged()
        .then((r) => {
          if (r.matched.length) storeEvents.dispatchEvent(new CustomEvent('automatched', { detail: r.matched.length }));
        })
        .catch(() => undefined);
    }, delay);
  }

  const actions: ComicVineActions = {
    setCvVolume(volume) {
      // A fresh match of the same volume keeps the issue covers already fetched.
      const prev = get().meta.cv[String(volume.id)];
      const next = volume.covers || !prev?.covers ? volume : { ...volume, covers: prev.covers, coversAt: prev.coversAt };
      set({ meta: { ...get().meta, cv: { ...get().meta.cv, [String(volume.id)]: next } } });
      ctx.rebuildNow();
      ctx.persistLocal();
      ctx.scheduleMetaSave(1000);
    },

    loadCvCovers(volumeId, fresh) {
      const running = coverFetches.get(volumeId);
      if (running) return running;
      const gen = ctx.session();
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key || !get().meta.cv[String(volumeId)]) return 0;
        const covers = await fetchIssueCovers(key, volumeId, fresh);
        const vol = get().meta.cv[String(volumeId)];
        if (!vol || gen !== ctx.session()) return 0;
        get().setCvVolume({ ...vol, covers, coversAt: Date.now() });
        return Object.keys(covers).length;
      })().finally(() => coverFetches.delete(volumeId));
      coverFetches.set(volumeId, job);
      return job;
    },

    ensureCvDetails(volumeId) {
      const vol = get().meta.cv[String(volumeId)];
      if (!vol || (vol.detailV ?? 0) >= CV_DETAIL_VERSION) return Promise.resolve();
      const running = detailFetches.get(volumeId);
      if (running) return running;
      const gen = ctx.session();
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) return;
        const volume = await fetchVolume(key, volumeId);
        if (gen === ctx.session()) get().setCvVolume(volume);
      })().finally(() => detailFetches.delete(volumeId));
      detailFetches.set(volumeId, job);
      return job;
    },

    recordCvIssue(detail) {
      const meta = get().meta;
      set({ meta: { ...meta, cvIssues: { ...(meta.cvIssues ?? {}), [String(detail.id)]: detail } } });
      ctx.rebuildSoon(400);
      ctx.persistLocal();
      ctx.scheduleMetaSave(10000);
    },

    addStoryline(arcId, fresh) {
      const running = arcFetches.get(arcId);
      if (running) return running;
      const gen = ctx.session();
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) throw new Error('Add a ComicVine key in Settings first.');
        const arc = await fetchArc(key, arcId, fresh);
        if (gen !== ctx.session()) return arc;
        ctx.markPrecious();
        const meta = get().meta;
        set({ meta: { ...meta, arcs: { ...(meta.arcs ?? {}), [String(arc.id)]: { ...arc, hidden: false } } } });
        ctx.rebuildNow();
        ctx.persistLocal();
        ctx.scheduleMetaSave(1000);
        return arc;
      })().finally(() => arcFetches.delete(arcId));
      arcFetches.set(arcId, job);
      return job;
    },

    setStorylineHidden(arcId, hidden) {
      const meta = get().meta;
      const arc = meta.arcs?.[String(arcId)];
      if (!arc) return;
      ctx.markPrecious();
      set({ meta: { ...meta, arcs: { ...meta.arcs, [String(arcId)]: { ...arc, hidden, updatedAt: Date.now() } } } });
      ctx.rebuildNow();
      ctx.persistLocal();
      ctx.scheduleMetaSave(1000);
    },

    async refreshCvVolume(volumeId) {
      const key = get().state.settings.comicvineKey;
      if (!key) throw new Error('Add a ComicVine key in Settings first.');
      const gen = ctx.session();
      const volume = await fetchVolume(key, volumeId, true);
      if (gen !== ctx.session()) return { issues: 0, covers: 0 };
      get().setCvVolume(volume);
      const covers = await get().loadCvCovers(volumeId, true);
      return { issues: get().meta.cv[String(volumeId)]?.issues.length ?? 0, covers };
    },

    matchSeries(seriesKey, volume) {
      linkVolume(seriesKey, volume);
    },

    matchTagged(opts) {
      if (tagMatching) return tagMatching;
      const key = get().state.settings.comicvineKey;
      if (!key) return Promise.resolve({ matched: [], failed: 0, limitedUntil: null });
      const gen = ctx.session();
      tagMatching = matchTaggedSeries(
        {
          library: () => get().library,
          skip: tagMisses,
          issueDetail: (id) => get().meta.cvIssues?.[String(id)],
          lookUpIssue: (id) => {
            // The rest of the hour's issue lookups stay for the issue cards you open.
            const budget = lookupBudget();
            if (budget.used >= 150 && budget.freesAt) return Promise.reject(new LookupLimitError(budget.freesAt));
            return lookUpIssue(id);
          },
          volume: (id) => get().meta.cv[String(id)],
          fetchVolume: (id) => fetchVolume(key, id),
          match: (seriesKey, volume) => {
            // Matched (or unmatched) by hand while this ran: that choice stands.
            const own = get().state.seriesOverrides[seriesKey];
            if (gen !== ctx.session() || own?.cvId || own?.noAutoMatch) return false;
            linkVolume(seriesKey, volume);
            return true;
          },
        },
        { stop: () => gen !== ctx.session() || opts?.stop?.() === true, onStep: opts?.onStep },
      ).finally(() => {
        tagMatching = null;
        if (gen === ctx.session()) ctx.rebuildNow();
      });
      return tagMatching;
    },
  };

  return {
    actions,
    scheduleTagMatch,
    forget() {
      tagMisses.clear();
      if (tagMatchTimer) clearTimeout(tagMatchTimer);
      tagMatchTimer = null;
    },
  };
}
