/**
 * ComicVine descriptions arrive as HTML: links, images, headings, and long
 * tables of collected editions. Longbox keeps plain paragraphs only, so
 * nothing from ComicVine is ever put into the page as markup, and stops at
 * the appendix sections (collected editions, other media, notes).
 */

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  bull: '•',
  middot: '·',
  times: '×',
  deg: '°',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  shy: '',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  agrave: 'à',
  egrave: 'è',
  ograve: 'ò',
  acirc: 'â',
  ecirc: 'ê',
  ocirc: 'ô',
  auml: 'ä',
  euml: 'ë',
  iuml: 'ï',
  ouml: 'ö',
  uuml: 'ü',
  ntilde: 'ñ',
  ccedil: 'ç',
  szlig: 'ß',
  oslash: 'ø',
  aring: 'å',
};

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return cp > 0 ? String.fromCodePoint(cp) : '';
      } catch {
        return '';
      }
    }
    return ENTITIES[e.toLowerCase()] ?? ENTITIES[e] ?? m;
  });
}

/** Headings where the story part of a description ends. */
const APPENDIX =
  /^(collected editions?|collections?|collected in|trade paperbacks?|tpbs?|hardcovers?|omnibus(es)?|reprints?|reprinted in|other media|in other media|adaptations?|see also|notes?|trivia|references|sources|external links|issues?|issue list|covers?|variant covers?|story arcs?|arcs|appearances|related|related series|chapters? titles?)\b/i;

/** Headings that only label the text under them. */
const LABEL = /^(overview|synopsis|plot|summary|story|description|history|publication history|premise)$/i;

const MARK = '\u0001';

/**
 * Plain paragraphs from ComicVine HTML, at most about `max` characters,
 * separated by blank lines. Empty when there's nothing worth showing.
 */
export function cvText(html: string | null | undefined, max = 1500): string {
  if (!html) return '';
  let s = String(html);
  s = s
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|table|figure|iframe|noscript|svg|object)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(img|iframe|embed|source|input)\b[^>]*>/gi, ' ');
  s = s
    .replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi, (_m, inner: string) => `\n\n${MARK}${inner.replace(/<[^>]*>/g, ' ')}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n\n• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|ul|ol|li|blockquote|section|article|dl|dt|dd|pre|hr|tr|header|footer)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  s = decodeHtmlEntities(s);

  const out: string[] = [];
  let length = 0;
  for (const block of s.split(/\n\s*\n/)) {
    let text = block.replace(/\s+/g, ' ').trim();
    if (!text || text === '•') continue;
    if (text.startsWith(MARK)) {
      const heading = text.slice(1).replace(/[:.]+$/, '').trim();
      if (!heading) continue;
      if (APPENDIX.test(heading)) {
        if (out.length) break;
        continue;
      }
      if (LABEL.test(heading)) continue;
      text = heading;
    }
    if (/^no recent wiki edits/i.test(text)) continue;
    const room = max - length;
    if (text.length > room) {
      if (room < 160 && out.length) break;
      const cut = text.slice(0, room);
      const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
      text = sentence > room * 0.5 ? cut.slice(0, sentence + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
      out.push(text);
      break;
    }
    out.push(text);
    length += text.length;
    if (out.length >= 12) break;
  }
  return out.join('\n\n');
}

/** The paragraphs of text from cvText. */
export function paragraphs(text: string | null | undefined): string[] {
  return text ? text.split(/\n\n+/).filter(Boolean) : [];
}

/** A file's own summary (ComicInfo.xml): usually plain text, sometimes HTML. */
const summaries = new Map<string, string>();

export function summaryText(text: string | null | undefined, max = 1500): string {
  if (!text?.trim()) return '';
  // Remembered: the library is rebuilt after every change, and these don't change with it.
  const key = max === 1500 ? text : `${max}\u0000${text}`;
  const hit = summaries.get(key);
  if (hit !== undefined) return hit;
  const out = cvText(/<\/?[a-z][^>]*>/i.test(text) ? text : text.replace(/\r\n?/g, '\n').replace(/\n/g, '\n\n'), max);
  if (summaries.size > 50_000) summaries.clear();
  summaries.set(key, out);
  return out;
}
