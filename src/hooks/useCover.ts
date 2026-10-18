import { useEffect, useRef, useState } from 'react';
import { cancelCover, coverFailed, coverUrl, requestCover, subscribeCover } from '../lib/covers';
import type { FileEntry } from '../lib/types';

/**
 * The cover URL for a file. Asks for it only once the element is near the
 * viewport, and drops the request if it scrolls away before work starts.
 */
export function useCover(file: FileEntry | null | undefined, priority = 0) {
  const ref = useRef<HTMLElement | null>(null);
  const hash = file?.hash ?? '';
  const [url, setUrl] = useState<string | null>(() => (hash ? (coverUrl(hash) ?? null) : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!file) return;
    setUrl(coverUrl(file.hash) ?? null);
    setFailed(coverFailed(file.hash));
    const unsub = subscribeCover(file.hash, (u) => {
      setUrl(u);
      if (!u) setFailed(true);
    });
    if (coverUrl(file.hash)) return unsub;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      requestCover(file, priority);
      return unsub;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) requestCover(file, priority);
          else cancelCover(file.hash);
        }
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);

  return { ref, url, failed };
}
