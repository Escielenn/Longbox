/** Publishers: the names a folder path or a tag gives, and the one spelling each is shown under. */
import { seriesKey } from '../parseFilename';

export const PUBLISHERS = [
  'Marvel', 'DC', 'Image', 'Dark Horse', 'IDW', 'BOOM! Studios', 'Dynamite', 'Valiant', 'Vertigo',
  'Oni Press', 'Archie', 'Titan', 'AfterShock', 'Mad Cave', 'Fantagraphics', 'Drawn & Quarterly',
  'Top Shelf', 'Avatar Press', 'Zenescope', 'Black Mask', 'Vault', 'AHOY', 'Scout', 'Humanoids',
  'Kodansha', 'Viz', 'Yen Press', 'Seven Seas', 'Wildstorm', 'Milestone', 'Malibu', 'Eclipse',
  'First Comics', 'Charlton', 'Gold Key', 'Dell', 'Harvey', 'Fawcett', 'Atlas', 'Rebellion',
  '2000 AD', 'Skybound', 'Top Cow', 'Lion Forge', 'Ablaze', 'Behemoth', 'AWA', 'Z2', 'Abrams',
  'First Second', 'Scholastic', 'Heavy Metal', 'Antarctic Press', 'Aspen', "Devil's Due", 'Red 5',
  'Action Lab', 'Panini', 'Dargaud', 'Dupuis', 'Casterman', 'Glenat', 'Ahoy Comics', 'Mirage',
];

export const PUBLISHER_KEYS = new Map<string, string>();
for (const p of PUBLISHERS) {
  const k = seriesKey(p);
  PUBLISHER_KEYS.set(k, p);
  for (const suffix of ['comics', 'publishing', 'entertainment', 'studios', 'press']) PUBLISHER_KEYS.set(`${k} ${suffix}`, p);
}
PUBLISHER_KEYS.set('dc comics', 'DC');
PUBLISHER_KEYS.set('marvel comics', 'Marvel');
PUBLISHER_KEYS.set('boom', 'BOOM! Studios');
PUBLISHER_KEYS.set('boom studios', 'BOOM! Studios');

export function publisherFromPath(path: string): string | null {
  const parts = path.split('/').filter(Boolean).slice(0, -1);
  for (let i = parts.length - 1; i >= 0; i--) {
    const hit = PUBLISHER_KEYS.get(seriesKey(parts[i]));
    if (hit) return hit;
  }
  return null;
}

export const CORPORATE = /\b(inc|llc|ltd|co|corp|corporation|company|limited)\b/g;

export const PUBLISHER_SUFFIX =
  /\s(comics group|comic group|comics|comic|entertainment|publishing|publications|publishers|press|studios|studio|books|media|productions|worldwide|group|magazines|international)$/;

/**
 * A publisher's name with the corporate trimmings taken off, so "Marvel",
 * "Marvel Comics", "Marvel Entertainment" and "Marvel Worldwide, Inc." all
 * come out as "marvel". Imprints keep their own key ("marvel knights").
 */
export function publisherKey(name: string): string {
  let k = seriesKey(name).replace(CORPORATE, ' ').replace(/\s+/g, ' ').trim();
  for (let prev = ''; prev !== k && k.includes(' '); ) {
    prev = k;
    k = k.replace(PUBLISHER_SUFFIX, '').trim();
  }
  return k || seriesKey(name);
}

/** Turns any spelling of a publisher into the name Longbox shows. */
export function publisherResolver(spellings: Array<string | null | undefined>, chosen: Record<string, string>) {
  const tally = new Map<string, Map<string, number>>();
  for (const raw of spellings) {
    const name = raw?.trim();
    if (!name) continue;
    const k = publisherKey(name);
    let t = tally.get(k);
    if (!t) tally.set(k, (t = new Map()));
    t.set(name, (t.get(name) ?? 0) + 1);
  }
  const shown = new Map<string, string>();
  for (const [k, t] of tally) {
    // A well-known publisher keeps its usual name; otherwise the most common spelling (the shorter on a tie).
    const best = [...t.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    shown.set(k, PUBLISHER_KEYS.get(k) ?? best);
  }
  return (raw: string | null | undefined): string | null => {
    const name = raw?.trim();
    if (!name) return null;
    const k = publisherKey(name);
    return chosen[k] ?? shown.get(k) ?? PUBLISHER_KEYS.get(k) ?? name;
  };
}
