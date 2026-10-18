const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Compare strings the way people expect: "page2" before "page10". */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function naturalSortBy<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => naturalCompare(key(a), key(b)));
}
