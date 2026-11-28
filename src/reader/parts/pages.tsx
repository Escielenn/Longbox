/** The pages themselves: one at a time with zoom, or all in a scrolling column. */
import type { PageDims } from '../layout';
import type { LoadedPage } from '../useComicArchive';
import { useEffect, useRef, type ReactNode } from 'react';

export const MAX_ZOOM = 5;

export interface Zoom {
  s: number;
  x: number;
  y: number;
}

export const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 };

export function PageImage({
  page,
  index,
  pageCount,
  extract,
  layer,
}: {
  page: LoadedPage | null;
  index: number;
  pageCount: number;
  extract: { done: number; total: number } | null;
  /** Laid over the image, the same size as it (notes' boxes). */
  layer?: ReactNode;
}) {
  if (!page) {
    return (
      <div className="page-wait" aria-label={`Page ${index + 1} loading`}>
        <span className="spinner" aria-hidden="true" />
        {extract && extract.done < extract.total ? (
          <span className="page-wait-text">
            Unpacking {extract.done} of {extract.total}
          </span>
        ) : null}
      </div>
    );
  }
  const wide = page.width > page.height * 1.05;
  const img = (
    <img
      className={`page-img${wide ? ' is-wide' : ''}`}
      src={page.url}
      alt={`Page ${index + 1} of ${pageCount}`}
      draggable={false}
      decoding="async"
      width={page.width || undefined}
      height={page.height || undefined}
    />
  );
  if (layer === undefined) return img;
  return (
    <div className="page-frame">
      {img}
      {layer}
    </div>
  );
}

export function ContinuousPages({
  pageCount,
  pages,
  dims,
  requestPage,
  startPage,
  onPage,
  onTap,
  onEnd,
  renderLayer,
}: {
  pageCount: number;
  pages: Array<LoadedPage | null>;
  dims: Array<PageDims | null>;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  startPage: number;
  onPage: (p: number) => void;
  onTap: () => void;
  onEnd: () => void;
  /** What to lay over each page (notes' boxes). */
  renderLayer?: (i: number) => ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const reported = useRef(startPage);
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const loader = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) void requestPage(Number((e.target as HTMLElement).dataset.index))?.catch(() => undefined);
      },
      { root, rootMargin: '1600px 0px' },
    );
    const tracker = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const i = Number((e.target as HTMLElement).dataset.index);
            if (i !== reported.current) {
              reported.current = i;
              onPageRef.current(i);
            }
          }
        }
      },
      { root, rootMargin: '-45% 0px -45% 0px' },
    );
    root.querySelectorAll('[data-index]').forEach((el) => {
      loader.observe(el);
      tracker.observe(el);
    });
    root.querySelector<HTMLElement>(`[data-index="${startPage}"]`)?.scrollIntoView({ block: 'start' });
    return () => {
      loader.disconnect();
      tracker.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCount, requestPage]);

  return (
    <div
      ref={scroller}
      className="continuous"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button')) onTap();
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 4) onEnd();
      }}
    >
      {Array.from({ length: pageCount }, (_, i) => {
        const p = pages[i];
        const d = dims[i];
        return (
          <div key={i} className="continuous-page" data-index={i} style={{ aspectRatio: d && d.width ? `${d.width} / ${d.height}` : '2 / 3' }}>
            {p ? <img src={p.url} alt={`Page ${i + 1} of ${pageCount}`} draggable={false} decoding="async" /> : <span className="spinner" aria-hidden="true" />}
            {p && renderLayer ? renderLayer(i) : null}
          </div>
        );
      })}
    </div>
  );
}
