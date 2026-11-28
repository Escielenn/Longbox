import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, guard } from '../api/comicvine';

const KEY = '0123456789abcdef0123456789abcdef01234567';

function ask(query: string, key = KEY) {
  return GET(new Request(`https://longbox.test/api/comicvine?${query}`, { headers: { 'x-comicvine-key': key } }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  guard.reset();
});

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
    // Cached by the asking browser only, never by a shared cache.
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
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

describe('ComicVine proxy: storylines and issue details', () => {
  function capture() {
    const seen: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL) => {
        seen.push(new URL(target));
        return new Response(JSON.stringify({ status_code: 1, results: [] }));
      }),
    );
    return seen;
  }

  it('searches story arcs', async () => {
    const seen = capture();
    expect((await ask('kind=arcs&query=Secret%20Wars')).status).toBe(200);
    expect(seen[0].pathname).toBe('/api/search/');
    expect(seen[0].searchParams.get('resources')).toBe('story_arc');
    expect(seen[0].searchParams.get('field_list')).toContain('count_of_issue_appearances');
  });

  it('looks through ComicVine’s list of story arcs by name, for when its search finds none', async () => {
    const seen = capture();
    expect((await ask('kind=arcsByName&query=Secret%20Wars')).status).toBe(200);
    expect(seen[0].pathname).toBe('/api/story_arcs/');
    expect(seen[0].searchParams.get('filter')).toBe('name:Secret Wars');
    expect(seen[0].searchParams.get('field_list')).toContain('count_of_issue_appearances');
    // The filter's own punctuation stays out: the longest stretch without it goes in.
    await ask(`kind=arcsByName&query=${encodeURIComponent('Batman: The Long Halloween, Part 1')}`);
    expect(seen[1].searchParams.get('filter')).toBe('name:The Long Halloween');
    expect((await ask('kind=arcsByName&query=%2C%3A')).status).toBe(400);
  });

  it('fetches one story arc with its issues', async () => {
    const seen = capture();
    await ask('kind=arc&id=55691');
    expect(seen[0].pathname).toBe('/api/story_arc/4045-55691/');
    expect(seen[0].searchParams.get('field_list')).toContain('issues');
  });

  it('fetches issues by id, up to 100', async () => {
    const seen = capture();
    await ask('kind=issues&ids=1|22|333');
    expect(seen[0].searchParams.get('filter')).toBe('id:1|22|333');
    expect(seen[0].searchParams.get('field_list')).toBe('id,issue_number,name,cover_date,store_date,volume,image');
    expect((await ask(`kind=issues&ids=${Array.from({ length: 101 }, (_, i) => i + 1).join('|')}`)).status).toBe(400);
    expect((await ask('kind=issues&ids=1|x')).status).toBe(400);
  });

  it('asks for one issue’s cast and storylines, not its people', async () => {
    const seen = capture();
    await ask('kind=issue&id=105');
    const fields = seen[0].searchParams.get('field_list')!.split(',');
    expect(fields).toEqual(expect.arrayContaining(['character_credits', 'team_credits', 'story_arc_credits', 'description']));
    expect(fields).not.toContain('person_credits');
  });

  it('asks for a series description and cast under both names', async () => {
    const seen = capture();
    await ask('kind=volume&id=2133');
    const fields = seen[0].searchParams.get('field_list')!.split(',');
    expect(fields).toEqual(expect.arrayContaining(['description', 'characters', 'character_credits', 'people', 'person_credits', 'issues']));
  });
});

describe('ComicVine proxy: slow answers (C4)', () => {
  it('gives up on a lookup ComicVine never answers, with a 504', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_target: URL, init: { signal: AbortSignal }) =>
            new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
        ),
      );
      const pending = ask('kind=issue&id=12');
      await vi.advanceTimersByTimeAsync(16_000);
      const res = await pending;
      expect(res.status).toBe(504);
      expect(res.headers.get('cache-control')).toBe('no-store');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ComicVine proxy: new issues for followed series', () => {
  it("asks for several series' issues on sale between two dates, newest first", async () => {
    const seen: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL) => {
        seen.push(new URL(target));
        return new Response(JSON.stringify({ status_code: 1, results: [] }));
      }),
    );
    const res = await ask('kind=released&volumes=4050|18166&from=2026-10-25&to=2026-12-26');
    expect(res.status).toBe(200);
    const url = seen[0];
    expect(url.origin + url.pathname).toBe('https://comicvine.gamespot.com/api/issues/');
    expect(url.searchParams.get('filter')).toBe('volume:4050|18166,store_date:2026-10-25|2026-12-26');
    expect(url.searchParams.get('sort')).toBe('store_date:desc');
    expect(url.searchParams.get('limit')).toBe('100');
  });

  it('turns away bad series ids or dates before calling ComicVine', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await ask('kind=released&volumes=&from=2026-10-25&to=2026-12-26')).status).toBe(400);
    expect((await ask('kind=released&volumes=1,2&from=2026-10-25&to=2026-12-26')).status).toBe(400);
    expect((await ask('kind=released&volumes=1&from=2026-12-26&to=2026-10-25')).status).toBe(400);
    expect((await ask('kind=released&volumes=1&from=yesterday&to=2026-10-25')).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
});
