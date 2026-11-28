import { describe, expect, it } from 'vitest';
import { crashReportsAvailable, reportCrash, scrubEvent } from './crashReport';

describe('crash reports', () => {
  it('are off unless the site is built with a Sentry DSN', () => {
    expect(crashReportsAvailable('')).toBe(false);
    expect(crashReportsAvailable('not a dsn')).toBe(false);
    expect(crashReportsAvailable('https://abc123@o4501.ingest.us.sentry.io/4507')).toBe(true);
    // Built without one (as in tests): reporting does nothing and doesn't throw.
    expect(crashReportsAvailable()).toBe(false);
    expect(() => reportCrash('test', new Error('boom'))).not.toThrow();
  });

  it('take out names, addresses, users, breadcrumbs and variables before sending', () => {
    const names = ['/Comics/Saga/Saga 054.cbz', 'Saga 054.cbz', 'Saga 054'];
    const event = {
      message: 'Couldn’t open /Comics/Saga/Saga 054.cbz for jason@example.com',
      request: { url: 'https://longbox.example/#/series/saga' },
      user: { id: 'u1', email: 'jason@example.com' },
      breadcrumbs: [{ message: 'opened Saga 054' }],
      server_name: 'host',
      sdk: { name: 'sentry.javascript.browser', settings: { infer_ip: 'auto' } },
      exception: {
        values: [
          {
            type: 'Error',
            value: 'Bad header in “Saga 054.cbz” token abcdefghijklmnopqrstuvwxyz0123',
            stacktrace: { frames: [{ filename: 'https://longbox.example/assets/reader-abc.js', function: 'openComic', lineno: 3, vars: { path: '/Comics/Saga' } }] },
          },
        ],
      },
    };
    const out = scrubEvent(event, names);
    const text = JSON.stringify(out);
    expect(text).not.toContain('Saga');
    expect(text).not.toContain('jason@');
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123');
    expect(out).not.toHaveProperty('request');
    expect(out).not.toHaveProperty('user');
    expect(out).not.toHaveProperty('breadcrumbs');
    expect(out).not.toHaveProperty('server_name');
    expect(out.sdk.settings.infer_ip).toBe('never');
    // Where in Longbox's code it happened stays.
    expect(out.exception.values[0].stacktrace.frames[0]).toEqual({ filename: 'https://longbox.example/assets/reader-abc.js', function: 'openComic', lineno: 3 });
    expect(out.exception.values[0].type).toBe('Error');
    // The original is left alone.
    expect(event.user.id).toBe('u1');
  });
});
