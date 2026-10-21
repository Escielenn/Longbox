/** The Dropbox client with a connection a Longbox account keeps: new access tokens come from the account. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const acct = vi.hoisted(() => ({ calls: 0, fail: null as null | 'signed_out' | 'network' | 'dropbox_revoked' }));

vi.mock('../account/client', () => {
  class AccountError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
    get signedOut() {
      return this.code === 'signed_out';
    }
    get transient() {
      return this.code === 'network';
    }
  }
  return {
    AccountError,
    async dropboxToken() {
      acct.calls++;
      if (acct.fail === 'signed_out') throw new AccountError('signed_out', 'Sign in to your Longbox account again.');
      if (acct.fail === 'network') throw new AccountError('network', 'Longbox’s account server didn’t answer.');
      if (acct.fail === 'dropbox_revoked') throw new AccountError('dropbox_revoked', 'Your Dropbox connection was turned off in Dropbox. Connect Dropbox again.');
      return { accessToken: `fresh-${acct.calls}`, expiresAt: Date.now() + 3_600_000, accountId: 'dbid:A' };
    },
  };
});

const { DropboxClient } = await import('./api');
const { AuthError } = await import('./auth');

beforeEach(() => {
  acct.calls = 0;
  acct.fail = null;
});

describe('a connection kept by a Longbox account', () => {
  it('asks the account for an access token when the last one runs out, once for many callers', async () => {
    const c = new DropboxClient();
    c.setTokens({ accessToken: 'old', expiresAt: Date.now() - 1, refreshToken: '', viaAccount: true });
    expect(c.viaAccount).toBe(true);
    const [a, b] = await Promise.all([c.accessToken(), c.accessToken()]);
    expect([a, b]).toEqual(['fresh-1', 'fresh-1']);
    expect(await c.accessToken()).toBe('fresh-1'); // still good
    expect(c.accountId).toBe('dbid:A');
  });

  it('signs out when the account can’t give one, but rides out the network', async () => {
    const c = new DropboxClient();
    const reasons: string[] = [];
    c.onSignedOut = (r) => reasons.push(r);
    c.setTokens({ accessToken: 'old', expiresAt: Date.now() - 1, refreshToken: '', viaAccount: true });
    acct.fail = 'network';
    await expect(c.accessToken()).rejects.toThrow(/didn’t answer/);
    expect(c.signedIn).toBe(true);
    acct.fail = 'signed_out';
    await expect(c.accessToken()).rejects.toBeInstanceOf(AuthError);
    expect(c.signedIn).toBe(false);
    expect(reasons).toEqual(['Sign in to your Longbox account again.']);

    c.setTokens({ accessToken: 'old', expiresAt: Date.now() - 1, refreshToken: '', viaAccount: true });
    acct.fail = 'dropbox_revoked';
    await expect(c.accessToken()).rejects.toThrow(/turned off in Dropbox/);
    expect(c.signedIn).toBe(false);
  });
});
