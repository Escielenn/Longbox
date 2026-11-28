/** Handing a file to the browser to save (a CSV, a CBL, a backup). */

/** Save a file through the browser's download, under this name. */
export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * A text cell a spreadsheet would read as a formula (=, +, -, @, or a tab or
 * return first), unless it's just a number: file and series names can be
 * anything, and a formula can send the sheet's contents somewhere.
 */
function looksLikeFormula(v: string): boolean {
  return /^[=+\-@\t\r]/.test(v) && !/^[-+]?\d+(\.\d+)?$/.test(v);
}

/** Rows as CSV text: cells with commas, quotes or line breaks quoted, and text that would run as a formula kept as text. */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          let v = cell == null ? '' : String(cell);
          if (typeof cell === 'string' && looksLikeFormula(v)) v = `'${v}`;
          return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
        })
        .join(','),
    )
    .join('\n');
}

/** A name safe to save a file under on any system. */
export function safeFileName(name: string, fallback: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback;
}

/** Today (or another day) as YYYY-MM-DD, in local time, for file names. */
export function dayStamp(at: number = Date.now()): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
