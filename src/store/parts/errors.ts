/** Telling a network hiccup from a real error, and saying what went wrong. */
import { DropboxError } from '../../lib/dropbox/api';

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function networkish(err: unknown): boolean {
  if (err instanceof DropboxError) return err.status >= 500;
  return err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
}
