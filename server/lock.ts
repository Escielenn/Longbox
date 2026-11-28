/**
 * Optional password lock for the whole site, enforced by Vercel Routing
 * Middleware (see /middleware.ts). The password lives in the LONGBOX_PASSWORD
 * environment variable; while it isn't set, the site stays open.
 *
 * Signing in sets an HttpOnly cookie holding an expiry time plus an HMAC of
 * it. The HMAC key comes from LONGBOX_LOCK_SECRET, a random value of its own,
 * when that's set (it should be: a warning is logged without it); before then
 * it's derived from the password with PBKDF2, slowly, so a copied cookie
 * doesn't let anyone test passwords quickly. Changing the secret, the
 * password, or LONGBOX_LOCK_EPOCH (any value) signs every device out.
 *
 * Wrong passwords slow down: each one from the same address waits longer, and
 * after 15 in ten minutes that address is turned away until the ten minutes
 * are up. An attempt is counted before the password is checked, so a burst
 * sent all at once can't slip past. Counted on each server instance (they stay
 * warm between requests), so it holds back steady guessing; a Vercel Firewall
 * rate-limit rule on POSTs adds a hard limit across instances.
 *
 * Locking a device is a POST (so another site can't do it with a link) and
 * tells the browser to drop its cached copy of the site.
 */
import { lockPage } from './lockPage.js';

export const SESSION_COOKIE = 'longbox_session';
export const SESSION_DAYS = 90;
/** Shorter than this and a warning is logged: a short password can be guessed. */
export const MIN_PASSWORD_LENGTH = 12;
const PBKDF2_ITERATIONS = 210_000;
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

/** Keys derived from a password, kept so the slow derivation runs once per instance. */
const derived = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

async function passwordKey(password: string): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('longbox-session-v2'), iterations: PBKDF2_ITERATIONS }, base, 256);
  return new Uint8Array(bits);
}

/** The cookie-signing key: the secret when there is one, else derived (slowly) from the password. */
async function signingKey(password: string, secret?: string): Promise<Uint8Array<ArrayBuffer>> {
  if (secret) return sha256(`longbox-session-secret-v1:${secret}`);
  let key = derived.get(password);
  if (!key) {
    if (derived.size > 4) derived.clear();
    key = passwordKey(password);
    derived.set(password, key);
  }
  return key;
}

/** What's signed: the token's payload, and the epoch when one is set (changing it signs everyone out). */
async function signature(password: string, payload: string, secret?: string, epoch?: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', await signingKey(password, secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const data = epoch ? `${payload}|epoch:${epoch}` : payload;
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data))));
}

function sameString(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** A session token that expires SESSION_DAYS from `now`. */
export async function createSession(password: string, now: number, secret?: string, epoch?: string): Promise<string> {
  const payload = `v1.${Math.floor(now / 1000) + SESSION_SECONDS}`;
  return `${payload}.${await signature(password, payload, secret, epoch)}`;
}

/** The token's expiry (seconds since the epoch) if it is genuine and current, else null. */
export async function verifySession(token: string | undefined, password: string, now: number, secret?: string, epoch?: string): Promise<number | null> {
  const m = token ? /^v1\.(\d{9,12})\.([A-Za-z0-9_-]{43})$/.exec(token) : null;
  if (!m) return null;
  const expires = Number(m[1]);
  if (expires * 1000 <= now) return null;
  return sameString(await signature(password, `v1.${m[1]}`, secret, epoch), m[2]) ? expires : null;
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

function lockScreen(status: number, failed: boolean, tooMany = false): Response {
  return new Response(lockPage({ failed, days: SESSION_DAYS, field: PASSWORD_FIELD, tooMany }), {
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

export const FAILURE_WINDOW_MS = 10 * 60 * 1000;
export const FAILURE_LIMIT = 15;
/** Addresses remembered at most; past this the oldest are forgotten first. */
const FAILURE_CAP = 5000;
/** Wrong passwords by address in the current window, on this instance. */
const failures = new Map<string, { count: number; since: number }>();

/** Forget every counted failure (tests). */
export function resetFailures(): void {
  failures.clear();
}

function clientAddress(request: Request): string {
  const addr = request.headers.get('x-real-ip')?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  // An IPv6 caller usually has a whole /64 to themselves: count it as one.
  return addr.includes(':') ? addr.split(':').slice(0, 4).join(':') + '::/64' : addr;
}

function failuresFor(addr: string, now: number): { count: number; since: number } | undefined {
  const rec = failures.get(addr);
  if (rec && now - rec.since >= FAILURE_WINDOW_MS) {
    failures.delete(addr);
    return undefined;
  }
  return rec;
}

function noteFailure(addr: string, now: number): number {
  const rec = failuresFor(addr, now) ?? { count: 0, since: now };
  rec.count++;
  failures.delete(addr); // re-inserted, so the Map stays oldest first
  failures.set(addr, rec);
  while (failures.size > FAILURE_CAP) failures.delete(failures.keys().next().value!);
  return rec.count;
}

/** Take back an attempt counted ahead of a password that turned out right. */
function unnoteFailure(addr: string): void {
  failures.delete(addr);
}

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
  /** LONGBOX_LOCK_SECRET: signs the session cookie instead of a key derived from the password. */
  secret?: string;
  now?: number;
  /** Pause after a wrong password, to slow down guessing; longer for each one in a row. */
  failureDelayMs?: number;
  /** LONGBOX_LOCK_EPOCH: any value; changing it signs every device out without changing the password. */
  epoch?: string;
}

let warned = false;
function warnOnce(password: string, secret: string | undefined) {
  if (warned) return;
  warned = true;
  if (!secret) console.warn('longbox lock: LONGBOX_LOCK_SECRET is not set; set it to a long random value so sign-ins are signed with a key of their own.');
  if (password.length < MIN_PASSWORD_LENGTH) console.warn(`longbox lock: LONGBOX_PASSWORD is shorter than ${MIN_PASSWORD_LENGTH} characters, which makes it easier to guess.`);
}

/** Returns the response to send instead of the page, or null to let the request through. */
export async function gate(request: Request, { password, secret, now = Date.now(), failureDelayMs = 700, epoch }: GateOptions): Promise<Response | null> {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  secret = secret?.trim() || undefined;
  epoch = epoch?.trim() || undefined;
  if (password) warnOnce(password, secret);
  const session = () => verifySession(readCookie(request.headers.get('cookie'), SESSION_COOKIE), password!, now, secret, epoch);

  if (url.pathname === `${LOCK_PATH}/status`) {
    const expires = password ? await session() : null;
    return json({ enabled: !!password, unlocked: !password || expires !== null, expires: expires ? expires * 1000 : null }, 200);
  }
  if (!password || isPublicPath(url.pathname)) return null;

  if (url.pathname === `${LOCK_PATH}/lock`) {
    // A POST only, so another site can't lock you out with a link; the browser drops its cached copy of the site too.
    if (request.method !== 'POST') return new Response('Use the Lock this device button in Settings.', { status: 405, headers: { ...NO_STORE, Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' } });
    return new Response(null, { status: 303, headers: { ...NO_STORE, Location: '/', 'Set-Cookie': cookie('', 0, secure), 'Clear-Site-Data': '"cache"' } });
  }

  const type = request.headers.get('content-type') ?? '';
  if (request.method === 'POST' && type.startsWith('application/x-www-form-urlencoded')) {
    const form = new URLSearchParams(await request.text());
    if (form.has(PASSWORD_FIELD)) {
      const addr = clientAddress(request);
      // Too many wrong ones from here lately: not even checked until the window is up.
      if ((failuresFor(addr, now)?.count ?? 0) >= FAILURE_LIMIT) return lockScreen(429, true, true);
      // Counted before the check, so many sent at once can't all get past the limit.
      const count = noteFailure(addr, now);
      if (await passwordMatches(form.get(PASSWORD_FIELD) ?? '', password)) {
        unnoteFailure(addr);
        const token = await createSession(password, now, secret, epoch);
        return new Response(null, {
          status: 303,
          headers: { ...NO_STORE, Location: returnPath(url), 'Set-Cookie': cookie(token, SESSION_SECONDS, secure) },
        });
      }
      if (failureDelayMs > 0) await wait(failureDelayMs * Math.min(count, 6));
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
