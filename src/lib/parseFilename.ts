/**
 * Turns comic file and folder names into structured data.
 *
 * Handles the naming styles collections actually use: scene releases
 * ("Saga 054 (2018) (Digital) (Zone-Empire).cbr"), ComiXology exports
 * ("Hawkeye (2012-2015) #11.cbz"), Mylar folders ("Uncanny X-Men (1963)"),
 * volume markers ("X-Men v2 001"), trades ("The Walking Dead v01 - Days Gone Bye"),
 * annuals, "(of 04)" limited series, and reading-order prefixes ("001 - Amazing Fantasy 15").
 */

export type ComicFormat = 'issue' | 'annual' | 'collected';

export interface ParsedComicName {
  /** Series name as it should be displayed. Empty when the name has no series text. */
  series: string;
  /** Normalized issue number: "1", "1.5", "0", "-1", "½", "1A". Null for one-shots. */
  number: string | null;
  /** Numeric value used for ordering and gap math. */
  numberValue: number | null;
  /** Volume number from "v2", "Vol. 2", "Volume 2". */
  volume: number | null;
  /** Year the series started: "(2016-)", "(1963-2011)", or a year that sits before the issue number. */
  volumeYear: number | null;
  /** Cover or publication year of this issue. */
  year: number | null;
  /** Cover month (1 to 12), from a date such as "1981-05" or "(May 1981)". */
  month: number | null;
  /** Story title after " - ". */
  title: string | null;
  /** Total issues from "(of 04)". */
  count: number | null;
  format: ComicFormat;
  /** Other bracketed tags such as Digital, c2c, scanner names. */
  tags: string[];
}

export const COMIC_EXTENSIONS = ['cbr', 'cbz', 'cb7', 'cbt'] as const;
const EXT_RE = /\.(cbr|cbz|cb7|cbt|rar|zip|7z|tar|pdf)$/i;
const DASHES = new Set(['-', '–', '—', '~']);
const COLLECTED_TOKENS = new Set(['tpb', 'hc', 'gn', 'ogn', 'omnibus', 'trade']);
const COLLECTED_GROUPS = /^(tpb|hc|gn|ogn|omnibus|trade paper ?back|hardcover|graphic novel|collected edition)$/i;
const NUMBER_FILLER = new Set(['no', 'no.', 'nr', 'nr.', 'issue', 'iss', 'iss.', '#']);
const ORDINAL_SUFFIX = /^(st|nd|rd|th)$/i;
const FILE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'jxl', 'bmp', 'tif', 'tiff', 'cbz', 'cbr', 'cb7', 'cbt', 'cba', 'zip', 'rar', 'pdf', 'epub', 'xml', 'txt']);

/** The files in your folders Longbox lists as comics: CBZ, CBR, CB7, CBT and PDF. */
export function isComicFile(name: string): boolean {
  return /\.(cbr|cbz|cb7|cbt|pdf)$/i.test(name);
}

/** An image or archive ending left inside a name ("Saga 054.jpg.cbz"), from a page or an earlier archive. */
const LEFTOVER_RE = /\.(jpe?g|png|gif|webp|avif|bmp|tiff?|cbr|cbz|cb7|cbt|rar|zip|7z|tar|pdf)$/i;

/** A comic's file name without its ending, or any image or archive ending left in front of it. */
export function stripExtension(name: string): string {
  let out = name.replace(EXT_RE, '');
  if (out === name) return out;
  while (LEFTOVER_RE.test(out)) out = out.replace(LEFTOVER_RE, '');
  return out;
}

export function normalizeIssueNumber(raw: string | null | undefined): { number: string; value: number } | null {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/^#\s*/, '');
  if (!s) return null;
  if (s === '½' || s === '1/2') return { number: '½', value: 0.5 };
  const half = s.match(/^(-?)(\d+)\s*(?:½|\.5\b)$/);
  if (half && s.includes('½')) {
    const v = parseInt(half[2], 10) + 0.5;
    return { number: `${half[1]}${v}`, value: half[1] ? -v : v };
  }
  s = s.replace(/\s+/g, '');
  // A point issue with letters is an issue of its own: "1.LR" (Legacy), "001.BEY" (Beyond), "5.NOW".
  // It sorts just after the whole number and never counts as a copy of it.
  // (Not a file extension left in a name, as in "Saga 054.jpg.cbz".)
  const lettered = s.match(/^(\d+)\.([a-z]{1,5})$/i);
  if (lettered && !FILE_EXTENSIONS.has(lettered[2].toLowerCase())) {
    const whole = parseInt(lettered[1], 10);
    return { number: `${whole}.${lettered[2].toUpperCase()}`, value: whole + 0.001 };
  }
  const m = s.match(/^(-?)(\d+)(?:\.(\d+))?([a-z]{1,3})?$/i);
  if (!m) return null;
  const [, sign, intPart, frac, suffix] = m;
  if (suffix && ORDINAL_SUFFIX.test(suffix)) return null;
  const intVal = parseInt(intPart, 10);
  const fracClean = frac ? frac.replace(/0+$/, '') : '';
  const numeric = `${intVal}${fracClean ? `.${fracClean}` : ''}`;
  const value = parseFloat(`${sign}${numeric}`);
  const display = `${sign && value !== 0 ? '-' : ''}${numeric}${suffix ? suffix.toUpperCase() : ''}`;
  return { number: display, value };
}

interface Token {
  text: string;
  kind: 'word' | 'num' | 'hashnum' | 'dash' | 'vol' | 'volword' | 'group' | 'filler';
  group?: number;
  value?: number;
}

function classify(text: string): Token {
  if (/^\u0001\d+\u0001$/.test(text)) return { text, kind: 'group', group: parseInt(text.slice(1), 10) };
  if (DASHES.has(text)) return { text, kind: 'dash' };
  const lower = text.toLowerCase();
  if (NUMBER_FILLER.has(lower)) return { text, kind: 'filler' };
  const hash = text.match(/^#(.+)$/);
  if (hash && normalizeIssueNumber(hash[1])) return { text: hash[1], kind: 'hashnum' };
  const vol = text.match(/^v(?:ol(?:ume)?)?\.?(\d{1,3})$/i);
  if (vol) return { text, kind: 'vol', value: parseInt(vol[1], 10) };
  if (/^vol(?:ume)?\.?$/i.test(text)) return { text, kind: 'volword' };
  if (text === '½' || text === '1/2' || normalizeIssueNumber(text)) return { text, kind: 'num' };
  return { text, kind: 'word' };
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function monthFromName(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return null;
  if (w === 'sept') return 9;
  const i = MONTH_NAMES.findIndex((m) => m.startsWith(w));
  return i >= 0 ? i + 1 : null;
}

/**
 * A cover date some collections put in front of every file so they sort by
 * publication: "1981-05 Uncanny X-Men 141", "1981.05 - …", "(1981-05) …",
 * "1981-05-14 …", "198105 …". It is never part of the series name.
 */
const DATE_PREFIX =
  /^[([]?(?<y>(?:19|20)\d{2})(?:(?<sep>[-._/ ])(?<m>0[1-9]|1[0-2])(?:[-._/](?:0[1-9]|[12]\d|3[01]))?|(?<m2>0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])?)[)\]]?(?=$|[\s\-–—_.,:)\]])[\s\-–—_.,:)\]]*/;

/**
 * Split a leading cover date off a name, but only when a title follows it:
 * "1985 01 (of 06)" is issue 1 of the series 1985, and "1963 01 - Mystery
 * Incorporated" is issue 1 of 1963, since a date written with a space needs
 * an issue number after it.
 */
export function splitDatePrefix(base: string): { year: number; month: number; rest: string } | null {
  const m = base.match(DATE_PREFIX);
  if (!m?.groups) return null;
  const rest = base.slice(m[0].length);
  const text = rest.replace(/\([^()]*\)|\[[^[\]]*\]/g, '');
  if (!/\p{L}/u.test(text)) return null;
  if (m.groups.sep === ' ' && !/(^|[\s#])\d/.test(text)) return null;
  return { year: parseInt(m.groups.y, 10), month: parseInt(m.groups.m ?? m.groups.m2, 10), rest };
}

function cleanSeries(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,.]+|[\s\-–—:,]+$/g, '')
    .trim();
}

export function parseComicFilename(filename: string): ParsedComicName {
  const name = filename.split('/').pop() ?? filename;
  let base = stripExtension(name).trim();
  // "Saga.054.jpg.cbz" is a name with dots for spaces, though only one is left once ".jpg" goes.
  const leftover = base.length < name.replace(EXT_RE, '').trim().length;
  const dated = splitDatePrefix(base);
  if (dated) base = dated.rest;
  base = base.replace(/_/g, ' ');
  if (!/\s/.test(base) && (base.match(/\./g) ?? []).length >= (leftover ? 1 : 2)) base = base.replace(/\./g, ' ');

  const groups: string[] = [];
  base = base.replace(/\(([^()]*)\)|\[([^[\]]*)\]|\{([^{}]*)\}/g, (_m, a, b, c) => {
    groups.push(String(a ?? b ?? c ?? '').trim());
    return ` \u0001${groups.length - 1}\u0001 `;
  });
  // Split "#12" off a preceding word ("Batman#12") and pull a trailing "#" onto the number.
  base = base.replace(/([^\s#])#(\d)/g, '$1 #$2').replace(/#\s+(\d)/g, '#$1');

  const tokens = base.split(/\s+/).filter(Boolean).map(classify);

  const result: ParsedComicName = {
    series: '',
    number: null,
    numberValue: null,
    volume: null,
    volumeYear: null,
    year: dated?.year ?? null,
    month: dated?.month ?? null,
    title: null,
    count: null,
    format: 'issue',
    tags: [],
  };

  // Resolve "Vol. 2" (two tokens) into a single volume token.
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].kind === 'volword' && tokens[i + 1].kind === 'num') {
      const v = normalizeIssueNumber(tokens[i + 1].text);
      if (v && Number.isInteger(v.value) && v.value >= 0 && v.value < 1000) {
        tokens.splice(i, 2, { text: `${tokens[i].text} ${tokens[i + 1].text}`, kind: 'vol', value: v.value });
      }
    }
  }

  let start = 0;
  // Reading-order prefix: "001 - Amazing Fantasy 15"
  if (tokens.length > 2 && tokens[0].kind === 'num' && tokens[1].kind === 'dash' && tokens.slice(2).some((t) => t.kind === 'word')) {
    start = 2;
  }

  const volIdx = tokens.findIndex((t, i) => i >= start && t.kind === 'vol');
  const searchFrom = volIdx >= 0 ? volIdx + 1 : start;

  let issueIdx = -1;
  for (let i = tokens.length - 1; i >= searchFrom; i--) {
    if (tokens[i].kind === 'hashnum') { issueIdx = i; break; }
  }
  if (issueIdx < 0) {
    for (let i = tokens.length - 1; i >= searchFrom; i--) {
      if (tokens[i].kind !== 'num') continue;
      // "Batman 001 - 300 Ways": a number that opens a title belongs to the title.
      const startsTitle = i > 0 && tokens[i - 1].kind === 'dash' && tokens[i + 1]?.kind === 'word';
      if (startsTitle) continue;
      issueIdx = i;
      break;
    }
  }
  // A leading number followed by words is part of the name ("100 Bullets", "52").
  if (issueIdx === start && tokens.length > start + 1 && tokens[start + 1].kind === 'word') {
    issueIdx = -1;
  }
  // "Batman 050 2018": a bare year right after the issue number is the year, not the issue.
  let bareYear: number | null = null;
  if (
    issueIdx > start &&
    tokens[issueIdx].kind === 'num' &&
    tokens[issueIdx - 1].kind === 'num' &&
    /^\d{4}$/.test(tokens[issueIdx].text) &&
    plausibleYear(parseInt(tokens[issueIdx].text, 10)) &&
    !groups.some((g) => /^\d{4}$/.test(g))
  ) {
    bareYear = parseInt(tokens[issueIdx].text, 10);
    tokens.splice(issueIdx, 1);
    issueIdx -= 1;
  }

  if (volIdx >= 0) {
    if (issueIdx > volIdx) {
      result.volume = tokens[volIdx].value ?? null;
    } else {
      // "The Walking Dead v01 - Days Gone Bye": a numbered trade, not an issue.
      result.format = 'collected';
      const v = tokens[volIdx].value ?? null;
      result.number = v == null ? null : String(v);
      result.numberValue = v;
      issueIdx = volIdx;
    }
  }

  if (issueIdx >= 0 && result.number == null) {
    const n = normalizeIssueNumber(tokens[issueIdx].text);
    if (n) {
      result.number = n.number;
      result.numberValue = n.value;
    }
  }

  const before = issueIdx >= 0 ? tokens.slice(start, issueIdx) : tokens.slice(start);
  const after = issueIdx >= 0 ? tokens.slice(issueIdx + 1) : [];

  const seriesWords = before.filter((t) => t.kind !== 'group' && t.kind !== 'vol');
  // Drop trailing filler like "Issue" / "No." that sat right before the number.
  while (seriesWords.length && seriesWords[seriesWords.length - 1].kind === 'filler') seriesWords.pop();
  result.series = cleanSeries(seriesWords.map((t) => t.text).join(' '));

  const titleWords = after.filter((t) => t.kind !== 'group');
  while (titleWords.length && titleWords[0].kind === 'dash') titleWords.shift();
  const title = cleanSeries(titleWords.map((t) => t.text).join(' '));
  result.title = title || null;

  // Bracketed groups: years, run ranges, "(of N)", formats, tags.
  const groupPositions = new Map<number, 'before' | 'after'>();
  tokens.forEach((t, i) => {
    if (t.kind === 'group' && t.group != null) groupPositions.set(t.group, issueIdx >= 0 && i < issueIdx ? 'before' : 'after');
  });
  groups.forEach((g, idx) => {
    const pos = groupPositions.get(idx) ?? 'after';
    const year = g.match(/^(?:c\.?\s*|([A-Za-z]{3,9})\.?,?\s+)?(\d{4})$/);
    const range = g.match(/^(\d{4})\s*[-–]\s*(\d{4}|present|now|\s*)$/i);
    const of = g.match(/^of\s*(\d+)$/i);
    const yearMonth = g.match(/^((?:19|20)\d{2})[-./ ](0[1-9]|1[0-2])(?:[-./ ](0[1-9]|[12]\d|3[01]))?$/);
    if (yearMonth) {
      // "(1981-05)": a cover date.
      if (result.year == null || result.year === +yearMonth[1]) {
        result.year = parseInt(yearMonth[1], 10);
        result.month ??= parseInt(yearMonth[2], 10);
      }
    } else if (year && plausibleYear(+year[2])) {
      const y = parseInt(year[2], 10);
      if (year[1] && result.month == null) result.month = monthFromName(year[1]);
      if (pos === 'before' && issueIdx >= 0 && result.volumeYear == null) result.volumeYear = y;
      else if (result.year == null) result.year = y;
      else if (result.volumeYear == null) result.volumeYear = Math.min(y, result.year);
    } else if (range && plausibleYear(+range[1])) {
      result.volumeYear = parseInt(range[1], 10);
    } else if (of) {
      result.count = parseInt(of[1], 10);
    } else if (COLLECTED_GROUPS.test(g)) {
      result.format = 'collected';
    } else if (/^annual$/i.test(g)) {
      result.format = 'annual';
    } else if (g) {
      result.tags.push(g);
    }
  });

  if (bareYear != null && result.year == null) result.year = bareYear;

  if (tokens.some((t) => t.kind === 'word' && COLLECTED_TOKENS.has(t.text.toLowerCase()))) {
    result.format = 'collected';
    result.series = cleanSeries(result.series.replace(/\b(TPB|HC|GN|OGN)\b/gi, ''));
  }
  if (result.format === 'issue' && /\bannual$/i.test(result.series)) result.format = 'annual';

  return result;
}

function plausibleYear(y: number): boolean {
  return y >= 1900 && y <= 2100;
}

export interface ParsedFolder {
  name: string;
  volumeYear: number | null;
  volume: number | null;
}

/** "Uncanny X-Men (1963)", "Saga (2012) [Image]", "X-Men v2", "Hawkeye (2012-2015)". */
export function parseSeriesFolder(folder: string): ParsedFolder {
  let name = folder;
  let volumeYear: number | null = null;
  let volume: number | null = null;
  name = name.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (_m, a, b) => {
    const g = String(a ?? b ?? '').trim();
    const y = g.match(/^(\d{4})(?:\s*[-–]\s*(\d{4}|present|now|\s*))?$/i);
    if (y && plausibleYear(+y[1]) && volumeYear == null) volumeYear = parseInt(y[1], 10);
    return ' ';
  });
  name = name.replace(/\b(?:v|vol\.?|volume)\s*(\d{1,3})\b/i, (_m, v) => {
    volume = parseInt(v, 10);
    return ' ';
  });
  return { name: cleanSeries(name.replace(/_/g, ' ')), volumeYear, volume };
}

const seriesKeys = new Map<string, string>();

/** Key used to decide whether two names refer to the same series (remembered: every rebuild asks for thousands). */
export function seriesKey(name: string): string {
  let key = seriesKeys.get(name);
  if (key === undefined) {
    key = name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/^the\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (seriesKeys.size > 100_000) seriesKeys.clear();
    seriesKeys.set(name, key);
  }
  return key;
}
