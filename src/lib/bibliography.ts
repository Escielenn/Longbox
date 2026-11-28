/**
 * The issues and series notes cite, as files for reference managers: BibTeX
 * and biblatex for LaTeX, CSL-JSON and RIS for Zotero, EndNote, Mendeley and
 * Pandoc. Comics have no type of their own in any of these, so an issue goes
 * in as a book in a series (the series and the issue number), which is how
 * Zotero users usually enter single issues. A field Longbox doesn't know is
 * left out, never guessed.
 */
import { invertName, type CiteFields } from './cite';

/** One issue or series that notes are about. */
export interface CitedWork {
  /** Stable within one export: the note place it came from. */
  place: string;
  cite: CiteFields;
}

/** A person's name in parts, as CSL wants it: "Brian K. Vaughan" is family "Vaughan", given "Brian K.". One-word names stay whole. */
export function nameParts(name: string): { family: string; given?: string; suffix?: string } | { literal: string } {
  const inverted = invertName(name);
  const parts = inverted.split(', ');
  if (parts.length < 2) return { literal: name.trim() };
  const [family, given, suffix] = parts;
  return suffix ? { family, given, suffix } : { family, given };
}

/** What the title field holds: the issue's own title, or else "Saga #1" (a series on its own: its name). */
function workTitle(f: CiteFields): string {
  if (f.title?.trim()) return f.title.trim();
  return f.number ? `${f.series} #${f.number}` : f.series;
}

function ascii(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Citation keys like "vaughan2012saga1", made unique with a, b, c… */
export function citationKeys(works: CitedWork[]): string[] {
  const used = new Map<string, number>();
  return works.map((w) => {
    const f = w.cite;
    const first = f.writers[0] ? nameParts(f.writers[0]) : null;
    const who = first ? ascii('family' in first ? first.family : first.literal) : '';
    const base = `${who}${f.year ?? ''}${ascii(f.series).slice(0, 20)}${f.number ? ascii(f.number) : ''}` || 'comic';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base}${String.fromCharCode(96 + n)}` : base;
  });
}

// --- BibTeX and biblatex -----------------------------------------------------

/** Text safe inside a BibTeX field's braces. */
export function texEscape(s: string): string {
  return s
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function texNames(list: string[] | undefined): string {
  // A one-word name (a studio, say) goes in braces so BibTeX doesn't split it.
  return (list ?? [])
    .map((n) => n.trim())
    .filter(Boolean)
    .map((n) => (n.includes(' ') ? texEscape(invertName(n)) : `{${texEscape(n)}}`))
    .join(' and ');
}

const BIB_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function joinWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')}${names.length > 2 ? ',' : ''} and ${names[names.length - 1]}`;
}

/**
 * One entry per work. biblatex names writers and artists in their own roles
 * (author, illustrator, and editora/b/c typed as inker, colorist and
 * letterer); plain BibTeX has only authors, so the artists go in the note.
 */
export function toBibtex(works: CitedWork[], flavor: 'bibtex' | 'biblatex'): string {
  const keys = citationKeys(works);
  return works
    .map((w, i) => {
      const f = w.cite;
      const fields: [string, string][] = [];
      const add = (k: string, v: string | null | undefined, raw = false) => {
        if (v) fields.push([k, raw ? v : `{${v}}`]);
      };
      add('author', texNames(f.writers));
      if (flavor === 'biblatex') {
        add('illustrator', texNames(f.artists));
        const extra: [string, string[] | undefined][] = [
          ['inker', f.inkers],
          ['colorist', f.colorists],
          ['letterer', f.letterers],
        ];
        let slot = 0;
        for (const [role, list] of extra) {
          if (!list?.length) continue;
          const name = `editor${'abc'[slot++]}`;
          add(name, texNames(list));
          add(`${name}type`, role);
        }
      }
      add('title', texEscape(workTitle(f)));
      add('series', texEscape(f.series));
      if (f.number) add('number', texEscape(f.number));
      add('publisher', f.publisher ? texEscape(f.publisher) : null);
      if (flavor === 'biblatex') {
        const date = f.endYear && f.year && f.endYear !== f.year ? `${f.year}/${f.endYear}` : f.year ? `${f.year}${f.month ? `-${String(f.month).padStart(2, '0')}` : ''}` : null;
        add('date', date);
      } else {
        add('year', f.year ? (f.endYear && f.endYear !== f.year ? `${f.year}--${f.endYear}` : String(f.year)) : null);
        if (f.month) add('month', BIB_MONTHS[f.month - 1], true);
        if (f.artists.length) add('note', `Illustrated by ${texEscape(joinWords(f.artists.map((a) => a.trim())))}`);
      }
      const width = Math.max(...fields.map(([k]) => k.length));
      return `@book{${keys[i]},\n${fields.map(([k, v]) => `  ${k.padEnd(width)} = ${v}`).join(',\n')}\n}`;
    })
    .join('\n\n')
    .concat(works.length ? '\n' : '');
}

// --- CSL-JSON ----------------------------------------------------------------

/** CSL-JSON, as Zotero and Pandoc read it: a list of "book" items in a collection. */
export function toCslJson(works: CitedWork[]): string {
  const keys = citationKeys(works);
  const people = (list: string[] | undefined) => {
    const out = (list ?? []).filter((n) => n.trim()).map(nameParts);
    return out.length ? out : undefined;
  };
  const items = works.map((w, i) => {
    const f = w.cite;
    const issued = f.year ? { 'date-parts': f.endYear && f.endYear !== f.year ? [[f.year], [f.endYear]] : [f.month ? [f.year, f.month] : [f.year]] } : undefined;
    const item: Record<string, unknown> = {
      id: keys[i],
      type: 'book',
      title: workTitle(f),
      'collection-title': f.series,
      'collection-number': f.number ?? undefined,
      author: people(f.writers),
      illustrator: people(f.artists),
      publisher: f.publisher ?? undefined,
      issued,
      genre: 'Comic',
    };
    const others = [
      f.inkers?.length ? `Inks: ${f.inkers.join(', ')}` : '',
      f.colorists?.length ? `Colours: ${f.colorists.join(', ')}` : '',
      f.letterers?.length ? `Letters: ${f.letterers.join(', ')}` : '',
    ].filter(Boolean);
    if (others.length) item.note = others.join('; ');
    return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined));
  });
  return `${JSON.stringify(items, null, 2)}\n`;
}

// --- RIS ---------------------------------------------------------------------

/** RIS, which EndNote, Mendeley and Zotero all import. Lines end CRLF, as the format expects. */
export function toRis(works: CitedWork[]): string {
  const keys = citationKeys(works);
  const out: string[] = [];
  const line = (tag: string, value: string | null | undefined) => {
    const v = value?.replace(/\s+/g, ' ').trim();
    if (v) out.push(`${tag}  - ${v}`);
  };
  works.forEach((w, i) => {
    const f = w.cite;
    line('TY', 'BOOK');
    line('ID', keys[i]);
    for (const n of f.writers) line('AU', invertName(n));
    // A3 is a book's "tertiary author"; Zotero reads it as a contributor.
    for (const n of f.artists) line('A3', invertName(n));
    line('TI', workTitle(f));
    line('T3', f.series);
    line('PB', f.publisher);
    if (f.year) {
      line('PY', String(f.year));
      line('DA', `${f.year}/${f.month ? String(f.month).padStart(2, '0') : ''}//`);
    }
    const notes = [
      f.number ? `${f.collected ? 'Volume' : 'Issue'} ${f.number} of ${f.series}` : '',
      f.artists.length ? `Illustrated by ${joinWords(f.artists)}` : '',
      f.inkers?.length ? `Inks: ${f.inkers.join(', ')}` : '',
      f.colorists?.length ? `Colours: ${f.colorists.join(', ')}` : '',
      f.letterers?.length ? `Letters: ${f.letterers.join(', ')}` : '',
    ].filter(Boolean);
    if (notes.length) line('N1', notes.join('. '));
    line('M3', 'Comic');
    out.push('ER  - ', '');
  });
  return out.join('\r\n');
}
