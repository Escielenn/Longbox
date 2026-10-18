import { useEffect, useState } from 'react';
import { lookupProgress, subscribeLookups, type LookupProgress } from '../lib/cvDetails';

/** Progress of ComicVine issue lookups, for status lines. */
export function useLookupProgress(): LookupProgress | null {
  const [p, setP] = useState(lookupProgress);
  useEffect(() => subscribeLookups(setP), []);
  return p;
}

export function pausedText(p: LookupProgress | null): string {
  return p?.pausedUntil ? `Paused for ComicVine’s hourly limit until ${new Date(p.pausedUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '';
}
