/**
 * Vercel Function: a narrow proxy to the ComicVine API.
 *
 * ComicVine doesn't allow browser (CORS) requests, so Longbox asks through
 * here. The caller sends their own API key in the `x-comicvine-key` header;
 * nothing is stored server-side. Only these read-only lookups are allowed:
 * series search, one series (volume), one issue, a series' issues (with cover
 * images), issues by id, storyline (story arc) search, storylines by name from
 * ComicVine's list of them, one storyline, and the issues several series put
 * out between two dates (new issues for the series you follow).
 *
 * Answers are cached only in the asking browser (never on Vercel's shared
 * cache, where they'd be handed out by address to anyone), and a lookup that
 * ComicVine doesn't answer in 15 seconds is given up.
 */

import { makeGuard } from '../server/apiGuard.js';

const BASE = 'https://comicvine.gamespot.com/api';
/** Lookups per address a minute, and keys ComicVine turns down per address in 10 minutes. */
export const guard = makeGuard('ComicVine', { max: 120, windowMs: 60_000 }, { max: 5, windowMs: 10 * 60_000 });
const TIMEOUT_MS = 15_000;
const UA = 'Longbox/1.0 (personal comic library; https://github.com/Escielenn/longbox)';

// ComicVine's documentation calls a volume's credits character_credits and person_credits;
// its answers use characters and people (the self-test confirmed it with a real key in
// October 2026). Both are still asked for, in case that ever changes back.
const VOLUME_FIELDS =
  'id,name,start_year,publisher,count_of_issues,issues,people,person_credits,characters,character_credits,image,site_detail_url,deck,description';
const SEARCH_FIELDS = 'id,name,start_year,publisher,count_of_issues,image,site_detail_url,deck';
// person_credits is left out: asking for it with story_arc_credits has emptied the arcs before.
const ISSUE_FIELDS = 'id,issue_number,name,cover_date,deck,description,character_credits,team_credits,story_arc_credits,volume,site_detail_url';
const COVER_FIELDS = 'id,issue_number,image';
const ISSUE_LIST_FIELDS = 'id,issue_number,name,cover_date,store_date,volume,image';
const ARC_SEARCH_FIELDS = 'id,name,deck,publisher,image,site_detail_url,count_of_issue_appearances,first_appeared_in_issue';
const ARC_FIELDS = 'id,name,deck,description,publisher,image,site_detail_url,count_of_issue_appearances,first_appeared_in_issue,issues';

/**
 * Text for ComicVine's name filter, which treats commas, colons and bars as its
 * own punctuation: the longest stretch of the text without them.
 */
function nameFilter(text: string): string {
  return text
    .slice(0, 120)
    .split(/[,:|]/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .reduce((best, part) => (part.length > best.length ? part : best), '');
}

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
  const key = (request.headers.get('x-comicvine-key') ?? '').trim();
  if (!/^[0-9a-f]{40}$/i.test(key)) return json({ error: 'Add a valid ComicVine API key in Longbox settings.' }, 400);

  let target: URL;
  if (kind === 'search' || kind === 'arcs') {
    const query = (url.searchParams.get('query') ?? '').trim().slice(0, 120);
    if (!query) return json({ error: 'Missing search text.' }, 400);
    target = new URL(`${BASE}/search/`);
    target.searchParams.set('query', query);
    target.searchParams.set('resources', kind === 'arcs' ? 'story_arc' : 'volume');
    target.searchParams.set('limit', '20');
    target.searchParams.set('field_list', kind === 'arcs' ? ARC_SEARCH_FIELDS : SEARCH_FIELDS);
  } else if (kind === 'arcsByName') {
    // Storylines whose names contain the text, from ComicVine's list of them: what Longbox
    // falls back on when its search finds no storylines for a name it has.
    const query = nameFilter(url.searchParams.get('query') ?? '');
    if (!query) return json({ error: 'Missing search text.' }, 400);
    target = new URL(`${BASE}/story_arcs/`);
    target.searchParams.set('filter', `name:${query}`);
    target.searchParams.set('limit', '50');
    target.searchParams.set('field_list', ARC_SEARCH_FIELDS);
  } else if (kind === 'volume' || kind === 'issue' || kind === 'arc') {
    const id = url.searchParams.get('id') ?? '';
    if (!/^\d{1,9}$/.test(id)) return json({ error: 'Missing or invalid id.' }, 400);
    const path = kind === 'volume' ? `volume/4050-${id}` : kind === 'issue' ? `issue/4000-${id}` : `story_arc/4045-${id}`;
    target = new URL(`${BASE}/${path}/`);
    target.searchParams.set('field_list', kind === 'volume' ? VOLUME_FIELDS : kind === 'issue' ? ISSUE_FIELDS : ARC_FIELDS);
  } else if (kind === 'issues') {
    const ids = url.searchParams.get('ids');
    target = new URL(`${BASE}/issues/`);
    target.searchParams.set('limit', '100');
    if (ids != null) {
      // Up to 100 issues by id (a storyline's issues), with their series, number and date.
      if (!/^\d{1,9}(\|\d{1,9}){0,99}$/.test(ids)) return json({ error: 'Missing or invalid issue ids.' }, 400);
      target.searchParams.set('filter', `id:${ids}`);
      target.searchParams.set('field_list', ISSUE_LIST_FIELDS);
    } else {
      // A run's issues with their cover images, 100 at a time.
      const volume = url.searchParams.get('volume') ?? '';
      const offset = url.searchParams.get('offset') ?? '0';
      if (!/^\d{1,9}$/.test(volume) || !/^\d{1,5}$/.test(offset)) return json({ error: 'Missing or invalid volume.' }, 400);
      target.searchParams.set('filter', `volume:${volume}`);
      target.searchParams.set('field_list', COVER_FIELDS);
      target.searchParams.set('offset', offset);
    }
  } else if (kind === 'released') {
    // Issues of up to 100 series that went on sale between two dates, newest first.
    const volumes = url.searchParams.get('volumes') ?? '';
    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!/^\d{1,9}(\|\d{1,9}){0,99}$/.test(volumes)) return json({ error: 'Missing or invalid series ids.' }, 400);
    if (!day.test(from) || !day.test(to) || from > to) return json({ error: 'Missing or invalid dates.' }, 400);
    target = new URL(`${BASE}/issues/`);
    target.searchParams.set('filter', `volume:${volumes},store_date:${from}|${to}`);
    target.searchParams.set('sort', 'store_date:desc');
    target.searchParams.set('limit', '100');
    target.searchParams.set('field_list', ISSUE_LIST_FIELDS);
  } else {
    return json({ error: 'Unknown lookup.' }, 400);
  }
  target.searchParams.set('api_key', key);
  target.searchParams.set('format', 'json');

  // The whole exchange, answer included, gets TIMEOUT_MS.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    res = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: controller.signal });
    text = await res.text();
  } catch {
    if (controller.signal.aborted) return json({ error: 'ComicVine took too long to answer. Try again in a moment.' }, 504);
    return json({ error: 'ComicVine could not be reached.' }, 502);
  } finally {
    clearTimeout(timer);
  }
  let body: { status_code?: number; error?: string } & Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: `ComicVine answered with something unexpected (HTTP ${res.status}).` }, 502);
  }
  if (body.status_code !== 1) {
    const status = body.status_code === 100 ? 401 : body.status_code === 107 ? 429 : 502;
    if (status === 401) guard.badCredentials(request);
    return json({ error: body.error || 'ComicVine reported an error.' }, status);
  }
  // This browser may reuse the answer for a day; no shared cache keeps it.
  return json(body, 200, 'private, max-age=86400');
}
