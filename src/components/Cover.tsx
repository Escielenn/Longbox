import { useCover } from '../hooks/useCover';
import type { FileEntry } from '../lib/types';

/**
 * A comic cover. Until the real cover arrives it shows a typeset stand-in:
 * the series name and issue number, the way a corner box would.
 */
export function Cover({ file, title, number, priority = 0 }: { file: FileEntry; title: string; number?: string | null; priority?: number }) {
  const { ref, url } = useCover(file, priority);
  return (
    <div className={`cover${url ? ' has-image' : ''}`} ref={ref as React.RefObject<HTMLDivElement>}>
      {url ? (
        <img src={url} alt="" decoding="async" draggable={false} />
      ) : (
        <div className="cover-blank" aria-hidden="true">
          <span className="cover-blank-title">{title}</span>
          {number ? <span className="cover-blank-num">{number}</span> : null}
        </div>
      )}
    </div>
  );
}
