import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changeGroups, CHANGELOG } from './changelog';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
const md = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');

describe('the changelog', () => {
  it('starts with the version being built, in the app and in CHANGELOG.md', () => {
    expect(CHANGELOG[0].version).toBe(pkg.version);
    expect(md).toMatch(new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} \\(${CHANGELOG[0].date}\\)$`, 'm'));
  });

  it('puts a short list in one group without a heading, and keeps a big release’s headings (S4)', () => {
    expect(changeGroups({ version: '1', date: '2026-01-01', changes: ['a', 'b'] })).toEqual([{ heading: '', changes: ['a', 'b'] }]);
    const big = CHANGELOG.find((e) => e.version === '1.5.0')!;
    const groups = changeGroups(big);
    expect(groups.length).toBeGreaterThan(2);
    expect(groups.every((g) => g.heading && g.changes.length)).toBe(true);
    expect(groups.flatMap((g) => g.changes)).toHaveLength(19);
  });

  it('says the same as CHANGELOG.md', () => {
    const plain = (t: string) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
    const text = plain(md);
    for (const e of CHANGELOG) for (const g of changeGroups(e)) for (const c of g.changes) expect(text).toContain(plain(c));
  });
});
