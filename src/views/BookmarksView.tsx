import { useMemo } from 'react';
import { Cover } from '../components/Cover';
import { BookmarkRow } from '../components/IssueSheet';
import { EmptyState, PageHeader } from '../components/Shell';
import type { Bookmark } from '../lib/types';
import type { Comic } from '../lib/library';
import { issueLabel, plural } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';

/** A bookmark as a card: the cover, where you stopped and your note. */
export function BookmarkCard({ comic, bookmark }: { comic: Comic; bookmark: Bookmark }) {
  const pages = comic.reading?.pages || comic.pages || 0;
  return (
    <article className="bookmark-card">
      <button
        type="button"
        className="issue-open"
        onClick={() => openReader(comic.id, bookmark.page)}
        aria-label={`Open ${comic.label} at page ${bookmark.page + 1}`}
      >
        <span className="issue-mat">
          <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} fallback={comic.cvCover} prefer={comic.preferCvCover} />
          <span className="ribbon" aria-hidden="true" />
        </span>
      </button>
      <div className="issue-text">
        <a className="issue-series" href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>
          {comic.seriesName}
        </a>
        <span className="issue-num">{issueLabel(comic)}</span>
        <span className="issue-status is-bookmark">
          Page {bookmark.page + 1}
          {pages ? ` of ${pages}` : ''}
        </span>
        {bookmark.note ? <span className="bookmark-quote">{bookmark.note}</span> : null}
      </div>
    </article>
  );
}

export function BookmarksView() {
  const bookmarks = useStore((s) => s.library.bookmarks);
  const notesOn = useStore((s) => s.state.settings.annotations === true);
  const groups = useMemo(() => {
    const out: Array<{ comic: Comic; marks: Bookmark[] }> = [];
    const seen = new Map<string, number>();
    for (const { comic, bookmark } of bookmarks) {
      const at = seen.get(comic.id);
      if (at == null) {
        seen.set(comic.id, out.length);
        out.push({ comic, marks: [bookmark] });
      } else out[at].marks.push(bookmark);
    }
    for (const g of out) g.marks.sort((a, b) => a.page - b.page);
    return out;
  }, [bookmarks]);

  return (
    <div className="page page-bookmarks">
      <PageHeader title="Bookmarks">
        {notesOn ? (
          <a className="button button-quiet" href={routeHref({ name: 'notes' })}>
            Notes
          </a>
        ) : null}
      </PageHeader>
      {groups.length ? (
        <>
          <p className="lede">
            {plural(bookmarks.length, 'bookmark')} in {plural(groups.length, 'issue')}. Most recent first.
          </p>
          <ol className="bookmark-groups">
            {groups.map(({ comic, marks }) => (
              <li key={comic.id} className="bookmark-group index-card">
                <button type="button" className="bookmark-group-cover" onClick={() => openReader(comic.id, marks[0].page)} aria-label={`Open ${comic.label} at page ${marks[0].page + 1}`}>
                  <span className="issue-mat">
                    <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} fallback={comic.cvCover} prefer={comic.preferCvCover} />
                  </span>
                </button>
                <div className="bookmark-group-body">
                  <p className="kicker">
                    <a href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>{comic.seriesName}</a>
                  </p>
                  <h2>
                    {issueLabel(comic)}
                    {comic.title ? <span className="muted">: {comic.title}</span> : null}
                  </h2>
                  <ul className="sheet-bookmarks">
                    {marks.map((b) => (
                      <BookmarkRow key={b.page} comic={comic} page={b.page} note={b.note ?? ''} onJump={() => openReader(comic.id, b.page)} />
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <EmptyState title="No bookmarks yet">
          <p>While you read, tap the ribbon at the top of the screen or press B to mark a page. Your bookmarks show up here and on every device.</p>
        </EmptyState>
      )}
    </div>
  );
}
