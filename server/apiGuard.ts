/**
 * Guards for the public API proxies (api/comicvine.ts, api/metron.ts).
 *
 * The proxies forward a caller's own ComicVine key or Metron sign-in, so with
 * the site's password lock off they're reachable by anyone. These checks keep
 * them from being an open relay: other websites' pages can't call them (the
 * browser's Sec-Fetch-Site / Origin say where a request came from), each
 * address gets a limited number of lookups a minute, and an address that keeps
 * sending keys or passwords that don't work is turned away for a while, so the
 * proxy can't be used to test stolen ones.
 *
 * The counts live in memory on each server instance, so they're a brake, not
 * a wall: for a hard limit, add a Vercel Firewall rate-limit rule on /api/*,
 * or set LONGBOX_PASSWORD so the lock covers the API too.
 */

export interface Limit {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

/** Counts per key in a fixed window, holding at most `cap` keys (the oldest go first). */
export class WindowCounter {
  private readonly counts = new Map<string, { count: number; since: number }>();
  constructor(
    private readonly limit: Limit,
    private readonly cap = 10_000,
  ) {}

  /** How many this key has used in the current window. */
  used(key: string, now: number): number {
    const rec = this.counts.get(key);
    if (!rec) return 0;
    if (now - rec.since >= this.limit.windowMs) {
      this.counts.delete(key);
      return 0;
    }
    return rec.count;
  }

  /** Over the limit already? */
  full(key: string, now: number): boolean {
    return this.used(key, now) >= this.limit.max;
  }

  /** Count one more; returns the new count. */
  add(key: string, now: number): number {
    const count = this.used(key, now) + 1;
    const since = count === 1 ? now : this.counts.get(key)!.since;
    this.counts.delete(key); // re-insert so the Map's order is oldest first
    this.counts.set(key, { count, since });
    while (this.counts.size > this.cap) this.counts.delete(this.counts.keys().next().value!);
    return count;
  }

  clear(): void {
    this.counts.clear();
  }
}

/** The caller's address as Vercel reports it. */
export function clientAddress(request: Request): string {
  const addr = request.headers.get('x-real-ip')?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  // An IPv6 caller usually has a whole /64 to themselves: count it as one.
  if (addr.includes(':')) return addr.split(':').slice(0, 4).join(':') + '::/64';
  return addr;
}

/** A request another website's page made (browsers say so); only Longbox's own pages may use the proxies. */
export function crossSite(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = request.headers.get('origin');
  return !!origin && origin !== new URL(request.url).origin;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export interface Guard {
  /** A response to send instead of doing the lookup, or null to go ahead (the request is counted). */
  check(request: Request, now?: number): Response | null;
  /** The upstream turned down the caller's key or sign-in: count it against their address. */
  badCredentials(request: Request, now?: number): void;
  reset(): void;
}

export function makeGuard(service: string, requests: Limit, credentials: Limit): Guard {
  const calls = new WindowCounter(requests);
  const bad = new WindowCounter(credentials);
  return {
    check(request, now = Date.now()) {
      if (crossSite(request)) return json({ error: `Only Longbox itself can use its ${service} lookups.` }, 403);
      const addr = clientAddress(request);
      if (bad.full(addr, now)) return json({ error: `Too many ${service} sign-ins that didn’t work from here. Check your details in Settings and try again later.` }, 429);
      if (calls.full(addr, now)) return json({ error: `Too many ${service} lookups at once. Try again in a minute.` }, 429);
      calls.add(addr, now);
      return null;
    },
    badCredentials(request, now = Date.now()) {
      bad.add(clientAddress(request), now);
    },
    reset() {
      calls.clear();
      bad.clear();
    },
  };
}
