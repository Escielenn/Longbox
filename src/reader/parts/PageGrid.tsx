/** Every page at a glance, to jump to one. */
import { Icon } from '../../components/Icon';
import type { LoadedPage } from '../useComicArchive';
import { usePanelFocus } from './hooks';
import { useEffect, useRef } from 'react';

export function PageThumb({
  index,
  page,
  requestPage,
  active,
  marked,
  notes = 0,
  onPick,
}: {
  index: number;
  page: LoadedPage | null;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  active: boolean;
  marked: boolean;
  /** How many notes are on the page. */
  notes?: number;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (page || !ref.current) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        void requestPage(index)?.catch(() => undefined);
        io.disconnect();
      }
    });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [page, index, requestPage]);
  return (
    <button
      ref={ref}
      type="button"
      className={`page-thumb${active ? ' is-current' : ''}${marked ? ' is-marked' : ''}`}
      onClick={onPick}
      aria-label={`Page ${index + 1}${marked ? ', bookmarked' : ''}${notes ? `, ${notes === 1 ? '1 note' : `${notes} notes`}` : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      {page ? <img src={page.url} alt="" loading="lazy" decoding="async" /> : <span className="page-thumb-wait" />}
      {marked ? <span className="ribbon" aria-hidden="true" /> : null}
      <span className="page-thumb-num">
        {index + 1}
        {notes ? (
          <span className="page-thumb-notes" aria-hidden="true">
            <Icon name="edit" size={11} />
            {notes}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function PageGrid({
  pageCount,
  pages,
  requestPage,
  current,
  marked,
  noted,
  onPick,
  onClose,
}: {
  pageCount: number;
  pages: Array<LoadedPage | null>;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  current: number[];
  marked: Set<number>;
  /** Notes on each page (notes turned on). */
  noted?: Map<number, string[]>;
  onPick: (p: number) => void;
  onClose: () => void;
}) {
  const marks = [...marked].filter((p) => p < pageCount).sort((a, b) => a - b);
  const ref = useRef<HTMLDivElement>(null);
  usePanelFocus(ref, '.page-thumb.is-current');
  return (
    <div ref={ref} className="reader-panel reader-grid" role="dialog" aria-label="All pages">
      <div className="reader-panel-head">
        <h2>{pageCount} pages</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close page list">
          <Icon name="close" />
        </button>
      </div>
      {marks.length ? (
        <div className="reader-marks" role="group" aria-label="Bookmarks">
          <span className="reader-marks-label">Bookmarks</span>
          {marks.map((p) => (
            <button key={p} type="button" className="chip chip-dark" onClick={() => onPick(p)}>
              Page {p + 1}
            </button>
          ))}
        </div>
      ) : null}
      <div className="page-thumbs">
        {Array.from({ length: pageCount }, (_, i) => (
          <PageThumb key={i} index={i} page={pages[i] ?? null} requestPage={requestPage} active={current.includes(i)} marked={marked.has(i)} notes={noted?.get(i)?.length ?? 0} onPick={() => onPick(i)} />
        ))}
      </div>
    </div>
  );
}
