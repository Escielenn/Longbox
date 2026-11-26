/**
 * Credits for each issue from Metron (metron.cloud), a free, community-run
 * comics database. ComicVine names who worked on a series as a whole; Metron
 * names who worked on each issue, and notes each series' ComicVine id, so a
 * series matched on ComicVine finds its Metron counterpart in one lookup.
 *
 * Metron allows 20 lookups a minute and 5,000 a day for each account, so
 * lookups go one at a time, a little over three seconds apart. A series costs
 * one lookup to find, one per 100 issues to list, and one per issue you have.
 */
import type { CreatorRole, Creators } from './comicInfo';
import { issueKey } from './gaps';
import { normalizeIssueNumber } from './parseFilename';
import type { MetronCredits } from './types';

export interface MetronAccount {
  user: string;
  password: string;
}

/** 20 a minute is Metron's burst limit: a lookup every 3.1 seconds stays under it. */
export const METRON_GAP_MS = 3100;

export class MetronError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function authHeader(account: MetronAccount): string {
  const bytes = new TextEncoder().encode(`${account.user}:${account.password}`);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

let lastAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One lookup through Longbox's Metron proxy, spaced to stay under Metron's limit. */
async function call<T>(account: MetronAccount, params: Record<string, string>): Promise<T> {
  const wait = lastAt + METRON_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastAt = Date.now();
  let res: Response;
  try {
    res = await fetch(`/api/metron?${new URLSearchParams(params)}`, { headers: { 'x-metron-auth': authHeader(account) } });
  } catch {
    throw new MetronError('Couldn’t reach Metron. Check your connection.', 0);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    const message = res.status === 404 && !body.error ? 'Metron lookups need the deployed app (they run through a Vercel function).' : body.error || `Metron lookup failed (${res.status}).`;
    throw new MetronError(message, res.status);
  }
  return body as T;
}

interface Page<T> {
  count?: number;
  next?: string | null;
  results?: T[];
}

interface RawSeries {
  id: number;
  series?: string;
  name?: string;
}

interface RawIssueItem {
  id: number;
  number?: string | null;
}

interface RawCredit {
  creator?: string | null;
  role?: Array<{ name?: string | null }> | null;
}

interface RawIssue {
  id: number;
  number?: string | null;
  credits?: RawCredit[] | null;
  arcs?: Array<{ name?: string | null }> | null;
}

/**
 * Metron's role names, mapped onto the roles ComicInfo.xml (and Longbox)
 * know. "Artist" means pencils and inks; a cover's inker or colorist is
 * still a cover artist here. Roles Longbox has no place for (designer,
 * production, editor in chief) are left out.
 */
const ROLE_MAP: Record<string, CreatorRole[]> = {
  writer: ['writer'],
  script: ['writer'],
  story: ['writer'],
  plot: ['writer'],
  'writer & artist': ['writer', 'penciller', 'inker'],
  adapter: ['writer'],
  artist: ['penciller', 'inker'],
  penciller: ['penciller'],
  pencils: ['penciller'],
  breakdowns: ['penciller'],
  layouts: ['penciller'],
  inker: ['inker'],
  inks: ['inker'],
  finishes: ['inker'],
  embellisher: ['inker'],
  colorist: ['colorist'],
  colors: ['colorist'],
  'color separations': ['colorist'],
  'color flats': ['colorist'],
  letterer: ['letterer'],
  letters: ['letterer'],
  cover: ['coverArtist'],
  'cover artist': ['coverArtist'],
  'cover penciller': ['coverArtist'],
  'cover inker': ['coverArtist'],
  'cover colorist': ['coverArtist'],
  editor: ['editor'],
  'senior editor': ['editor'],
  'group editor': ['editor'],
  'consulting editor': ['editor'],
  'associate editor': ['editor'],
  'assistant editor': ['editor'],
  translator: ['translator'],
  translation: ['translator'],
};

/** Who did what on one issue, from Metron's credits, in Metron's order without repeats. */
export function creditsToCreators(credits: RawCredit[] | null | undefined): Creators {
  const out: Creators = {};
  for (const c of credits ?? []) {
    const name = c?.creator?.trim();
    if (!name) continue;
    for (const r of c.role ?? []) {
      for (const role of ROLE_MAP[(r?.name ?? '').trim().toLowerCase()] ?? []) {
        const list = (out[role] ??= []);
        if (!list.includes(name)) list.push(name);
      }
    }
  }
  return out;
}

/** The Metron series that matches a ComicVine volume, or null when Metron hasn't got it. */
export async function findSeriesByCv(account: MetronAccount, cvId: number): Promise<number | null> {
  const page = await call<Page<RawSeries>>(account, { kind: 'seriesByCv', cv: String(cvId) });
  return page.results?.[0]?.id ?? null;
}

/** A Metron series' issues, keyed like the issues in a run (see issueKey): "1" and "1A" share a key and the plain number wins. */
export async function listIssues(account: MetronAccount, seriesId: number): Promise<Record<string, number>> {
  const ids: Record<string, number> = {};
  for (let page = 1; page <= 60; page++) {
    const p = await call<Page<RawIssueItem>>(account, { kind: 'issues', series: String(seriesId), page: String(page) });
    for (const i of p.results ?? []) {
      const n = normalizeIssueNumber(i.number?.trim());
      if (!n || !i.id) continue;
      const k = issueKey(n.number, n.value);
      if (!ids[k] || n.number === k) ids[k] = i.id;
    }
    if (!p.next || !p.results?.length) break;
  }
  return ids;
}

/** One issue's credits and story arcs. */
export async function fetchCredits(account: MetronAccount, issueId: number): Promise<MetronCredits> {
  const i = await call<RawIssue>(account, { kind: 'issue', id: String(issueId) });
  const arcs = (i.arcs ?? []).map((a) => a?.name?.trim()).filter((n): n is string => !!n);
  return { id: i.id ?? issueId, creators: creditsToCreators(i.credits), ...(arcs.length ? { arcs } : {}), at: Date.now() };
}

/** Whether a Metron sign-in works: one cheap lookup (a series that's sure to be there). */
export async function checkAccount(account: MetronAccount): Promise<void> {
  // ComicVine's Amazing Spider-Man (1963); any answer, even an empty one, means the sign-in was accepted.
  await call<Page<RawSeries>>(account, { kind: 'seriesByCv', cv: '2127' });
}
