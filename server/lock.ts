/**
 * Optional password lock for the whole site, enforced by Vercel Routing
 * Middleware (see /middleware.ts). The password lives in the LONGBOX_PASSWORD
 * environment variable; while it isn't set, the site stays open.
 *
 * Signing in sets an HttpOnly cookie holding an expiry time plus an HMAC of
 * it. The HMAC key is derived from the password, so changing the password
 * signs every device out.
 */
import { lockPage } from './lockPage.js';

export const SESSION_COOKIE = 'longbox_session';
export const SESSION_DAYS = 180;
export const LOCK_PATH = '/__longbox';
export const PASSWORD_FIELD = 'longbox-password';

const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;
const encoder = new TextEncoder();

async function sha256(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signature(password: string, payload: string): Promise<string> {
  const raw = await sha256(`longbox-session-v1:${password}`);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload))));
}

function sameString(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** A session token that expires SESSION_DAYS from `now`. */
export async function createSession(password: string, now: number): Promise<string> {
  const payload = `v1.${Math.floor(now / 1000) + SESSION_SECONDS}`;
  return `${payload}.${await signature(password, payload)}`;
}

/** The token's expiry (seconds since the epoch) if it is genuine and current, else null. */
export async function verifySession(token: string | undefined, password: string, now: number): Promise<number | null> {
  const m = token ? /^v1\.(\d{9,12})\.([A-Za-z0-9_-]{43})$/.exec(token) : null;
  if (!m) return null;
  const expires = Number(m[1]);
  if (expires * 1000 <= now) return null;
  return sameString(await signature(password, `v1.${m[1]}`), m[2]) ? expires : null;
}

/** Compares digests rather than the strings, so timing says nothing about the password. */
export async function passwordMatches(attempt: string, password: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(attempt), sha256(password)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0 && attempt.length > 0;
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

function cookie(value: string, maxAge: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** Where to send someone after they sign in: the same page, never another site. */
export function returnPath(url: URL): string {
  return '/' + url.pathname.replace(/^[/\\]+/, '') + url.search;
}

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, 'Content-Type': 'application/json' } });
}

function lockScreen(status: number, failed: boolean): Response {
  return new Response(lockPage({ failed, days: SESSION_DAYS, field: PASSWORD_FIELD }), {
    status,
    headers: {
      ...NO_STORE,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Files anyone may fetch without the password: the app's code and styles,
 * the service worker that keeps it up to date, fonts, icons and the install
 * manifest. None of them hold anything personal, and the service worker has
 * to be able to update itself (and pre-cache the code) before you've typed
 * the password, or an old offline copy would keep running forever. Pages and
 * the ComicVine proxy stay locked.
 */
const PUBLIC = /^\/(?:assets\/|fonts\/|sw\.js$|sw-upgrade\.js$|workbox-[\w-]+\.js$|registerSW\.js$|favicon\.svg$|icon-[\w-]+\.png$|apple-touch-icon\.png$|manifest\.webmanifest$|robots\.txt$)/;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC.test(pathname);
}

export interface GateOptions {
  password: string | undefined;
  now?: number;
  /** Pause after a wrong password, to slow down guessing. */
  failureDelayMs?: number;
}

/** Returns the response to send instead of the page, or null to let the request through. */
export async function gate(request: Request, { password, now = Date.now(), failureDelayMs = 700 }: GateOptions): Promise<Response | null> {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  const session = () => verifySession(readCookie(request.headers.get('cookie'), SESSION_COOKIE), password!, now);

  if (url.pathname === `${LOCK_PATH}/status`) {
    const expires = password ? await session() : null;
    return json({ enabled: !!password, unlocked: !password || expires !== null, expires: expires ? expires * 1000 : null }, 200);
  }
  if (!password || isPublicPath(url.pathname)) return null;

  if (url.pathname === `${LOCK_PATH}/lock`) {
    return new Response(null, { status: 303, headers: { ...NO_STORE, Location: '/', 'Set-Cookie': cookie('', 0, secure) } });
  }

  const type = request.headers.get('content-type') ?? '';
  if (request.method === 'POST' && type.startsWith('application/x-www-form-urlencoded')) {
    const form = new URLSearchParams(await request.text());
    if (form.has(PASSWORD_FIELD)) {
      if (await passwordMatches(form.get(PASSWORD_FIELD) ?? '', password)) {
        const token = await createSession(password, now);
        return new Response(null, {
          status: 303,
          headers: { ...NO_STORE, Location: returnPath(url), 'Set-Cookie': cookie(token, SESSION_SECONDS, secure) },
        });
      }
      if (failureDelayMs > 0) await wait(failureDelayMs);
      return lockScreen(401, true);
    }
  }

  if ((await session()) !== null) return null;

  if (url.pathname.startsWith('/api/')) return json({ error: 'locked' }, 401);
  // A page load. When the service worker passes one on, Chrome sends
  // Sec-Fetch-Dest "empty" but keeps Sec-Fetch-Mode "navigate".
  const dest = request.headers.get('sec-fetch-dest');
  const accept = request.headers.get('accept') ?? '';
  const isPage = dest === 'document' || request.headers.get('sec-fetch-mode') === 'navigate' || (!dest && (accept.includes('text/html') || url.pathname === '/'));
  if (isPage) return lockScreen(401, false);
  return new Response('Locked', { status: 401, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
}
