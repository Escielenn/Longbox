/**
 * A quick check of the ComicVine lookups Longbox depends on, run with your own
 * key from Settings. It answers three questions the stand-in used for testing
 * couldn't: which names ComicVine gives a series' cast and creators, whether
 * looking up a storyline's issues by id works, and whether ComicVine lists a
 * storyline's issues in reading order. About six lookups in all, each sent
 * on to ComicVine rather than answered from the relay's cache.
 */
import { cvLookup, readingOrder } from './comicvine';
import type { CvArcIssue } from './types';

export type CheckStatus = 'running' | 'ok' | 'problem' | 'info' | 'skipped';

export interface SelfTestCheck {
  id: 'key' | 'series' | 'issues' | 'storyline';
  label: string;
  status: CheckStatus;
  /** One line on what came back. */
  summary: string;
  /** What the report needs to say exactly (field names, counts, the first few issues). */
  details: string[];
}

interface RawRef {
  id?: number;
  name?: string | null;
  issue_number?: string | null;
}

interface RawIssue {
  id?: number;
  issue_number?: string | null;
  name?: string | null;
  cover_date?: string | null;
  store_date?: string | null;
  volume?: { id?: number; name?: string } | null;
}

const LABELS: Record<SelfTestCheck['id'], string> = {
  key: 'Key and connection',
  series: 'A series’ cast and creators',
  issues: 'Looking up issues by id',
  storyline: 'A storyline’s reading order',
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function count(x: unknown): string {
  return Array.isArray(x) ? String(x.length) : x == null ? 'missing' : `not a list (${typeof x})`;
}

function listed(x: unknown): number {
  return Array.isArray(x) ? x.length : 0;
}

/**
 * Run every check, reporting progress as it goes. `sample` names a series and
 * a storyline you already have, so the answers are about your own library;
 * without them it looks up Saga and Secret Wars.
 */
export async function runComicVineSelfTest(
  key: string,
  sample: { volumeId?: number | null; arcId?: number | null },
  onProgress: (checks: SelfTestCheck[]) => void,
): Promise<SelfTestCheck[]> {
  const checks: SelfTestCheck[] = (['key', 'series', 'issues', 'storyline'] as const).map((id) => ({
    id,
    label: LABELS[id],
    status: 'running',
    summary: 'Waiting',
    details: [],
  }));
  const update = (id: SelfTestCheck['id'], patch: Partial<SelfTestCheck>) => {
    const at = checks.findIndex((c) => c.id === id);
    checks[at] = { ...checks[at], ...patch };
    onProgress([...checks]);
  };
  const skipRest = (from: SelfTestCheck['id'][], why: string) => {
    for (const id of from) update(id, { status: 'skipped', summary: why });
  };
  onProgress([...checks]);

  // 1. The key works and the relay reaches ComicVine.
  let firstSeries: number | null = null;
  try {
    const body = await cvLookup(key, { kind: 'search', query: 'Saga', t: String(Date.now()) });
    const results = Array.isArray(body.results) ? (body.results as RawRef[]) : [];
    firstSeries = results.find((r) => r?.id)?.id ?? null;
    update('key', { status: results.length ? 'ok' : 'problem', summary: results.length ? `Found ${results.length} series for “Saga”.` : 'The search came back empty.', details: [`results: ${count(body.results)}`] });
  } catch (err) {
    update('key', { status: 'problem', summary: messageOf(err) });
    skipRest(['series', 'issues', 'storyline'], 'Skipped: the key or connection failed.');
    return checks;
  }

  // 2. Which names the cast and creators come under.
  const volumeId = sample.volumeId ?? firstSeries;
  let issueIds: number[] = [];
  if (!volumeId) {
    update('series', { status: 'skipped', summary: 'No series to look at.' });
  } else {
    try {
      const body = await cvLookup(key, { kind: 'volume', id: String(volumeId), t: String(Date.now()) });
      const v = (body.results ?? {}) as Record<string, unknown>;
      const cast = Math.max(listed(v.characters), listed(v.character_credits));
      const people = Math.max(listed(v.people), listed(v.person_credits));
      issueIds = (Array.isArray(v.issues) ? (v.issues as RawRef[]) : []).map((r) => r?.id).filter((id): id is number => typeof id === 'number');
      update('series', {
        status: cast && people ? 'ok' : 'problem',
        summary: cast && people ? `${cast} characters and ${people} creators came back.` : `Missing: ${[!cast && 'characters', !people && 'creators'].filter(Boolean).join(' and ')}.`,
        details: [
          `series: ${volumeId} ${typeof v.name === 'string' ? `“${v.name}”` : ''}`.trim(),
          `characters: ${count(v.characters)}`,
          `character_credits: ${count(v.character_credits)}`,
          `people: ${count(v.people)}`,
          `person_credits: ${count(v.person_credits)}`,
          `issues: ${count(v.issues)}`,
          `description: ${typeof v.description === 'string' ? `${v.description.length} characters` : 'missing'}`,
        ],
      });
    } catch (err) {
      update('series', { status: 'problem', summary: messageOf(err) });
    }
  }

  // 3. Several issues at once by their ids (how a storyline's issues are found).
  const asked = issueIds.slice(0, 5);
  if (!asked.length) {
    update('issues', { status: 'skipped', summary: 'No issue ids to try.' });
  } else {
    try {
      const body = await cvLookup(key, { kind: 'issues', ids: asked.join('|'), t: String(Date.now()) });
      const got = (Array.isArray(body.results) ? (body.results as RawIssue[]) : []).filter((r) => r?.id);
      const complete = got.filter((r) => r.volume?.id && r.issue_number).length;
      const ok = got.length === asked.length && complete === got.length;
      update('issues', {
        status: ok ? 'ok' : 'problem',
        summary: ok ? `All ${asked.length} issues came back with their series and numbers.` : `${got.length} of ${asked.length} came back, ${complete} with a series and number.`,
        details: [`asked: ${asked.join(', ')}`, `returned: ${got.map((r) => r.id).join(', ') || 'none'}`],
      });
    } catch (err) {
      update('issues', { status: 'problem', summary: messageOf(err) });
    }
  }

  // 4. Whether ComicVine lists a storyline's issues in reading order.
  try {
    let arcId = sample.arcId ?? null;
    if (!arcId) {
      const found = await cvLookup(key, { kind: 'arcs', query: 'Secret Wars', t: String(Date.now()) });
      arcId = (Array.isArray(found.results) ? (found.results as RawRef[]) : []).find((r) => r?.id)?.id ?? null;
    }
    if (!arcId) {
      update('storyline', { status: 'skipped', summary: 'No storyline to look at.' });
      return checks;
    }
    const body = await cvLookup(key, { kind: 'arc', id: String(arcId), t: String(Date.now()) });
    const arc = (body.results ?? {}) as { name?: string; issues?: RawRef[] };
    const refs = (arc.issues ?? []).filter((r) => r?.id).slice(0, 100);
    if (!refs.length) {
      update('storyline', { status: 'problem', summary: 'ComicVine listed no issues for it.', details: [`storyline: ${arcId} ${arc.name ? `“${arc.name}”` : ''}`.trim()] });
      return checks;
    }
    const page = await cvLookup(key, { kind: 'issues', ids: refs.map((r) => r.id).join('|'), t: String(Date.now()) });
    const byId = new Map((Array.isArray(page.results) ? (page.results as RawIssue[]) : []).filter((r) => r?.id).map((r) => [r.id!, r]));
    const inOrder: CvArcIssue[] = refs.map((r) => {
      const d = byId.get(r.id!);
      return { id: r.id!, volumeName: d?.volume?.name, number: d?.issue_number ?? r.issue_number ?? undefined, coverDate: d?.cover_date ?? d?.store_date ?? null };
    });
    const dated = inOrder.filter((i) => i.coverDate);
    let pairs = 0;
    let ordered = 0;
    for (let k = 1; k < dated.length; k++) {
      pairs++;
      if ((dated[k - 1].coverDate ?? '') <= (dated[k].coverDate ?? '')) ordered++;
    }
    const keeps = readingOrder(inOrder) === inOrder;
    update('storyline', {
      status: byId.size ? 'info' : 'problem',
      summary: byId.size
        ? `${pairs ? `${ordered} of ${pairs} neighbouring issues are in date order` : 'No dates to compare'}, so Longbox ${keeps ? 'keeps ComicVine’s order' : 'sorts by cover date'}.`
        : 'Its issues couldn’t be looked up by id.',
      details: [
        `storyline: ${arcId} ${arc.name ? `“${arc.name}”` : ''}`.trim(),
        `listed: ${refs.length}${(arc.issues?.length ?? 0) > refs.length ? ` (first 100 of ${arc.issues!.length})` : ''}; found: ${byId.size}; with dates: ${dated.length}`,
        ...inOrder.slice(0, 8).map((i, n) => `${n + 1}. ${i.volumeName ?? '?'} #${i.number ?? '?'} (${i.coverDate ?? 'no date'})`),
      ],
    });
  } catch (err) {
    update('storyline', { status: 'problem', summary: messageOf(err) });
  }
  return checks;
}

/** The results as plain text to paste into a message. Never includes the key. */
export function selfTestReport(checks: SelfTestCheck[], version: string, when = new Date()): string {
  const lines = [`Longbox ${version}: ComicVine self-test, ${when.toISOString().slice(0, 16).replace('T', ' ')} UTC`];
  checks.forEach((c, i) => {
    lines.push(`${i + 1}. ${c.label}: ${c.status}. ${c.summary}`);
    for (const d of c.details) lines.push(`   ${d}`);
  });
  return lines.join('\n');
}
