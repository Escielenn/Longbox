/**
 * Vercel Function: a narrow proxy to the ComicVine API.
 *
 * ComicVine doesn't allow browser (CORS) requests, so Longbox asks through
 * here. The caller sends their own API key in the `x-comicvine-key` header;
 * nothing is stored server-side. Only four read-only lookups are allowed:
 * search, volume, issue, and the issues (with cover images) of one volume.
 */

const BASE = 'https://comicvine.gamespot.com/api';
const UA = 'Longbox/1.0 (personal comic library; https://github.com/Escielenn/longbox)';

const VOLUME_FIELDS = 'id,name,start_year,publisher,count_of_issues,issues,people,image,site_detail_url,deck';
const SEARCH_FIELDS = 'id,name,start_year,publisher,count_of_issues,image,site_detail_url,deck';
const ISSUE_FIELDS = 'id,issue_number,name,cover_date,person_credits,story_arc_credits,volume';
const COVER_FIELDS = 'id,issue_number,image';

function json(body: unknown, status = 200, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const key = (request.headers.get('x-comicvine-key') ?? '').trim();
  if (!/^[0-9a-f]{40}$/i.test(key)) return json({ error: 'Add a valid ComicVine API key in Longbox settings.' }, 400);

  let target: URL;
  if (kind === 'search') {
    const query = (url.searchParams.get('query') ?? '').trim().slice(0, 120);
    if (!query) return json({ error: 'Missing search text.' }, 400);
    target = new URL(`${BASE}/search/`);
    target.searchParams.set('query', query);
    target.searchParams.set('resources', 'volume');
    target.searchParams.set('limit', '20');
    target.searchParams.set('field_list', SEARCH_FIELDS);
  } else if (kind === 'volume' || kind === 'issue') {
    const id = url.searchParams.get('id') ?? '';
    if (!/^\d{1,9}$/.test(id)) return json({ error: 'Missing or invalid id.' }, 400);
    target = new URL(kind === 'volume' ? `${BASE}/volume/4050-${id}/` : `${BASE}/issue/4000-${id}/`);
    target.searchParams.set('field_list', kind === 'volume' ? VOLUME_FIELDS : ISSUE_FIELDS);
  } else if (kind === 'issues') {
    // A run's issues with their cover images, 100 at a time.
    const volume = url.searchParams.get('volume') ?? '';
    const offset = url.searchParams.get('offset') ?? '0';
    if (!/^\d{1,9}$/.test(volume) || !/^\d{1,5}$/.test(offset)) return json({ error: 'Missing or invalid volume.' }, 400);
    target = new URL(`${BASE}/issues/`);
    target.searchParams.set('filter', `volume:${volume}`);
    target.searchParams.set('field_list', COVER_FIELDS);
    target.searchParams.set('limit', '100');
    target.searchParams.set('offset', offset);
  } else {
    return json({ error: 'Unknown lookup.' }, 400);
  }
  target.searchParams.set('api_key', key);
  target.searchParams.set('format', 'json');

  let res: Response;
  try {
    res = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  } catch {
    return json({ error: 'ComicVine could not be reached.' }, 502);
  }
  const text = await res.text();
  let body: { status_code?: number; error?: string } & Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: `ComicVine answered with something unexpected (HTTP ${res.status}).` }, 502);
  }
  if (body.status_code !== 1) {
    const status = body.status_code === 100 ? 401 : body.status_code === 107 ? 429 : 502;
    return json({ error: body.error || 'ComicVine reported an error.' }, status);
  }
  return json(body, 200, 'public, s-maxage=86400, stale-while-revalidate=604800');
}
