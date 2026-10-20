import { describe, expect, it } from 'vitest';
import { normalizeIssueNumber, parseComicFilename, parseSeriesFolder, seriesKey, stripExtension } from './parseFilename';

function p(name: string) {
  const r = parseComicFilename(name);
  return { series: r.series, number: r.number, volume: r.volume, volumeYear: r.volumeYear, year: r.year, month: r.month, title: r.title, count: r.count, format: r.format };
}

describe('parseComicFilename', () => {
  it.each([
    ['Amazing Spider-Man 001 (2022) (Digital) (Zone-Empire).cbr', { series: 'Amazing Spider-Man', number: '1', year: 2022 }],
    ['Batman #423 (1988).cbz', { series: 'Batman', number: '423', year: 1988 }],
    ['Saga 054 (2018) (Digital) (Zone-Empire).cbr', { series: 'Saga', number: '54', year: 2018 }],
    ['Uncanny X-Men 266.cbr', { series: 'Uncanny X-Men', number: '266' }],
    ['Spider-Man 2099 001 (1992).cbr', { series: 'Spider-Man 2099', number: '1', year: 1992 }],
    ['2000AD 2350 (2023).cbr', { series: '2000AD', number: '2350', year: 2023 }],
    ['100 Bullets 001 (1999).cbz', { series: '100 Bullets', number: '1' }],
    ['100 Bullets (1999).cbz', { series: '100 Bullets', number: null }],
    ['52 001 (2006).cbr', { series: '52', number: '1' }],
    ['Invincible 100.5 (2013).cbr', { series: 'Invincible', number: '100.5' }],
    ['Wolverine -1 (1997).cbr', { series: 'Wolverine', number: '-1' }],
    ['Flash ½ (1997).cbr', { series: 'Flash', number: '½' }],
    ['Detective Comics 0027 (1939).cbr', { series: 'Detective Comics', number: '27', year: 1939 }],
    ['Avengers 196 (June 1980).cbr', { series: 'Avengers', number: '196', year: 1980 }],
    ['Batman_050_(2018).cbr', { series: 'Batman', number: '50', year: 2018 }],
    ['Batman.050.2018.cbr', { series: 'Batman', number: '50', year: 2018 }],
    ['2000AD 2350 2023.cbr', { series: '2000AD', number: '2350', year: 2023 }],
  ])('%s', (name, expected) => {
    expect(p(name)).toMatchObject(expected);
  });

  it.each([
    ['1981-05 Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5, title: null, volumeYear: null }],
    ['1981-05 Uncanny X-Men 141 - Days of Future Past.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5, title: 'Days of Future Past' }],
    ['1981-05 - Uncanny X-Men #141 - Days of Future Past.cbz', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5, title: 'Days of Future Past' }],
    ['1981.05 Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['1981_05_Uncanny_X-Men_141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['1981 05 Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['198105 Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['(1981-05) Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['[1981-05] Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['1981-05-14 Uncanny X-Men 141.cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['2018-05 Batman 045 - The Fall (Digital).cbr', { series: 'Batman', number: '45', year: 2018, month: 5, title: 'The Fall' }],
    ['1963-09 X-Men 001 (1963).cbr', { series: 'X-Men', number: '1', year: 1963, month: 9 }],
    ['1975-08 Giant-Size X-Men 001.cbr', { series: 'Giant-Size X-Men', number: '1', year: 1975, month: 8 }],
    ['1992-12 Spider-Man 2099 001.cbr', { series: 'Spider-Man 2099', number: '1', year: 1992, month: 12 }],
    ['1977-06 Star Wars 001 - Star Wars.cbr', { series: 'Star Wars', number: '1', year: 1977, month: 6, title: 'Star Wars' }],
    ['Uncanny X-Men 141 (1981-05).cbr', { series: 'Uncanny X-Men', number: '141', year: 1981, month: 5 }],
    ['Avengers 196 (June 1980).cbr', { series: 'Avengers', number: '196', year: 1980, month: 6 }],
    ['Avengers 197 (Jul. 1980).cbr', { series: 'Avengers', number: '197', year: 1980, month: 7 }],
  ])('reads the cover date in front of %s', (name, expected) => {
    expect(p(name)).toMatchObject(expected);
  });

  it.each([
    ['1985 01 (of 06) (2008).cbr', { series: '1985', number: '1', month: null }],
    ['1985 01.cbr', { series: '1985', number: '1', month: null }],
    ['1963 01 - Mystery Incorporated (1993).cbr', { series: '1963', number: '1', title: 'Mystery Incorporated', month: null }],
    ['2001 A Space Odyssey 01.cbr', { series: '2001 A Space Odyssey', number: '1' }],
    ['2020 Iron Man 01.cbr', { series: '2020 Iron Man', number: '1' }],
    ['1602 01 (of 08).cbr', { series: '1602', number: '1' }],
    ['2000AD 2350 (2023).cbr', { series: '2000AD', number: '2350', year: 2023 }],
    ['1984 01 (of 08).cbr', { series: '1984', number: '1' }],
  ])('keeps a year that is the series name in %s', (name, expected) => {
    expect(p(name)).toMatchObject(expected);
  });

  it('reads volume markers before the issue number', () => {
    expect(p('X-Men v2 001 (1991).cbr')).toMatchObject({ series: 'X-Men', volume: 2, number: '1', year: 1991 });
    expect(p('Avengers Vol. 1 196.cbr')).toMatchObject({ series: 'Avengers', volume: 1, number: '196' });
    expect(p('Avengers Volume 3 012.cbz')).toMatchObject({ series: 'Avengers', volume: 3, number: '12' });
  });

  it('treats a trailing volume with no issue as a trade', () => {
    expect(p('The Walking Dead v01 - Days Gone Bye (2004) (TPB).cbr')).toMatchObject({
      series: 'The Walking Dead',
      number: '1',
      format: 'collected',
      title: 'Days Gone Bye',
      year: 2004,
    });
    expect(p('Saga Vol. 1 (2012).cbz')).toMatchObject({ series: 'Saga', number: '1', format: 'collected' });
  });

  it('reads ComiXology-style volume years', () => {
    expect(p('Hawkeye (2012-2015) #11.cbz')).toMatchObject({ series: 'Hawkeye', number: '11', volumeYear: 2012 });
    expect(p('Batman (2016-) #50.cbz')).toMatchObject({ series: 'Batman', number: '50', volumeYear: 2016 });
    expect(p('Daredevil (1964) 181.cbr')).toMatchObject({ series: 'Daredevil', number: '181', volumeYear: 1964 });
    expect(p('Batman (2016) 050 (2018).cbr')).toMatchObject({ series: 'Batman', number: '50', volumeYear: 2016, year: 2018 });
  });

  it('splits titles, limited series counts and annuals', () => {
    expect(p('Sandman 01 - Sleep of the Just.cbr')).toMatchObject({ series: 'Sandman', number: '1', title: 'Sleep of the Just' });
    expect(p('Hellboy - Seed of Destruction 01 (of 04) (1994).cbr')).toMatchObject({
      series: 'Hellboy - Seed of Destruction',
      number: '1',
      count: 4,
      year: 1994,
    });
    expect(p('Superman Annual 05 (1993).cbr')).toMatchObject({ series: 'Superman Annual', number: '5', format: 'annual' });
    expect(p('Batman 001 - 300 Ways to Fall.cbz')).toMatchObject({ series: 'Batman', number: '1', title: '300 Ways to Fall' });
  });

  it('ignores reading-order prefixes', () => {
    expect(p('001 - Amazing Fantasy 15 (1962).cbr')).toMatchObject({ series: 'Amazing Fantasy', number: '15', year: 1962 });
  });

  it('handles filler words and odd spacing', () => {
    expect(p('Amazing Spider-Man Issue 300.cbr')).toMatchObject({ series: 'Amazing Spider-Man', number: '300' });
    expect(p('Amazing Spider-Man No. 300.cbr')).toMatchObject({ series: 'Amazing Spider-Man', number: '300' });
    expect(p('Batman # 12.cbz')).toMatchObject({ series: 'Batman', number: '12' });
    expect(p('X-Men 97 001 (2024).cbz')).toMatchObject({ series: 'X-Men 97', number: '1' });
  });

  it('keeps a point issue with letters (F6)', () => {
    const r = parseComicFilename('Amazing Spider-Man 001.LR (2017) (Digital).cbz');
    expect(r.series).toBe('Amazing Spider-Man');
    expect(r.number).toBe('1.LR');
    expect(parseComicFilename('Avengers #5.NOW (2013).cbr').number).toBe('5.NOW');
  });

  it('drops an image or archive ending left inside the name (S2)', () => {
    expect(parseComicFilename('Saga 054.jpg.cbz')).toMatchObject({ series: 'Saga', number: '54' });
    expect(parseComicFilename('Saga 054.JPG.cbr')).toMatchObject({ series: 'Saga', number: '54' });
    expect(parseComicFilename('Saga 054.cbz.cbz')).toMatchObject({ series: 'Saga', number: '54' });
    expect(parseComicFilename('Saga 054 (2018).zip.cbz')).toMatchObject({ series: 'Saga', number: '54', year: 2018 });
    expect(parseComicFilename('Saga.054.jpg.cbz')).toMatchObject({ series: 'Saga', number: '54', title: null });
    expect(parseComicFilename('Batman 12.rar.jpeg.cbr')).toMatchObject({ series: 'Batman', number: '12' });
    expect(normalizeIssueNumber('2.cbz')).toBeNull();
  });

  it('leaves a name with no comic ending as it is', () => {
    expect(stripExtension('Saga 054.jpg')).toBe('Saga 054.jpg');
    expect(stripExtension('Saga 054.jpg.cbz')).toBe('Saga 054');
  });

  it('keeps scanner tags out of the series', () => {
    const r = parseComicFilename('X-Force 001 (1991) (Signed) [c2c].cbz');
    expect(r.series).toBe('X-Force');
    expect(r.tags).toEqual(['Signed', 'c2c']);
  });
});

describe('normalizeIssueNumber', () => {
  it.each([
    ['001', '1', 1],
    ['0', '0', 0],
    ['000', '0', 0],
    ['1.50', '1.5', 1.5],
    ['1.0', '1', 1],
    ['1a', '1A', 1],
    ['-1', '-1', -1],
    ['½', '½', 0.5],
    ['1/2', '½', 0.5],
    ['#12', '12', 12],
    ['1.LR', '1.LR', 1.001],
    ['001.bey', '1.BEY', 1.001],
    ['5.NOW', '5.NOW', 5.001],
  ])('%s', (raw, number, value) => {
    expect(normalizeIssueNumber(raw)).toEqual({ number, value });
  });

  it('rejects ordinals and words', () => {
    expect(normalizeIssueNumber('2nd')).toBeNull();
    expect(normalizeIssueNumber('Ashcan')).toBeNull();
  });
});

describe('parseSeriesFolder', () => {
  it.each([
    ['Uncanny X-Men (1963)', { name: 'Uncanny X-Men', volumeYear: 1963, volume: null }],
    ['Saga (2012) [Image]', { name: 'Saga', volumeYear: 2012, volume: null }],
    ['Hawkeye (2012-2015)', { name: 'Hawkeye', volumeYear: 2012, volume: null }],
    ['X-Men v2', { name: 'X-Men', volumeYear: null, volume: 2 }],
    ['Batman Vol. 3 (2016)', { name: 'Batman', volumeYear: 2016, volume: 3 }],
    ['Saga', { name: 'Saga', volumeYear: null, volume: null }],
  ])('%s', (folder, expected) => {
    expect(parseSeriesFolder(folder)).toEqual(expected);
  });
});

describe('seriesKey', () => {
  it('ignores case, punctuation, leading articles and ampersands', () => {
    expect(seriesKey('The Amazing Spider-Man')).toBe(seriesKey('amazing spider man'));
    expect(seriesKey('Batman & Robin')).toBe(seriesKey('Batman and Robin'));
    expect(seriesKey("Batman '66")).toBe('batman 66');
    expect(seriesKey('Pokémon')).toBe('pokemon');
  });
});
