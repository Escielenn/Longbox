/**
 * Vercel Function: a narrow proxy to the Metron API (metron.cloud).
 *
 * Metron is a free, community-run comics database with credits for every
 * issue, and it notes each record's ComicVine id, so it lines up with series
 * already matched on ComicVine. Longbox uses it for who worked on each issue.
 *
 * The caller sends their own Metron sign-in as HTTP Basic credentials in the
 * `x-metron-auth` header (base64 "username:password"); nothing is stored
 * server-side. Only these read-only lookups are allowed: a series by its
 * ComicVine id, a series' issues (a page at a time), and one issue.
 */

import { makeGuard } from '../server/apiGuard.js';

const BASE = 'https://metron.cloud/api';
/** Lookups per address a minute (Metron allows each account 20), and sign-ins Metron turns down per address in 10 minutes. */
export const guard = makeGuard('Metron', { max: 40, windowMs: 60_000 }, { max: 5, windowMs: 10 * 60_000 });
const TIMEOUT_MS = 15_000;
const UA = 'Longbox/1.0 (personal comic library; https://github.com/Escielenn/longbox)';

function json(body: unknown, status = 200, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

export async function GET(request: Request): Promise<Response> {
  const refused = guard.check(request);
  if (refused) return refused;
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const auth = (request.headers.get('x-metron-auth') ?? '').trim();
  // base64 of "user:password", within reason.
  if (!/^[A-Za-z0-9+/]{4,400}={0,2}$/.test(auth)) return json({ error: 'Add your Metron username and password in Longbox settings.' }, 400);

  let target: URL;
  if (kind === 'seriesByCv') {
    const cv = url.searchParams.get('cv') ?? '';
    if (!/^\d{1,9}$/.test(cv)) return json({ error: 'Missing or invalid ComicVine id.' }, 400);
    target = new URL(`${BASE}/series/`);
    target.searchParams.set('cv_id', cv);
  } else if (kind === 'issues') {
    const series = url.searchParams.get('series') ?? '';
    const page = url.searchParams.get('page') ?? '1';
    if (!/^\d{1,9}$/.test(series) || !/^\d{1,3}$/.test(page)) return json({ error: 'Missing or invalid series.' }, 400);
    target = new URL(`${BASE}/issue/`);
    target.searchParams.set('series_id', series);
    target.searchParams.set('page', page);
  } else if (kind === 'issue') {
    const id = url.searchParams.get('id') ?? '';
    if (!/^\d{1,9}$/.test(id)) return json({ error: 'Missing or invalid id.' }, 400);
    target = new URL(`${BASE}/issue/${id}/`);
  } else {
    return json({ error: 'Unknown lookup.' }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    res = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'application/json', Authorization: `Basic ${auth}` }, signal: controller.signal });
    text = await res.text();
  } catch {
    if (controller.signal.aborted) return json({ error: 'Metron took too long to answer. Try again in a moment.' }, 504);
    return json({ error: 'Metron could not be reached.' }, 502);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) {
    guard.badCredentials(request);
    return json({ error: 'Metron didn’t accept that username and password.' }, 401);
  }
  if (res.status === 429) return json({ error: 'Metron’s limit is used up for now (20 lookups a minute, 5,000 a day). Try again in a little while.' }, 429);
  if (res.status === 404) return json({ error: 'Metron has no record of that.' }, 404);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: `Metron answered with something unexpected (HTTP ${res.status}).` }, 502);
  }
  if (!res.ok) return json({ error: `Metron lookup failed (HTTP ${res.status}).` }, 502);
  // This browser may reuse the answer for a day; no shared cache keeps it.
  return json(body, 200, 'private, max-age=86400');
}
