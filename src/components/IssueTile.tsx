import { useState } from 'react';
import type { Comic } from '../lib/library';
import { issueLabel } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';
import { Cover } from './Cover';
import { EditComicDialog } from './EditComicDialog';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { toast } from './Toast';

export function dropboxWebUrl(path: string): string {
  const folder = path.slice(0, path.lastIndexOf('/')) || '/';
  return `https://www.dropbox.com/home${folder.split('/').map(encodeURIComponent).join('/')}?preview=${encodeURIComponent(path.split('/').pop() ?? '')}`;
}

export function IssueTile({ comic, showSeries = false, priority = 0 }: { comic: Comic; showSeries?: boolean; priority?: number }) {
  const markRead = useStore((s) => s.markRead);
  const recordPage = useStore((s) => s.recordPage);
  const series = useStore((s) => s.library.seriesByKey.get(comic.seriesKey));
  const [editing, setEditing] = useState(false);
  const label = issueLabel(comic);
  const pct = Math.round(comic.progress * 100);

  const upToHere = () => {
    if (!series) return;
    const idx = series.comics.findIndex((c) => c.id === comic.id);
    const ids = series.comics.slice(0, idx + 1).filter((c) => c.status !== 'read').map((c) => c.id);
    markRead(ids, true);
    toast(ids.length ? `Marked ${ids.length} ${ids.length === 1 ? 'issue' : 'issues'} read` : 'Those were already read');
  };

  return (
    <article className={`issue status-${comic.status}`}>
      <button type="button" className="issue-open" onClick={() => openReader(comic.id)} aria-label={`${comic.status === 'reading' ? 'Continue' : 'Read'} ${comic.label}`}>
        <Cover file={comic.file} title={comic.seriesName} number={label} priority={priority} />
        {comic.status === 'read' ? (
          <span className="issue-badge" title="Read">
            <Icon name="check" size={14} strokeWidth={3} />
          </span>
        ) : null}
        {comic.status === 'reading' ? (
          <span className="issue-progress" title={`${pct}% read`}>
            <span style={{ width: `${pct}%` }} />
          </span>
        ) : null}
      </button>
      <div className="issue-caption">
        <div className="issue-text">
          {showSeries ? (
            <a className="issue-series" href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>
              {comic.seriesName}
            </a>
          ) : null}
          <span className="issue-num">{label}</span>
          {comic.title ? <span className="issue-title">{comic.title}</span> : null}
          {comic.status === 'reading' && comic.reading ? (
            <span className="issue-where">
              Page {comic.reading.page + 1} of {comic.reading.pages}
            </span>
          ) : null}
        </div>
        <Menu
          label={`Options for ${comic.label}`}
          items={[
            comic.status === 'read'
              ? { label: 'Mark as unread', icon: 'eye', onSelect: () => markRead([comic.id], false) }
              : { label: 'Mark as read', icon: 'check', onSelect: () => markRead([comic.id], true) },
            comic.status !== 'unread' && {
              label: 'Read from the start',
              icon: 'play',
              onSelect: () => {
                recordPage(comic.id, 0, comic.reading?.pages ?? comic.pages ?? 0);
                openReader(comic.id);
              },
            },
            !!series && series.comics.length > 1 && { label: 'Mark read up to here', icon: 'check', onSelect: upToHere },
            { label: 'Edit details', icon: 'edit', onSelect: () => setEditing(true) },
            {
              label: 'Show in Dropbox',
              icon: 'external',
              onSelect: () => window.open(dropboxWebUrl(comic.file.path), '_blank', 'noopener'),
            },
          ]}
        />
      </div>
      {editing ? <EditComicDialog comic={comic} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

/** A slot in the issue grid for issues that aren't in the collection. */
export function GapTile({ from, to }: { from: string; to?: string }) {
  const range = to && to !== from;
  const count = range ? parseInt(to!, 10) - parseInt(from, 10) + 1 : 1;
  return (
    <div className={`issue is-missing${range ? ' is-range' : ''}`} role="note" aria-label={range ? `Issues ${from} to ${to} missing` : `Issue ${from} missing`}>
      <div className="missing-slot">
        <span className="missing-num">{range ? `#${from}–${to}` : `#${from}`}</span>
        <span className="missing-label">{range && Number.isFinite(count) ? `${count} missing` : 'Missing'}</span>
      </div>
    </div>
  );
}
