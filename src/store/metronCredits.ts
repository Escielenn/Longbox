/** Filling in credits from Metron for series in the library (see lib/metronCredits). */
import { META_VERSION } from '../lib/covers';
import { comicIssueKey, type Series } from '../lib/library';
import { fillCredits, type CreditsProgress, type CreditsTarget } from '../lib/metronCredits';
import { useStore } from './store';

/** A matched series' issues that have no credits from Metron yet. */
function target(s: Series, comics: Record<string, { metron?: unknown } | undefined>): CreditsTarget | null {
  if (!s.cv) return null;
  const issues = s.comics
    .filter((c) => c.number != null && !comics[c.file.hash]?.metron)
    .map((c) => ({ key: comicIssueKey(c), hash: c.file.hash }));
  return issues.length ? { seriesKey: s.key, seriesName: s.name, cvId: s.cv.id, issues } : null;
}

/** How many issues in these series (every matched series when none are named) still need credits. */
export function creditsToFill(seriesKeys?: string[]): { series: number; issues: number } {
  const { library, meta } = useStore.getState();
  const list = seriesKeys ? seriesKeys.map((k) => library.seriesByKey.get(k)).filter((s): s is Series => !!s) : library.series;
  const targets = list.map((s) => target(s, meta.comics)).filter((t): t is CreditsTarget => !!t);
  return { series: targets.length, issues: targets.reduce((n, t) => n + t.issues.length, 0) };
}

/** Look up credits on Metron for these series (every matched series when none are named). */
export function fillMetronCredits(seriesKeys?: string[]): Promise<CreditsProgress> {
  const st = useStore.getState();
  const account = st.local.metron;
  if (!account?.user || !account.password) return Promise.reject(new Error('Add your Metron username and password in Settings first.'));
  const list = seriesKeys ? seriesKeys.map((k) => st.library.seriesByKey.get(k)).filter((s): s is Series => !!s) : st.library.series;
  const targets = list.map((s) => target(s, st.meta.comics)).filter((t): t is CreditsTarget => !!t);
  return fillCredits(account, targets, (hash, metron) => {
    const now = useStore.getState();
    const prev = now.meta.comics[hash];
    now.recordMeta(hash, { ...(prev ?? { v: META_VERSION, scannedAt: 0 }), metron });
  });
}
