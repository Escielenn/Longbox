import { afterEach, describe, expect, it, vi } from 'vitest';
import { cvImageUrl, fetchArc, fetchIssueCovers, fetchIssueDetail, fetchVolume, isPlaceholderImage, packCvImage, readingOrder, searchArcs } from './comicvine';

const UP = 'https://comicvine.gamespot.com/a/uploads/';
const KEY = 'a'.repeat(40);

type Issue = { issue_number: string | null; image?: Record<string, string> | null };

function serve(pages: Issue[][], total = pages.flat().length) {
  const calls: URLSearchParams[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const qs = new URLSearchParams(url.split('?')[1]);
      calls.push(qs);
      expect((init?.headers as Record<string, string>)['x-comicvine-key']).toBe(KEY);
      const at = Number(qs.get('offset')) / 100;
      return new Response(JSON.stringify({ status_code: 1, number_of_total_results: total, results: pages[at] ?? [] }), { status: 200 });
    }),
  );
  return calls;
}

const cover = (n: string, file = `${n}.jpg`): Issue => ({ issue_number: n, image: { medium_url: `${UP}scale_medium/6/67663/${file}`, small_url: `${UP}scale_small/6/67663/${file}` } });

afterEach(() => vi.unstubAllGlobals());

describe('fetchIssueCovers', () => {
  it('pages through a long run and keys covers like the run does', async () => {
    const first = Array.from({ length: 100 }, (_, i) => cover(String(i + 1).padStart(3, '0')));
    const second = [cover('101'), cover('½', 'half.jpg'), cover('0', 'zero.jpg')];
    const calls = serve([first, second]);
    const covers = await fetchIssueCovers(KEY, 4050);
    expect(calls.map((c) => [c.get('kind'), c.get('volume'), c.get('offset')])).toEqual([
      ['issues', '4050', '0'],
      ['issues', '4050', '100'],
    ]);
    expect(Object.keys(covers)).toHaveLength(103);
    expect(covers['1']).toBe('scale_medium/6/67663/001.jpg');
    expect(covers['101']).toBe('scale_medium/6/67663/101.jpg');
    expect(covers['½']).toBe('scale_medium/6/67663/half.jpg');
    expect(covers['0']).toBe('scale_medium/6/67663/zero.jpg');
  });

  it('stops after one page when that is everything', async () => {
    const calls = serve([[cover('1'), cover('2')]]);
    await fetchIssueCovers(KEY, 1);
    expect(calls).toHaveLength(1);
    expect(calls[0].has('t')).toBe(false);
  });

  it('asks past the cache when refreshing', async () => {
    const calls = serve([[cover('1')]]);
    await fetchIssueCovers(KEY, 1, true);
    expect(calls[0].get('t')).toMatch(/^\d+$/);
  });

  it('leaves out placeholders, odd numbers and non-web URLs', async () => {
    serve([
      [
        cover('1'),
        { issue_number: '2', image: { medium_url: `${UP}scale_medium/11122/111222211/6373148-blank.png` } },
        { issue_number: '3', image: null },
        { issue_number: null, image: { medium_url: `${UP}scale_medium/1/1/x.jpg` } },
        { issue_number: '4', image: { medium_url: 'javascript:alert(1)' } },
        { issue_number: '5', image: { small_url: 'https://example.com/elsewhere/5.jpg' } },
      ],
    ]);
    const covers = await fetchIssueCovers(KEY, 1);
    expect(covers).toEqual({ '1': 'scale_medium/6/67663/1.jpg', '5': 'https://example.com/elsewhere/5.jpg' });
  });

  it('prefers the plain number when a variant shares its key', async () => {
    serve([[cover('1A', 'variant.jpg'), cover('1', 'plain.jpg'), cover('1B', 'other.jpg')]]);
    expect((await fetchIssueCovers(KEY, 1))['1']).toBe('scale_medium/6/67663/plain.jpg');
  });

  it('passes on what went wrong, with the status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Rate limit exceeded' }), { status: 429 })));
    await expect(fetchIssueCovers(KEY, 1)).rejects.toMatchObject({ message: expect.stringContaining('hourly limit'), status: 429 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Add a valid ComicVine API key in Longbox settings.' }), { status: 400 })));
    await expect(fetchIssueCovers(KEY, 1)).rejects.toMatchObject({ message: 'Add a valid ComicVine API key in Longbox settings.', status: 400 });
  });
});

describe('cover URLs', () => {
  it('packs ComicVine uploads and expands them again', () => {
    const url = `${UP}scale_medium/6/67663/2341543-01.jpg`;
    expect(packCvImage(url)).toBe('scale_medium/6/67663/2341543-01.jpg');
    expect(cvImageUrl(packCvImage(url))).toBe(url);
    expect(packCvImage('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
    expect(cvImageUrl('http://127.0.0.1:4173/a.jpg')).toBe('http://127.0.0.1:4173/a.jpg');
  });

  it('spots ComicVine placeholders', () => {
    expect(isPlaceholderImage(`${UP}scale_medium/11122/111222211/6373148-blank.png`)).toBe(true);
    expect(isPlaceholderImage('https://comicvine.gamespot.com/api/image/scale_medium/no_image.png')).toBe(true);
    expect(isPlaceholderImage(`${UP}scale_medium/6/67663/2341543-01.jpg`)).toBe(false);
  });
});

/** Answers by lookup kind, recording each request. */
function route(handlers: Record<string, (q: URLSearchParams) => unknown>) {
  const calls: URLSearchParams[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const q = new URLSearchParams(url.split('?')[1]);
      calls.push(q);
      const handler = handlers[q.get('kind') ?? ''];
      if (!handler) return new Response(JSON.stringify({ error: 'nope' }), { status: 502 });
      return new Response(JSON.stringify({ status_code: 1, ...(handler(q) as object) }), { status: 200 });
    }),
  );
  return calls;
}

describe('volume details', () => {
  it('reads the description, cast and issue ids, whichever names ComicVine uses', async () => {
    for (const spelling of ['characters', 'character_credits'] as const) {
      route({
        volume: () => ({
          results: {
            id: 2133,
            name: 'Uncanny X-Men',
            start_year: '1963',
            publisher: { name: 'Marvel' },
            count_of_issues: 3,
            description: '<p>Mutants.</p><h2>Collected Editions</h2><p>Lots</p>',
            deck: ' Strangest teens ',
            issues: [
              { id: 11, issue_number: '141' },
              { id: 12, issue_number: '142' },
              { id: 10, issue_number: '0' },
            ],
            [spelling]: [
              { id: 1, name: 'Storm', count: '90' },
              { id: 2, name: 'Wolverine', count: '120' },
            ],
            person_credits: [{ id: 5, name: 'Chris Claremont', count: '200' }],
          },
        }),
      });
      const v = await fetchVolume(KEY, 2133);
      expect(v.description).toBe('Mutants.');
      expect(v.deck).toBe('Strangest teens');
      expect(v.characters?.map((c) => c.name)).toEqual(['Wolverine', 'Storm']);
      expect(v.issueIds).toEqual({ '141': 11, '142': 12, '0': 10 });
      expect(v.people).toEqual([{ name: 'Chris Claremont', count: 200 }]);
      expect(v.detailV).toBe(1);
    }
  });
});

describe('issue details', () => {
  it('reads one issue’s cast, teams, storylines and description', async () => {
    route({
      issue: (q) => {
        expect(q.get('id')).toBe('105');
        return {
          results: {
            id: 105,
            issue_number: '141',
            name: 'Days of Future Past',
            description: '<p>Kitty wakes in 2013.</p>',
            cover_date: '1981-01-01',
            volume: { id: 2133, name: 'Uncanny X-Men' },
            character_credits: [{ id: 8, name: 'Kitty Pryde' }, { id: 8, name: 'Kitty Pryde' }, { id: 0, name: 'Nobody' }],
            team_credits: [{ id: 9, name: 'X-Men' }],
            story_arc_credits: [{ id: 55691, name: 'Days of Future Past' }],
            site_detail_url: 'https://comicvine.gamespot.com/x/4000-105/',
          },
        };
      },
    });
    const d = await fetchIssueDetail(KEY, 105);
    expect(d).toMatchObject({
      id: 105,
      volumeId: 2133,
      number: '141',
      description: 'Kitty wakes in 2013.',
      characters: [{ id: 8, name: 'Kitty Pryde' }],
      teams: [{ id: 9, name: 'X-Men' }],
      arcs: [{ id: 55691, name: 'Days of Future Past' }],
    });
  });
});

describe('storylines', () => {
  it('finds storylines in ComicVine’s list of them by name, the closest first, without its search', async () => {
    const calls = route({
      arcsByName: () => ({
        results: [
          { id: 7, name: 'Secret Wars II', count_of_issue_appearances: 45 },
          { id: 8, name: 'Secret Wars', publisher: { name: 'Marvel' }, count_of_issue_appearances: '12', first_appeared_in_issue: { id: 4, name: 'Secret Wars #1' }, deck: 'Heroes and villains.' },
          { id: 9, name: 'Before Secret Wars', count_of_issue_appearances: 90 },
        ],
      }),
    });
    const found = await searchArcs(KEY, 'Secret Wars');
    expect(calls.map((c) => [c.get('kind'), c.get('query')])).toEqual([['arcsByName', 'Secret Wars']]);
    // The same name first, then names that start with it, then the rest by size.
    expect(found.map((a) => a.id)).toEqual([8, 7, 9]);
    expect(found[0]).toEqual({ id: 8, name: 'Secret Wars', publisher: 'Marvel', deck: 'Heroes and villains.', count: 12, image: null, url: null, firstIssue: 'Secret Wars #1' });
  });

  it('tries ComicVine’s search when its list has none by that name', async () => {
    const calls = route({
      arcsByName: () => ({ results: [] }),
      arcs: () => ({ results: [{ id: 1, name: 'Secret Wars (2015)', count_of_issue_appearances: 9 }] }),
    });
    const found = await searchArcs(KEY, 'secret war 2015');
    expect(calls.map((c) => c.get('kind'))).toEqual(['arcsByName', 'arcs']);
    expect(found.map((a) => a.id)).toEqual([1]);
  });

  it('looks up a storyline’s issues 100 at a time and orders them', async () => {
    const ids = Array.from({ length: 130 }, (_, i) => i + 1);
    const calls = route({
      arc: () => ({ results: { id: 9, name: 'Big Event', description: '<p>Everyone fights.</p>', issues: ids.map((id) => ({ id, name: `Issue ${id}` })) } }),
      issues: (q) => ({
        results: q
          .get('ids')!
          .split('|')
          .map(Number)
          .map((id) => ({
            id,
            issue_number: String(id),
            volume: { id: id % 2 ? 100 : 200, name: id % 2 ? 'Odd Comics' : 'Even Comics' },
            cover_date: `19${String(80 + Math.floor(id / 13)).padStart(2, '0')}-01-01`,
            image: { medium_url: `https://comicvine.gamespot.com/a/uploads/scale_medium/1/${id}.jpg` },
          })),
      }),
    });
    const arc = await fetchArc(KEY, 9);
    const lookups = calls.filter((c) => c.get('kind') === 'issues');
    expect(lookups.map((c) => c.get('ids')!.split('|').length)).toEqual([100, 30]);
    expect(arc.issues).toHaveLength(130);
    expect(arc.issues[0]).toMatchObject({ id: 1, volumeId: 100, volumeName: 'Odd Comics', number: '1', image: 'scale_medium/1/1.jpg' });
    expect(arc.description).toBe('Everyone fights.');
  });

  it('still lists a storyline’s issues by name when their series can’t be looked up', async () => {
    route({ arc: () => ({ results: { id: 9, name: 'Big Event', issues: [{ id: 1, name: 'Big Event #1', issue_number: '1' }] } }) });
    const arc = await fetchArc(KEY, 9);
    expect(arc.issues).toEqual([{ id: 1, name: 'Big Event #1', number: '1' }]);
  });

  it('keeps ComicVine’s order when it already runs by date, otherwise sorts by cover date', () => {
    const a = { id: 1, coverDate: '1984-05-01' };
    const b = { id: 2, coverDate: '1984-06-01' };
    const c = { id: 3, coverDate: '1984-06-01' };
    const d = { id: 4, coverDate: '1984-07-01' };
    expect(readingOrder([a, b, c, d]).map((i) => i.id)).toEqual([1, 2, 3, 4]);
    expect(readingOrder([d, b, a, c]).map((i) => i.id)).toEqual([1, 2, 3, 4]);
    expect(readingOrder([{ id: 9 }, a]).map((i) => i.id)).toEqual([9, 1]);
  });
});
