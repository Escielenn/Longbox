import { describe, expect, it } from 'vitest';
import { safeCvUrl } from './safeUrl';

describe('links to ComicVine', () => {
  it('keeps ComicVine’s own https addresses', () => {
    expect(safeCvUrl('https://comicvine.gamespot.com/saga/4050-1/')).toBe('https://comicvine.gamespot.com/saga/4050-1/');
  });
  it('drops anything else', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'http://comicvine.gamespot.com/x', 'https://evil.example/', 'https://comicvine.gamespot.com.evil.example/', 'not a url', '', null, undefined]) {
      expect(safeCvUrl(bad)).toBeNull();
    }
  });
});

import { toCsv } from './saveFile';

describe('CSV exports', () => {
  it('keeps text that would run as a spreadsheet formula as text', () => {
    expect(toCsv([['=HYPERLINK("https://evil.example","x")', '+1+1', '@SUM(A1)', 'Saga']])).toBe(`"'=HYPERLINK(""https://evil.example"",""x"")",'+1+1,'@SUM(A1),Saga`);
  });
  it('leaves numbers alone', () => {
    expect(toCsv([['-1', '+3', '2.5', -4]])).toBe('-1,+3,2.5,-4');
  });
});
