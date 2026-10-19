/** A phone (or a small, low-memory tablet), where a huge comic can close the tab and space is tighter. */
export function phoneLike(): boolean {
  if (typeof matchMedia !== 'function' || typeof window === 'undefined') return false;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) < 820;
  const lowMemory = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  return coarse && (small || lowMemory);
}
