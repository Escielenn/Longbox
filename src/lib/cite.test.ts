/** MLA 9 citations for notes. */
import { describe, expect, it } from 'vitest';
import { invertName, missingFields, mlaCitation, type CiteFields } from './cite';

const watchmen: CiteFields = {
  writers: ['Alan Moore'],
  artists: ['Dave Gibbons'],
  title: 'At Midnight, All the Agents...',
  series: 'Watchmen',
  number: '1',
  publisher: 'DC Comics',
  year: 1986,
  month: 9,
};

describe('MLA 9 citations', () => {
  it('cites an issue with its writer, title, artist, series, number, publisher and date', () => {
    expect(mlaCitation(watchmen)).toBe('Moore, Alan, writer. “At Midnight, All the Agents...” Illustrated by Dave Gibbons, *Watchmen*, no. 1, DC Comics, Sept. 1986.');
  });

  it('without a title, the series follows the writer', () => {
    expect(mlaCitation({ ...watchmen, title: null })).toBe('Moore, Alan, writer. *Watchmen*, illustrated by Dave Gibbons, no. 1, DC Comics, Sept. 1986.');
  });

  it('two writers, and three or more', () => {
    expect(mlaCitation({ ...watchmen, artists: [], title: null, writers: ['Neil Gaiman', 'Terry Pratchett'] })).toBe('Gaiman, Neil, and Terry Pratchett. *Watchmen*, no. 1, DC Comics, Sept. 1986.');
    expect(mlaCitation({ ...watchmen, artists: [], title: null, writers: ['A B', 'C D', 'E F'] })).toBe('B, A, et al. *Watchmen*, no. 1, DC Comics, Sept. 1986.');
  });

  it('leaves out what isn’t known, and says what that is', () => {
    const bare: CiteFields = { writers: [], artists: [], title: null, series: 'Saga', number: '54', publisher: null, year: null, month: null };
    expect(mlaCitation(bare)).toBe('*Saga*, no. 54.');
    expect(missingFields(bare)).toEqual(['writer', 'publisher', 'date']);
    expect(missingFields(watchmen)).toEqual([]);
  });

  it('a collected edition is a volume, and a series spans its years', () => {
    expect(mlaCitation({ ...watchmen, title: null, artists: [], number: '2', collected: true })).toContain('*Watchmen*, vol. 2,');
    expect(mlaCitation({ ...watchmen, title: null, number: null, month: null, year: 2012, endYear: 2018 })).toBe(
      'Moore, Alan, writer. *Watchmen*, illustrated by Dave Gibbons, DC Comics, 2012–2018.',
    );
  });

  it('turns names around for the first author', () => {
    expect(invertName('Brian K. Vaughan')).toBe('Vaughan, Brian K.');
    expect(invertName('Moebius')).toBe('Moebius');
    expect(invertName('Moore, Alan')).toBe('Moore, Alan');
    expect(invertName('Harvey Kurtzman Jr.')).toBe('Kurtzman, Harvey, Jr.');
  });
});
