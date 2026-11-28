import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, guard } from '../api/metron';

const AUTH = btoa('reader:secret');

function ask(query: string, auth = AUTH) {
  return GET(new Request(`https://longbox.test/api/metron?${query}`, { headers: { 'x-metron-auth': auth } }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  guard.reset();
});

describe('Metron proxy', () => {
  it('looks a series up by its ComicVine id, with the caller’s sign-in', async () => {
    const seen: Array<{ url: URL; auth: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL, init: RequestInit) => {
        seen.push({ url: new URL(target), auth: new Headers(init.headers).get('authorization') });
        return new Response(JSON.stringify({ count: 1, results: [{ id: 7 }] }));
      }),
    );
    const res = await ask('kind=seriesByCv&cv=2127');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(seen[0].url.toString()).toBe('https://metron.cloud/api/series/?cv_id=2127');
    expect(seen[0].auth).toBe(`Basic ${AUTH}`);
  });

  it('asks for one issue, and a series’ issues a page at a time', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL) => {
        seen.push(String(target));
        return new Response('{}');
      }),
    );
    await ask('kind=issue&id=123');
    await ask('kind=issues&series=7&page=2');
    expect(seen).toEqual(['https://metron.cloud/api/issue/123/', 'https://metron.cloud/api/issue/?series_id=7&page=2']);
  });

  it('turns down other lookups, bad ids and missing sign-ins without asking Metron', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect((await ask('kind=creator&id=1')).status).toBe(400);
    expect((await ask('kind=issue&id=1/../../x')).status).toBe(400);
    expect((await ask('kind=issue&id=1', '')).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('says plainly when Metron refuses the sign-in or the limit is used up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"detail":"no"}', { status: 401 })));
    const refused = await ask('kind=issue&id=1');
    expect(refused.status).toBe(401);
    expect((await refused.json()).error).toMatch(/username and password/);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429 })));
    expect((await ask('kind=issue&id=1')).status).toBe(429);
  });
});
