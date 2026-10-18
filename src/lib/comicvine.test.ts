import { afterEach, describe, expect, it, vi } from 'vitest';
import { cvImageUrl, fetchIssueCovers, isPlaceholderImage, packCvImage } from './comicvine';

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

  it('passes on what went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Too many ComicVine requests. Try again in an hour.' }), { status: 429 })));
    await expect(fetchIssueCovers(KEY, 1)).rejects.toThrow('Too many ComicVine requests');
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
