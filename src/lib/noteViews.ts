/**
 * Saved views on the Notes page: a filter (words, series, what the notes are
 * on, who they're about, a tag) kept under a name, synced with your settings,
 * to open again in one tap.
 */
import type { NoteView } from './types';

const KINDS: NonNullable<NoteView['kind']>[] = ['issue', 'page', 'series', 'character', 'quote', 'run'];

/** The most views kept. */
export const MAX_NOTE_VIEWS = 30;

function str(x: unknown, max: number): string | undefined {
  return typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined;
}

/** Saved views as read from settings (which might hold anything): each named, each id once. */
export function cleanNoteViews(list: unknown): NoteView[] {
  if (!Array.isArray(list)) return [];
  const out: NoteView[] = [];
  const ids = new Set<string>();
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const v = x as Record<string, unknown>;
    const id = str(v.id, 40);
    const name = str(v.name, 80);
    if (!id || !name || ids.has(id)) continue;
    ids.add(id);
    const view: NoteView = { id, name };
    const q = str(v.q, 200);
    if (q) view.q = q;
    const seriesKey = str(v.seriesKey, 200);
    if (seriesKey) view.seriesKey = seriesKey;
    if (KINDS.includes(v.kind as NonNullable<NoteView['kind']>)) view.kind = v.kind as NoteView['kind'];
    const subject = str(v.subject, 200);
    if (subject) view.subject = subject;
    const tag = str(v.tag, 60);
    if (tag) view.tag = tag;
    out.push(view);
  }
  return out.slice(0, MAX_NOTE_VIEWS);
}

/** The filter part of a view, for comparing with what's shown. */
export function viewFilter(v: Omit<NoteView, 'id' | 'name'>): string {
  return JSON.stringify([v.q?.trim() || '', v.seriesKey || '', v.kind || '', v.subject || '', v.tag || '']);
}

export function newViewId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** A name to start from, from what the view filters on. */
export function suggestViewName(parts: { q?: string; series?: string; kind?: string; subject?: string; tag?: string }): string {
  const bits = [parts.subject, parts.series, parts.kind, parts.tag ? `#${parts.tag}` : '', parts.q ? `“${parts.q}”` : ''].filter(Boolean);
  return bits.join(', ').slice(0, 80);
}
