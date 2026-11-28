import { useCallback, useState } from 'react';

/** Choices made on each page this visit (sort, filter, the text typed to filter by), by page and name. */
const remembered = new Map<string, unknown>();

/**
 * Like useState, but the value is still there when you come back to the page,
 * so going back to a list shows it sorted and filtered the way you left it
 * (and the place you were in it still holds the same series). Kept until the
 * tab closes or reloads.
 */
export function useRemembered<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (remembered.has(key) ? (remembered.get(key) as T) : initial));
  const set = useCallback(
    (next: T) => {
      remembered.set(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, set];
}

/** For tests: forget everything. */
export function resetRemembered() {
  remembered.clear();
}
