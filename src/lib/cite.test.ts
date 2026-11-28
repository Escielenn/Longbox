/** MLA 9 citations for notes. */
import { describe, expect, it } from 'vitest';
import { citePage, invertName, missingFields, mlaCitation, withPage, type CiteFields } from './cite';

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

describe('pages', () => {
  it('cites the place in the file until printed page 1 is set', () => {
    expect(citePage(13, null)).toEqual({ printed: null, text: '[file p. 14]' });
  });

  it('cites the printed page once it is set', () => {
    expect(citePage(13, 2)).toEqual({ printed: 12, text: 'p. 12' });
    expect(citePage(2, 2)).toEqual({ printed: 1, text: 'p. 1' });
  });

  it('cites a page before printed page 1 (a cover) by its place in the file', () => {
    expect(citePage(0, 2)).toEqual({ printed: null, text: '[file p. 1]' });
  });

  it('counts on from a printed page 1 that is missing from the file', () => {
    expect(citePage(0, -2)).toEqual({ printed: 3, text: 'p. 3' });
  });

  it('puts the page in before the closing full stop', () => {
    expect(withPage('Moore, Alan. *Watchmen*, no. 1, 1986.', 'p. 12')).toBe('Moore, Alan. *Watchmen*, no. 1, 1986, p. 12.');
  });
});
