import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../api/comicvine';

const KEY = '0123456789abcdef0123456789abcdef01234567';

function ask(query: string, key = KEY) {
  return GET(new Request(`https://longbox.test/api/comicvine?${query}`, { headers: { 'x-comicvine-key': key } }));
}

afterEach(() => vi.unstubAllGlobals());

describe('ComicVine proxy: issue covers', () => {
  it("asks ComicVine for one volume's issues with their images, 100 at a time", async () => {
    const seen: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL) => {
        seen.push(new URL(target));
        return new Response(JSON.stringify({ status_code: 1, number_of_total_results: 1, results: [{ issue_number: '1', image: {} }] }));
      }),
    );
    const res = await ask('kind=issues&volume=4050&offset=100&t=123');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage');
    expect((await res.json()).number_of_total_results).toBe(1);
    const url = seen[0];
    expect(url.origin + url.pathname).toBe('https://comicvine.gamespot.com/api/issues/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      filter: 'volume:4050',
      field_list: 'id,issue_number,image',
      limit: '100',
      offset: '100',
      api_key: KEY,
      format: 'json',
    });
  });

  it('turns away a bad volume, offset or key before calling ComicVine', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await ask('kind=issues&volume=abc')).status).toBe(400);
    expect((await ask('kind=issues&volume=1&offset=-5')).status).toBe(400);
    expect((await ask('kind=issues&volume=1', 'nope')).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('passes on a rate limit as 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status_code: 107, error: 'Rate limit exceeded' }))));
    const res = await ask('kind=issues&volume=1');
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('Rate limit exceeded');
  });
});
