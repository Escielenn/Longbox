import { useEffect, useRef, useState } from 'react';
import { cancelCover, coverFailed, coverProblem, coverUrl, requestCover, subscribeCover } from '../lib/covers';
import { watchVisibility } from '../lib/sharedObserver';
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
    // One observer shared by every cover on the page (a run can have a thousand issues).
    const stop = watchVisibility(el, (visible) => {
      if (visible) requestCover(file, priority);
      else cancelCover(file.hash);
    });
    return () => {
      stop();
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);

  return { ref, url, failed };
}

/** Why a file has no cover, once Longbox has given up on it. */
export function useCoverProblem(hash: string | undefined): string | undefined {
  const [problem, setProblem] = useState(() => (hash ? coverProblem(hash) : undefined));
  useEffect(() => {
    if (!hash) return;
    setProblem(coverUrl(hash) ? undefined : coverProblem(hash));
    return subscribeCover(hash, (u) => setProblem(u ? undefined : coverProblem(hash)));
  }, [hash]);
  return problem;
}
