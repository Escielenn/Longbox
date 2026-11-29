/**
 * Tidying what text recognition reads from a balloon: its lines joined into
 * one quotation, a word split across lines put back together, and the
 * leftovers of the balloon's outline dropped.
 */

/** A line with nothing worth keeping: no letters or digits (bits of the outline, a tail). */
function junk(line: string): boolean {
  return !/[\p{L}\p{N}]/u.test(line);
}

/** The words read from a balloon, as one quotation. Empty when nothing was read. */
export function cleanOcrText(raw: string): string {
  const lines = raw
    .replace(/\r/g, '')
    .split('\n')
    // A line that's only outline goes first, so its bars aren't taken for words.
    .filter((l) => !junk(l))
    .map((l) =>
      l
        // Outline left at the end of a line: a bar there is the balloon's edge.
        .replace(/[\s|¦\\/()[\]{}_~`<>]+$/, '')
        // Comics are lettered in capitals: a bar standing alone before a word, or among words, is "I".
        .replace(/(^|\s)[|¦](?=\s+[\p{L}]|[.,!?'’])/gu, '$1I')
        // Outline left at the start of a line.
        .replace(/^[\s|¦\\/()[\]{}_~`<>]+/, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  let out = '';
  for (const line of lines) {
    if (!out) out = line;
    // "BEGIN-" then "NING": one word split across lines. A dash ("--", "—") is left alone.
    else if (/[\p{L}]-$/u.test(out) && !/--$/.test(out) && /^[\p{L}]/u.test(line)) out = out.slice(0, -1) + line;
    else out += ' ' + line;
  }
  return out
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
