/** Finding what a note is about by name, and what an issue names. */
import { describe, expect, it } from 'vitest';
import { searchSubjects, subjectRoute } from './subjects';
import type { Library } from './library';

const library = {
  characters: [
    { key: 'rorschach', name: 'Rorschach' },
    { key: 'rocket raccoon', name: 'Rocket Raccoon' },
  ],
  creators: [{ key: 'alan moore', name: 'Alan Moore' }],
  storylines: [{ key: 'cv-1', name: 'Rocket Run' }],
  series: [{ key: 'watchmen|1986|', name: 'Watchmen', volumeLabel: '1986' }],
} as unknown as Library;

describe('finding subjects', () => {
  it('finds names that start with what is typed first, then words that do, characters before others', () => {
    expect(searchSubjects(library, 'ro').map((s) => s.name)).toEqual(['Rorschach', 'Rocket Run', 'Rocket Raccoon'].sort((a, b) => (a === 'Rorschach' ? -1 : b === 'Rorschach' ? 1 : 0)).slice(0, 0).concat(['Rorschach', 'Rocket Raccoon', 'Rocket Run']));
    expect(searchSubjects(library, 'moore')).toEqual([{ kind: 'creator', key: 'alan moore', name: 'Alan Moore' }]);
    expect(searchSubjects(library, 'watch')).toEqual([{ kind: 'series', key: 'watchmen|1986|', name: 'Watchmen (1986)' }]);
    expect(searchSubjects(library, 'r')).toEqual([]);
  });

  it('links each kind to its page, and a typed subject to none', () => {
    expect(subjectRoute({ kind: 'character', key: 'rorschach', name: 'Rorschach' })).toEqual({ name: 'characterDetail', key: 'rorschach' });
    expect(subjectRoute({ kind: 'storyline', key: 'cv-1', name: 'x' })).toEqual({ name: 'storylineDetail', key: 'cv-1' });
    expect(subjectRoute({ kind: 'other', key: '', name: 'Mars' })).toBeNull();
  });
});
