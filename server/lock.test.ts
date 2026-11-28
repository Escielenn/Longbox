import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import middleware from '../middleware';
import {
  FAILURE_LIMIT,
  FAILURE_WINDOW_MS,
  PASSWORD_FIELD,
  SESSION_COOKIE,
  createSession,
  gate,
  isPublicPath,
  passwordMatches,
  readCookie,
  resetFailures,
  returnPath,
  verifySession,
} from './lock';

beforeEach(() => resetFailures());

const SITE = 'https://longbox.example';
const PASSWORD = 'correct horse battery staple';
const NOW = Date.UTC(2026, 9, 18);
const DAY = 24 * 60 * 60 * 1000;

function page(path = '/', headers: Record<string, string> = {}) {
  return new Request(SITE + path, { headers: { 'sec-fetch-dest': 'document', accept: 'text/html', ...headers } });
}

function login(password: string, path = '/') {
  return new Request(SITE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-dest': 'document' },
    body: new URLSearchParams({ username: 'Longbox', [PASSWORD_FIELD]: password }).toString(),
  });
}

async function signIn(): Promise<string> {
  const res = await gate(login(PASSWORD), { password: PASSWORD, now: NOW });
  const set = res!.headers.get('set-cookie')!;
  return set.split(';')[0];
}

describe('password lock', () => {
  it('stays out of the way until a password is configured', async () => {
    expect(await gate(page('/'), { password: undefined })).toBeNull();
    expect(await gate(page('/api/comicvine?kind=search'), { password: '' })).toBeNull();
    const status = await gate(page('/__longbox/status'), { password: undefined });
    expect(await status!.json()).toEqual({ enabled: false, unlocked: true, expires: null });
  });

  it('shows the lock screen for pages and refuses everything else', async () => {
    const res = (await gate(page('/'), { password: PASSWORD, now: NOW }))!;
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("form-action 'self'");
    const html = await res.text();
    expect(html).toContain(`name="${PASSWORD_FIELD}"`);
    expect(html).toContain('<form method="post">');
    expect(html).not.toContain('<script');

    const other = (await gate(new Request(`${SITE}/data/thing.json`, { headers: { 'sec-fetch-dest': 'empty' } }), { password: PASSWORD, now: NOW }))!;
    expect(other.status).toBe(401);
    expect(await other.text()).toBe('Locked');
    const index = (await gate(page('/index.html'), { password: PASSWORD, now: NOW }))!;
    expect(index.status).toBe(401);

    const api = (await gate(new Request(`${SITE}/api/comicvine?kind=search&q=saga`), { password: PASSWORD, now: NOW }))!;
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: 'locked' });
  });

  it('shows the lock screen for a page load the service worker passes on', async () => {
    // What Chrome sends when the service worker fetches a navigation for the page.
    const forwarded = new Request(`${SITE}/`, { headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'navigate', accept: 'text/html,*/*;q=0.8' } });
    const res = (await gate(forwarded, { password: PASSWORD, now: NOW }))!;
    expect(res.status).toBe(401);
    expect(await res.text()).toContain(`name="${PASSWORD_FIELD}"`);

    const script = new Request(`${SITE}/data/thing.json`, { headers: { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', accept: '*/*' } });
    expect(await (await gate(script, { password: PASSWORD, now: NOW }))!.text()).toBe('Locked');
  });

  it('lets the service worker and the app code through so an old offline copy can update', async () => {
    for (const path of ['/sw.js', '/sw-upgrade.js', '/workbox-377689fb.js', '/registerSW.js', '/assets/index-abc.js', '/assets/unrar-De7VYsPt.wasm', '/fonts/zilla-slab-600.woff2', '/manifest.webmanifest', '/icon-192.png', '/favicon.svg']) {
      expect(await gate(new Request(SITE + path, { headers: { 'sec-fetch-dest': 'script' } }), { password: PASSWORD, now: NOW }), path).toBeNull();
    }
    for (const path of ['/', '/index.html', '/assets', '/sw.js.map.html', '/api/comicvine']) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });

  it('rejects a wrong password without setting a cookie', async () => {
    const res = (await gate(login('hunter2'), { password: PASSWORD, now: NOW, failureDelayMs: 0 }))!;
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toContain('didn&rsquo;t work');
  });

  it('signs in, returns to the same page and remembers the device', async () => {
    const res = (await gate(login(PASSWORD, '/?code=abc&state=xyz'), { password: PASSWORD, now: NOW }))!;
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/?code=abc&state=xyz');
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(new RegExp(`^${SESSION_COOKIE}=v1\\.\\d+\\.[\\w-]{43};`));
    for (const attr of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/', 'Max-Age=7776000']) expect(set).toContain(attr);

    const cookie = set.split(';')[0];
    expect(await gate(page('/', { cookie }), { password: PASSWORD, now: NOW + DAY })).toBeNull();
    expect(await gate(new Request(`${SITE}/api/comicvine`, { headers: { cookie: `other=1; ${cookie}` } }), { password: PASSWORD, now: NOW })).toBeNull();
    const status = await gate(page('/__longbox/status', { cookie }), { password: PASSWORD, now: NOW });
    const body = await status!.json();
    expect(body.enabled).toBe(true);
    expect(body.unlocked).toBe(true);
    expect(body.expires).toBe(NOW + 90 * DAY);
  });

  it('expires sessions, rejects tampering and forgets everyone when the password changes', async () => {
    const cookie = await signIn();
    expect((await gate(page('/', { cookie }), { password: PASSWORD, now: NOW + 91 * DAY }))!.status).toBe(401);
    expect((await gate(page('/', { cookie }), { password: 'a new password', now: NOW }))!.status).toBe(401);

    const token = cookie.split('=')[1];
    const [v, exp, sig] = token.split('.');
    const longer = `${v}.${Number(exp) + 999999}.${sig}`;
    expect(await verifySession(longer, PASSWORD, NOW)).toBeNull();
    const flipped = `${v}.${exp}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    expect(await verifySession(flipped, PASSWORD, NOW)).toBeNull();
    expect(await verifySession('garbage', PASSWORD, NOW)).toBeNull();
    expect(await verifySession(await createSession(PASSWORD, NOW), PASSWORD, NOW)).toBe(NOW / 1000 + 90 * 24 * 3600);
  });

  it('locks a device on request, with a POST only, and drops the cached site', async () => {
    const cookie = await signIn();
    const res = (await gate(new Request(`${SITE}/__longbox/lock`, { method: 'POST', headers: { cookie } }), { password: PASSWORD, now: NOW }))!;
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    expect(res.headers.get('set-cookie')).toContain(`${SESSION_COOKIE}=; Path=/; Max-Age=0`);
    expect(res.headers.get('clear-site-data')).toBe('"cache"');
    // A link from another site can't do it.
    const viaLink = (await gate(page('/__longbox/lock', { cookie }), { password: PASSWORD, now: NOW }))!;
    expect(viaLink.status).toBe(405);
    expect(viaLink.headers.get('set-cookie')).toBeNull();
  });

  it('signs every device out when the epoch changes', async () => {
    const token = await createSession(PASSWORD, NOW, undefined, 'one');
    expect(await verifySession(token, PASSWORD, NOW, undefined, 'one')).not.toBeNull();
    expect(await verifySession(token, PASSWORD, NOW, undefined, 'two')).toBeNull();
    expect(await verifySession(token, PASSWORD, NOW)).toBeNull();
  });

  it('never redirects off-site after signing in', () => {
    expect(returnPath(new URL(`${SITE}//evil.example/path?x=1`))).toBe('/evil.example/path?x=1');
    expect(returnPath(new URL(`${SITE}/\\evil.example`))).toBe('/evil.example');
    expect(returnPath(new URL(`${SITE}/`))).toBe('/');
  });

  it('compares passwords and parses cookies carefully', async () => {
    expect(await passwordMatches('', '')).toBe(false);
    expect(await passwordMatches(PASSWORD, PASSWORD)).toBe(true);
    expect(await passwordMatches(PASSWORD + ' ', PASSWORD)).toBe(false);
    expect(readCookie('a=1; longbox_session=v1.2.x; b=2', SESSION_COOKIE)).toBe('v1.2.x');
    expect(readCookie('xlongbox_session=nope', SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(null, SESSION_COOKIE)).toBeUndefined();
  });
});

describe('middleware entry', () => {
  const saved = process.env.LONGBOX_PASSWORD;
  afterEach(() => {
    if (saved === undefined) delete process.env.LONGBOX_PASSWORD;
    else process.env.LONGBOX_PASSWORD = saved;
  });

  it('passes requests through when no password is set', async () => {
    delete process.env.LONGBOX_PASSWORD;
    const res = await middleware(page('/'));
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('locks when the environment variable is set', async () => {
    process.env.LONGBOX_PASSWORD = PASSWORD;
    const res = await middleware(page('/'));
    expect(res.status).toBe(401);
  });
});

describe('password lock: a secret of its own and slower guessing (H1)', () => {
  const SECRET = 'a7Q2-long-random-secret-value-for-tests';

  function loginFrom(addr: string, password: string) {
    const req = login(password);
    req.headers.set('x-real-ip', addr);
    return req;
  }

  it('signs sign-ins with LONGBOX_LOCK_SECRET once it is set, so old password-signed cookies stop working', async () => {
    const res = (await gate(login(PASSWORD), { password: PASSWORD, secret: SECRET, now: NOW }))!;
    const token = res.headers.get('set-cookie')!.split(';')[0].split('=')[1];
    expect(await verifySession(token, PASSWORD, NOW, SECRET)).not.toBeNull();
    // Signed with the password-derived key (before the secret was added): no longer valid.
    const old = await createSession(PASSWORD, NOW);
    expect(await verifySession(old, PASSWORD, NOW, SECRET)).toBeNull();
    const withOld = page('/', { cookie: `${SESSION_COOKIE}=${old}` });
    expect((await gate(withOld, { password: PASSWORD, secret: SECRET, now: NOW }))?.status).toBe(401);
    const withNew = page('/', { cookie: `${SESSION_COOKIE}=${token}` });
    expect(await gate(withNew, { password: PASSWORD, secret: SECRET, now: NOW })).toBeNull();
  });

  it(`turns an address away after ${FAILURE_LIMIT} wrong passwords in ten minutes, and not other addresses`, async () => {
    for (let i = 0; i < FAILURE_LIMIT; i++) {
      expect((await gate(loginFrom('203.0.113.9', 'guess'), { password: PASSWORD, now: NOW, failureDelayMs: 0 }))!.status).toBe(401);
    }
    const blocked = (await gate(loginFrom('203.0.113.9', PASSWORD), { password: PASSWORD, now: NOW, failureDelayMs: 0 }))!;
    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain('Too many wrong passwords');
    // Someone else, elsewhere, signs in as usual.
    expect((await gate(loginFrom('198.51.100.4', PASSWORD), { password: PASSWORD, now: NOW, failureDelayMs: 0 }))!.status).toBe(303);
    // Ten minutes later the first address may try again.
    const later = NOW + FAILURE_WINDOW_MS + 1000;
    expect((await gate(loginFrom('203.0.113.9', PASSWORD), { password: PASSWORD, now: later, failureDelayMs: 0 }))!.status).toBe(303);
  });
});

describe('password lock: guesses sent all at once', () => {
  it(`counts each one before checking it, so a burst can't get past ${FAILURE_LIMIT}`, async () => {
    const burst = Array.from({ length: FAILURE_LIMIT * 3 }, () => {
      const req = login('guess');
      req.headers.set('x-real-ip', '203.0.113.50');
      return gate(req, { password: PASSWORD, now: NOW, failureDelayMs: 0 });
    });
    const statuses = (await Promise.all(burst)).map((r) => r!.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(FAILURE_LIMIT);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });
});
