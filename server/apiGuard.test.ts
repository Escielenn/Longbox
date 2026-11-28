import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as metron, guard as metronGuard } from '../api/metron';
import { GET as comicvine, guard as cvGuard } from '../api/comicvine';
import { clientAddress, crossSite, WindowCounter } from './apiGuard';

const KEY = 'a'.repeat(40);
const AUTH = btoa('reader:secret');

function req(path: string, headers: Record<string, string> = {}) {
  return new Request(`https://longbox.test${path}`, { headers: { 'x-real-ip': '203.0.113.5', ...headers } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  metronGuard.reset();
  cvGuard.reset();
});

describe('the API proxies’ guard', () => {
  it('turns away other websites’ pages, and lets Longbox’s own and plain requests through', () => {
    expect(crossSite(req('/api/metron', { 'sec-fetch-site': 'cross-site' }))).toBe(true);
    expect(crossSite(req('/api/metron', { 'sec-fetch-site': 'same-site' }))).toBe(true);
    expect(crossSite(req('/api/metron', { origin: 'https://evil.example' }))).toBe(true);
    expect(crossSite(req('/api/metron', { 'sec-fetch-site': 'same-origin' }))).toBe(false);
    expect(crossSite(req('/api/metron', { origin: 'https://longbox.test' }))).toBe(false);
    expect(crossSite(req('/api/metron'))).toBe(false);
  });

  it('refuses a cross-site lookup before asking upstream', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const res = await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH, 'sec-fetch-site': 'cross-site' }));
    expect(res.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops an address that keeps sending Metron sign-ins that don’t work', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    for (let i = 0; i < 5; i++) expect((await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH }))).status).toBe(401);
    expect((await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH }))).status).toBe(429);
    // Another address isn't affected.
    expect((await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH, 'x-real-ip': '198.51.100.2' }))).status).toBe(401);
  });

  it('stops an address that keeps sending ComicVine keys that don’t work', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status_code: 100, error: 'Invalid API Key' }))));
    for (let i = 0; i < 5; i++) expect((await comicvine(req('/api/comicvine?kind=issue&id=1', { 'x-comicvine-key': KEY }))).status).toBe(401);
    expect((await comicvine(req('/api/comicvine?kind=issue&id=1', { 'x-comicvine-key': KEY }))).status).toBe(429);
  });

  it('limits lookups a minute per address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    for (let i = 0; i < 40; i++) expect((await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH }))).status).toBe(200);
    expect((await metron(req('/api/metron?kind=issue&id=1', { 'x-metron-auth': AUTH }))).status).toBe(429);
  });

  it('counts a window and forgets it afterwards, holding a bounded number of addresses', () => {
    const c = new WindowCounter({ max: 2, windowMs: 1000 }, 3);
    c.add('a', 0);
    c.add('a', 10);
    expect(c.full('a', 20)).toBe(true);
    expect(c.full('a', 1000)).toBe(false);
    for (const k of ['b', 'c', 'd', 'e']) c.add(k, 0);
    expect(c.used('b', 1)).toBe(0); // evicted, oldest first
    expect(c.used('e', 1)).toBe(1);
  });

  it('counts an IPv6 caller by its /64', () => {
    expect(clientAddress(req('/', { 'x-real-ip': '2001:db8:1:2:aaaa::1' }))).toBe('2001:db8:1:2::/64');
  });
});
