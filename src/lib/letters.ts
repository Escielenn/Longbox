/**
 * The letters a long list can be jumped through (see LetterRail): # for
 * anything that doesn't start with a letter, then A to Z.
 */
export const LETTERS: readonly string[] = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

/** The letter a name files under: A to Z (Élan under E), or # for numbers, symbols and other scripts. */
export function initialLetter(name: string): string {
  const ch = name.trim().normalize('NFD').charAt(0).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

/** Where a letter jumps to: itself when something is under it, else the next letter that has something, else the last before it. */
export function nearestLetter(letter: string, present: ReadonlySet<string>): string | null {
  const at = LETTERS.indexOf(letter);
  if (at < 0) return null;
  for (let i = at; i < LETTERS.length; i++) if (present.has(LETTERS[i])) return LETTERS[i];
  for (let i = at - 1; i >= 0; i--) if (present.has(LETTERS[i])) return LETTERS[i];
  return null;
}

/** The letter under a point on the rail, from how far down it is (0 at the top, 1 at the bottom). */
export function letterAt(fraction: number): string {
  const i = Math.floor(fraction * LETTERS.length);
  return LETTERS[Math.min(LETTERS.length - 1, Math.max(0, i))];
}

/** The first of each letter in a list already in order: the entries a jump lands on. */
export function firstOfEachLetter<T>(items: readonly T[], letterOf: (item: T) => string): Map<string, T> {
  const firsts = new Map<string, T>();
  for (const item of items) {
    const l = letterOf(item);
    if (!firsts.has(l)) firsts.set(l, item);
  }
  return firsts;
}
