/**
 * Crash reports: when a part of Longbox fails, tell whoever runs this Longbox,
 * so they hear about it without anyone pressing Copy diagnostics.
 *
 * Off unless the site is built with VITE_SENTRY_DSN (a Sentry project's DSN),
 * and each device can turn it off in Settings, About. A report holds the
 * error's message and where in Longbox's code it happened, the version and the
 * browser, with file and folder names, email addresses, keys and web
 * addresses' paths taken out (the same scrubbing as Copy diagnostics). No
 * page addresses, no breadcrumbs, no user, and nothing about your comics.
 * Sentry's code loads only when the first report is sent.
 */
import { scrub } from './diagnosticsReport';
import { APP_VERSION } from './version';

const DSN: string = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim() ?? '';
const KEY = 'longbox.crashReports';
/** At most this many reports from one page load, so a loop can't flood anyone. */
const MAX_PER_LOAD = 10;

let sent = 0;
const seen = new Set<string>();
let namesSource: () => readonly string[] = () => [];
let sentry: Promise<typeof import('./sentryClient') | null> | null = null;

/** Whether this Longbox was built to send crash reports at all. */
export function crashReportsAvailable(dsn: string = DSN): boolean {
  return /^https:\/\/[^@\s]+@[^/\s]+\/\d+$/.test(dsn);
}

/** Whether this device sends them (on unless turned off here). */
export function crashReportsOn(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setCrashReports(on: boolean): void {
  try {
    if (on) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, 'off');
  } catch {
    /* storage unavailable: stays as it was */
  }
}

/** Where to get the library's file and folder names, so a report never quotes one. */
export function setCrashReportNames(source: () => readonly string[]): void {
  namesSource = source;
}

function knownNames(): readonly string[] {
  try {
    return namesSource();
  } catch {
    return [];
  }
}

/** A Sentry event with everything that could say who you are or what you read taken out. */
export function scrubEvent<E extends object>(event: E, names: readonly string[]): E {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any = { ...event };
  delete out.request;
  delete out.user;
  delete out.breadcrumbs;
  delete out.server_name;
  // Don't let Sentry work out the sender's IP address either.
  out.sdk = { ...out.sdk, settings: { ...out.sdk?.settings, infer_ip: 'never' } };
  if (typeof out.message === 'string') out.message = scrub(out.message, names);
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      values: out.exception.values.map((v: any) => ({
        ...v,
        value: typeof v.value === 'string' ? scrub(v.value, names) : v.value,
        stacktrace: v.stacktrace
          ? {
              ...v.stacktrace,
              // Keep where in Longbox's code; drop the variables' values.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              frames: (v.stacktrace.frames ?? []).map((f: any) => {
                const { vars: _vars, ...frame } = f;
                return frame;
              }),
            }
          : v.stacktrace,
      })),
    };
  }
  return out as E;
}

function load(): Promise<typeof import('./sentryClient') | null> {
  sentry ??= import('./sentryClient')
    .then((S) => {
      S.init({
        dsn: DSN,
        release: `longbox@${APP_VERSION}`,
        environment: import.meta.env.MODE,
        // Longbox sends only what it reports itself: no automatic capture,
        // breadcrumbs, sessions or tracing.
        defaultIntegrations: false,
        integrations: [S.dedupeIntegration(), S.linkedErrorsIntegration()],
        sendDefaultPii: false,
        // No user, IP address, cookies, headers or query strings.
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, urlQueryParams: false },
        tracesSampleRate: 0,
        beforeSend: (event) => scrubEvent(event, knownNames()),
      } as Parameters<typeof S.init>[0]);
      return S;
    })
    .catch(() => null);
  return sentry;
}

/** Send a report for an error Longbox didn't expect, if this device sends them. */
export function reportCrash(where: string, error: unknown): void {
  if (!crashReportsAvailable() || !crashReportsOn() || import.meta.env.DEV) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const id = `${where}|${message}`;
  if (seen.has(id) || sent >= MAX_PER_LOAD) return;
  seen.add(id);
  sent += 1;
  void load().then((S) => {
    if (!S) return;
    S.withScope((scope) => {
      scope.setTag('where', where);
      S.captureException(error instanceof Error ? error : new Error(message.slice(0, 300)));
    });
  });
}
