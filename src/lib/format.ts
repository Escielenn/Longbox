import type { Comic, Series } from './library';

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function ago(ts: number | null | undefined): string {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function seriesTitle(s: Pick<Series, 'name' | 'volumeLabel'>): string {
  return s.volumeLabel ? `${s.name} (${s.volumeLabel})` : s.name;
}

export function yearsLabel(s: Series): string | null {
  if (!s.years) return null;
  const [a, b] = s.years;
  return a === b ? String(a) : `${a}–${b}`;
}

export function issueLabel(c: Comic): string {
  if (c.number == null) return c.format === 'collected' ? 'Collected' : 'One-shot';
  return c.format === 'collected' ? `Vol. ${c.number}` : `#${c.number}`;
}

/** "12 issues, 3 unread" style summary for a series card. */
export function seriesSummary(s: Series): string {
  const owned = s.comics.length;
  const unread = owned - s.readCount;
  const unit = s.format === 'collected' ? 'volume' : 'issue';
  const parts = [plural(owned, unit)];
  if (s.readCount === owned && owned > 0) parts.push('all read');
  else if (unread > 0 && s.readCount > 0) parts.push(`${unread} unread`);
  return parts.join(', ');
}
