/**
 * Recent problems, kept in memory (and for this tab's session) so a report
 * can say what went wrong. Nothing here leaves the device unless you copy it.
 */

export interface RecordedError {
  at: number;
  where: string;
  message: string;
}

const KEY = 'longbox.errors';
const MAX = 25;
let errors: RecordedError[] = load();

function load(): RecordedError[] {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as RecordedError[]).slice(-MAX) : [];
  } catch {
    return [];
  }
}

export function recordError(where: string, error: unknown): void {
  const message = (error instanceof Error ? error.message || error.name : String(error)).slice(0, 300);
  errors = [...errors, { at: Date.now(), where, message }].slice(-MAX);
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(errors));
  } catch {
    /* storage unavailable */
  }
}

export function recentErrors(): RecordedError[] {
  return errors;
}
