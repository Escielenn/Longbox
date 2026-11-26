import { describe, expect, it } from 'vitest';
import type { Storyline } from './library';
import { suggestStorylines } from './suggestStorylines';

function comic(id: string, status: 'read' | 'unread', readAt = 0) {
  return { kind: 'comic' as const, key: `f:${id}`, comic: { id, status, seriesName: 'X', number: id, format: 'issue', reading: readAt ? { readAt } : null } };
}

function storyline(over: Partial<Storyline> & { key: string }): Storyline {
  const entries = over.entries ?? [];
  const owned = entries.filter((e) => e.kind === 'comic').length;
  return {
    name: over.key,
    cvId: null,
    publisher: null,
    deck: null,
    description: null,
    url: null,
    image: null,
    complete: false,
    owned,
    read: entries.filter((e) => e.kind === 'comic' && e.comic.status === 'read').length,
    total: null,
    years: null,
    sources: ['comicvine'],
    seriesKeys: ['a'],
    ordered: false,
    seriesCount: 1,
    ...over,
    entries,
  } as Storyline;
}

describe('Suggested storylines', () => {
  it('puts storylines you started first, the latest read first, then ones you have whole, then ones to add', () => {
    const started = storyline({ key: 'started', complete: true, total: 3, entries: [comic('1', 'read', 5), comic('2', 'unread')] as never });
    const recent = storyline({ key: 'recent', entries: [comic('3', 'read', 50), comic('4', 'unread')] as never });
    const whole = storyline({ key: 'whole', complete: true, total: 2, entries: [comic('5', 'unread'), comic('6', 'unread')] as never });
    const toAdd = storyline({ key: 'add', cvId: 9, entries: [comic('7', 'unread'), comic('8', 'unread')] as never });
    const tiny = storyline({ key: 'tiny', cvId: 10, entries: [comic('9', 'unread')] as never });
    const done = storyline({ key: 'done', complete: true, total: 1, entries: [comic('10', 'read')] as never });
    const out = suggestStorylines([tiny, done, toAdd, whole, started, recent]);
    expect(out.map((s) => [s.storyline.key, s.kind])).toEqual([
      ['recent', 'continue'],
      ['started', 'continue'],
      ['whole', 'ready'],
      ['add', 'add'],
    ]);
    expect(out[1].next?.comic.id).toBe('2');
    expect(out[1].reason).toBe('You’ve read 1 of 3 issues');
  });
});
