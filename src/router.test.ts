import { describe, expect, it } from 'vitest';
import { parseHash, routeHref } from './router';

describe('parseHash', () => {
  it('reads the open comic and the bookmark page from the hash', () => {
    const loc = parseHash('#/series/saga%7C2012%7C?read=id%3Aabc&page=3');
    expect(loc.route).toEqual({ name: 'seriesDetail', key: 'saga|2012|' });
    expect(loc.read).toBe('id:abc');
    expect(loc.page).toBe(2);
  });

  it('ignores a page that is missing or nonsense', () => {
    expect(parseHash('#/?read=id%3Aabc').page).toBeNull();
    expect(parseHash('#/?read=id%3Aabc&page=0').page).toBeNull();
    expect(parseHash('#/?read=id%3Aabc&page=x').page).toBeNull();
  });

  it('knows the bookmarks page', () => {
    expect(parseHash('#/bookmarks').route).toEqual({ name: 'bookmarks' });
    expect(routeHref({ name: 'bookmarks' })).toBe('#/bookmarks');
  });

  it('reads the code from an invite link', () => {
    expect(parseHash('#/join/abc_DEF-123').route).toEqual({ name: 'join', code: 'abc_DEF-123' });
    expect(routeHref({ name: 'join', code: 'abc_DEF-123' })).toBe('#/join/abc_DEF-123');
    expect(parseHash('#/join').route).toEqual({ name: 'join', code: '' });
  });

  it('knows the new issues page', () => {
    expect(parseHash('#/new').route).toEqual({ name: 'new' });
    expect(routeHref({ name: 'new' })).toBe('#/new');
  });

  it('knows the reading stats page (F9)', () => {
    expect(parseHash('#/stats').route).toEqual({ name: 'stats' });
    expect(routeHref({ name: 'stats' })).toBe('#/stats');
  });
});
