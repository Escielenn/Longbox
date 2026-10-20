/** Which series and issue a file is: from its name, its folder, its tags and your corrections. */
import type { ComicInfo } from '../comicInfo';
import { normalizeIssueNumber, parseComicFilename, parseSeriesFolder, seriesKey, type ComicFormat } from '../parseFilename';
import type { ComicMeta, ComicOverride, FileEntry } from '../types';

export function namesMatch(a: string, b: string): boolean {
  const ka = seriesKey(a);
  const kb = seriesKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length < kb.length ? [ka, kb] : [kb, ka];
  return short.length >= 4 && short.length / long.length > 0.6 && (` ${long} `).includes(` ${short} `);
}

export function collectedFromInfo(info: ComicInfo | null | undefined): ComicFormat | null {
  const f = info?.format?.toLowerCase();
  if (!f) return null;
  if (/(tpb|trade|hard ?cover|graphic novel|omnibus|collection|compendium)/.test(f)) return 'collected';
  if (/annual/.test(f)) return 'annual';
  return null;
}

export interface Identity {
  file: FileEntry;
  name: string;
  nameKey: string;
  volumeYear: number | null;
  volumeNum: number | null;
  format: ComicFormat;
  folder: string | null;
  number: string | null;
  numberValue: number | null;
  year: number | null;
  month: number | null;
  title: string | null;
  count: number | null;
  info: ComicInfo | null;
  override: ComicOverride | null;
}

export const identities = new WeakMap<FileEntry, { meta: ComicMeta | undefined; override: ComicOverride | undefined; id: Identity }>();

/**
 * identify(), remembered per file between rebuilds: a page read or a rating
 * changes nothing here, so the name parsing isn't redone for every file. A
 * copy each time, since grouping settles volumes in place.
 */
export function identifyOnce(file: FileEntry, meta: ComicMeta | undefined, override: ComicOverride | undefined): Identity {
  const hit = identities.get(file);
  if (hit && hit.meta === meta && hit.override === override) return { ...hit.id };
  const id = identify(file, meta, override);
  identities.set(file, { meta, override, id: { ...id } });
  return id;
}

export function identify(file: FileEntry, meta: ComicMeta | undefined, override: ComicOverride | undefined): Identity {
  const parsed = parseComicFilename(file.name);
  const segments = file.path.split('/').filter(Boolean);
  const folderName = segments.length >= 2 ? segments[segments.length - 2] : '';
  const rootDepth = file.root.split('/').filter(Boolean).length;
  const folderIsRoot = segments.length - 1 <= rootDepth;
  const folder = folderName && !folderIsRoot ? parseSeriesFolder(folderName) : null;
  const info = meta?.info ?? null;

  let name = parsed.series;
  let volumeYear = parsed.volumeYear;
  let volumeNum = parsed.volume;
  let usedFolder: string | null = null;
  /** Filed by hand under an exact series: its key decides the group. */
  let filed: { nameKey: string; volumeYear: number | null; volumeNum: number | null; collected: boolean } | null = null;

  if (override?.seriesKey) {
    const [nameKey, vol = '', fmt = ''] = override.seriesKey.split('|');
    name = override.series || nameKey;
    filed = {
      nameKey,
      volumeYear: /^\d{4}$/.test(vol) ? parseInt(vol, 10) : null,
      volumeNum: /^v\d+$/.test(vol) ? parseInt(vol.slice(1), 10) : null,
      collected: fmt === 'tpb',
    };
    volumeYear = filed.volumeYear;
    volumeNum = filed.volumeNum;
  } else if (override?.series) {
    name = override.series;
    volumeYear = override.volumeYear ?? null;
    volumeNum = null;
  } else if (info?.series) {
    name = info.series;
    if (info.volume && info.volume >= 1900) volumeYear = info.volume;
    else if (info.volume) {
      volumeNum = info.volume;
      volumeYear = parsed.volumeYear;
    }
    if (folder && namesMatch(folder.name, name)) {
      usedFolder = folderName;
      volumeYear = volumeYear ?? folder.volumeYear;
    }
  } else if (folder && folder.name && (!name || namesMatch(folder.name, name))) {
    name = folder.name;
    usedFolder = folderName;
    volumeYear = volumeYear ?? folder.volumeYear;
    volumeNum = volumeNum ?? folder.volume;
  }
  if (!name) name = parsed.title ?? file.name.replace(/\.[^.]+$/, '');

  const fromInfo = info?.number ? normalizeIssueNumber(info.number) : null;
  const fromOverride = override?.number ? normalizeIssueNumber(override.number) : null;
  const num = fromOverride ?? fromInfo;
  let format: ComicFormat = collectedFromInfo(info) ?? (parsed.format !== 'issue' ? parsed.format : /\bannual$/i.test(name) ? 'annual' : 'issue');
  if (filed) format = filed.collected ? 'collected' : format === 'collected' ? 'issue' : format;

  return {
    file,
    name: name.trim(),
    nameKey: filed?.nameKey ?? seriesKey(name),
    volumeYear,
    volumeNum,
    format,
    folder: usedFolder,
    number: num ? num.number : parsed.number,
    numberValue: num ? num.value : parsed.numberValue,
    year: info?.year ?? parsed.year,
    month: info?.month ?? (info?.year == null || info.year === parsed.year ? parsed.month : null),
    title: override?.title ?? info?.title ?? parsed.title,
    count: info?.count ?? parsed.count,
    info,
    override: override ?? null,
  };
}

export function volumeKey(id: Identity): string {
  if (id.volumeYear) return String(id.volumeYear);
  if (id.volumeNum) return `v${id.volumeNum}`;
  return '';
}

/**
 * Comics with the same name and no volume marker can still be two different
 * series (Batman 1940 and Batman 2016 in one flat folder). When issue numbers
 * repeat, cluster by the start year each issue implies.
 */
export function splitByEra(ids: Identity[]): Identity[][] {
  const seen = new Set<string>();
  let dup = false;
  for (const id of ids) {
    if (id.numberValue == null) continue;
    const k = String(id.numberValue);
    if (seen.has(k)) { dup = true; break; }
    seen.add(k);
  }
  const dated = ids.filter((i) => i.year != null && i.numberValue != null);
  if (!dup || dated.length < ids.length * 0.8) return [ids];
  const est = (i: Identity) => (i.year ?? 0) - Math.floor(Math.max(0, i.numberValue ?? 0) / 12);
  const sorted = [...dated].sort((a, b) => est(a) - est(b));
  const clusters: Identity[][] = [];
  let current: Identity[] = [];
  let last = -Infinity;
  for (const i of sorted) {
    const e = est(i);
    if (current.length && e - last > 6) {
      clusters.push(current);
      current = [];
    }
    current.push(i);
    last = e;
  }
  if (current.length) clusters.push(current);
  if (clusters.length < 2) return [ids];
  const undated = ids.filter((i) => !dated.includes(i));
  clusters.sort((a, b) => b.length - a.length);
  clusters[0].push(...undated);
  for (const c of clusters) {
    const year = Math.min(...c.map((i) => i.year ?? Infinity));
    for (const i of c) if (Number.isFinite(year)) i.volumeYear = year;
  }
  return clusters;
}
