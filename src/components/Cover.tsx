import { useState } from 'react';
import { useCover } from '../hooks/useCover';
import type { FileEntry } from '../lib/types';

/**
 * A comic cover. Until the real cover arrives it shows a typeset stand-in:
 * the series name and issue number, the way a corner box would.
 */
export function Cover({
  file,
  title,
  number,
  priority = 0,
  fallback,
  prefer = false,
}: {
  file: FileEntry;
  title: string;
  number?: string | null;
  priority?: number;
  /** An image to use if the file can't give a cover (ComicVine's, when the series is matched). */
  fallback?: string | null;
  /** Show the fallback first (official covers), and the file's own cover only if it won't load (offline, say). */
  prefer?: boolean;
}) {
  const { ref, url, failed } = useCover(file, priority);
  const [broken, setBroken] = useState<string | null>(null);
  const official = prefer && fallback && fallback !== broken ? fallback : null;
  const shown = official ?? url ?? (failed && fallback && fallback !== broken ? fallback : null);
  return (
    <div className={`cover${shown ? ' has-image' : ''}`} ref={ref as React.RefObject<HTMLDivElement>}>
      {shown ? (
        <img
          src={shown}
          alt=""
          decoding="async"
          draggable={false}
          {...(shown === url ? {} : { referrerPolicy: 'no-referrer' as const, onError: () => setBroken(shown) })}
        />
      ) : (
        <div className="cover-blank" aria-hidden="true">
          <span className="cover-blank-title">{title}</span>{' '}
          {number ? <span className="cover-blank-num">{number}</span> : null}
        </div>
      )}
    </div>
  );
}

/** A cover image from ComicVine (for an issue you don't have); quietly drops out if it won't load. */
export function CvImage({ src, className = 'missing-cover' }: { src: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === src) return null;
  return <img className={className} src={src} alt="" loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(src)} />;
}
