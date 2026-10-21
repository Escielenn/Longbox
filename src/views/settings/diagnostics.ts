/** Settings, About, Copy diagnostics: how Longbox is doing on this device, with names and keys taken out. */
import { toast } from '../../components/Toast';
import { countCovers } from '../../lib/covers';
import { lookupBudget } from '../../lib/cvDetails';
import { offlineUsage } from '../../lib/offline';
import { diagnosticsReport, namesToScrub } from '../../lib/diagnosticsReport';
import { archiveCacheUsage } from '../../lib/storage';
import { APP_VERSION } from '../../lib/version';
import { useStore } from '../../store/store';
import { hasAccountSession } from '../../lib/account/config';
import { dropbox } from '../../lib/dropbox/api';

/** Put the diagnostics report on the clipboard. */
export async function copyDiagnostics(): Promise<void> {
  const st = useStore.getState();
  const lib = st.library;
  const usage = await archiveCacheUsage().catch(() => ({ count: 0, bytes: 0 }));
  const covers = await countCovers(st.files).catch(() => null);
  const offline = await offlineUsage().catch(() => null);
  const text = await diagnosticsReport({
    version: APP_VERSION,
    phase: st.phase,
    library: {
      files: st.files.length,
      comics: lib.comics.length,
      series: lib.series.length,
      matchedSeries: lib.series.filter((s) => s.cvId).length,
      storylines: lib.storylines.length,
      characters: lib.characters.length,
      bookmarks: Object.values(st.collection.bookmarks).filter((b) => !b.deleted).length,
      readingLists: lib.lists.length,
    },
    folders: st.state.settings.roots.length,
    sync: st.sync,
    scan: { running: st.scan.running, error: st.scan.error, lastScan: st.scan.lastScan },
    comicvine: { hasKey: !!st.state.settings.comicvineKey, issueDetails: Object.keys(st.meta.cvIssues ?? {}).length, lookupsThisHour: lookupBudget().used },
    cache: { archives: usage.count, archiveBytes: usage.bytes, archiveBudgetMB: st.local.archiveCacheMB, coversHave: covers?.have ?? null, coversTotal: covers?.total ?? null },
    syncedSizes: st.sync.sizes,
    offline: offline ? { count: offline.count, bytes: offline.bytes, groups: offline.groups.length, budgetMB: st.local.offlineMB } : undefined,
    knownNames: namesToScrub(st.files, st.state.settings.roots),
    account: { signedIn: hasAccountSession(), role: st.member?.role ?? null, dropbox: !dropbox.signedIn ? 'none' : dropbox.viaAccount ? 'account' : 'device' },
  });
  try {
    await navigator.clipboard.writeText(text);
    toast('Diagnostics copied');
  } catch {
    toast('Couldn’t reach the clipboard here', 'error');
  }
}
