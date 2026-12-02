/**
 * Longbox accounts in the store: a new device signs in with a passkey (or
 * Google or Apple) and reads
 * the account's Dropbox; connecting Dropbox while signed in hands the
 * connection to the account; signing a device out leaves the account's
 * connection for the others.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { idb, listings, remote, reset, tokens } from './testMocks';

interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountId?: string;
  viaAccount?: boolean;
}

const acct = vi.hoisted(() => ({
  session: false,
  serverSignedOut: false,
  linked: true,
  appKey: null as string | null,
  oauth: null as Tokens | null,
  local: null as Tokens | null,
  set: null as Tokens | null,
  calls: [] as string[],
  revoked: [] as string[],
  returnKind: null as 'signin' | 'link' | null,
  returnError: null as string | null,
}));

vi.mock('../lib/storage', async () => (await import('./testMocks')).storageMock());
vi.mock('../lib/dropbox/api', async () => {
  const m = (await import('./testMocks')).apiMock();
  const set = m.dropbox.setTokens;
  m.dropbox.setTokens = (t: unknown) => {
    acct.set = t as Tokens | null;
    set(t);
  };
  Object.defineProperty(m.dropbox, 'viaAccount', { get: () => !!acct.set?.viaAccount });
  return m;
});
vi.mock('../lib/dropbox/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/dropbox/auth')>()),
  getAppKey: () => acct.appKey,
  completeSignInFromUrl: async () => acct.oauth,
  revokeToken: async (t: string) => void acct.revoked.push(t),
  loadTokens: () => acct.local,
}));
vi.mock('../lib/account/config', () => ({
  hasAccountSession: () => acct.session,
  passkeysSupported: () => true,
  SESSION_KEY: 'longbox.account',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_KEY: 'sb_publishable_x',
  FUNCTION_URL: 'https://example.supabase.co/functions/v1/longbox',
  LINK_NOTICE_KEY: 'longbox.account.linkNotice',
  providerReturnKind: () => acct.returnKind,
}));
vi.mock('../lib/account/client', () => {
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
  const linkedTo = () => (acct.linked ? { accountId: 'dbid:B', name: 'Account B', email: 'b@example.com', linkedAt: '' } : null);
  return {
    AccountError,
    async dropboxToken() {
      acct.calls.push('token');
      if (acct.serverSignedOut) throw new AccountError('signed_out', 'Sign in to your Longbox account again.');
      if (!acct.linked) throw new AccountError('dropbox_not_linked', 'No Dropbox yet.');
      return { accessToken: 'from-account', expiresAt: Date.now() + 3_600_000, accountId: 'dbid:B' };
    },
    async linkDropbox(refresh: string, appKey: string) {
      acct.calls.push(`link ${refresh} ${appKey}`);
      acct.linked = true;
      return { accessToken: 'linked', expiresAt: Date.now() + 3_600_000, accountId: 'dbid:B' };
    },
    async me() {
      acct.calls.push('me');
      if (acct.serverSignedOut) throw new AccountError('signed_out', 'Sign in again.');
      return { user: { id: 'u1', email: 'jason@example.com' }, member: { name: 'Jason', role: 'owner', since: '' }, dropbox: linkedTo(), appKey: 'ownerkey1234' };
    },
    async completeProviderReturn() {
      acct.calls.push(`return ${acct.returnKind}`);
      if (acct.returnError) throw new AccountError('expired', acct.returnError);
      acct.session = true;
      return acct.returnKind;
    },
    async signInWithPasskey() {
      acct.calls.push('passkey');
      acct.session = true;
    },
    async checkInvite(code: string) {
      acct.calls.push(`check ${code}`);
      return { kind: code.length === 8 ? 'recover' : 'join', label: null, expiresAt: '' };
    },
    async acceptInvite(code: string) {
      acct.calls.push(`accept ${code}`);
      acct.session = true;
    },
    async signOutHere() {
      acct.calls.push('sign out');
      acct.session = false;
    },
    async unlinkDropbox() {
      acct.calls.push('unlink');
      acct.linked = false;
    },
  };
});

type StoreHook = typeof import('./store').useStore;
async function freshPage(): Promise<StoreHook> {
  vi.resetModules();
  return (await import('./store')).useStore;
}

const STATE = '/Apps/Longbox/state.json';
const library = () => {
  remote.set(STATE, { body: JSON.stringify({ version: 1, settings: { roots: ['/Comics'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} }), rev: 1 });
  listings.set('/Comics', [{ id: 'id:s1', name: 'Saga 001.cbz', path: '/Comics/Saga 001.cbz' }]);
};

beforeEach(() => {
  reset();
  Object.assign(acct, { session: false, serverSignedOut: false, linked: true, appKey: null, oauth: null, local: null, set: null, calls: [], revoked: [], returnKind: null, returnError: null });
  tokens.signedIn = false;
  tokens.accountId = null;
});

describe('Longbox accounts on a device', () => {
  it('a new device signs in with a passkey and reads the account’s Dropbox, with no app key of its own', async () => {
    library();
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(useStore.getState().phase).toBe('setup');
    await useStore.getState().signInWithPasskey();
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    expect(acct.set).toMatchObject({ accessToken: 'from-account', refreshToken: '', viaAccount: true });
    expect(useStore.getState().member).toMatchObject({ name: 'Jason', role: 'owner', dropbox: { accountId: 'dbid:B' } });
    await vi.waitFor(() => expect(useStore.getState().files.map((f) => f.id)).toEqual(['id:s1']));
    await useStore.getState().saveNow();
  });

  it('a device coming back from Google or Apple finishes signing in and reads the account’s Dropbox', async () => {
    library();
    acct.returnKind = 'signin';
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(acct.calls.slice(0, 2)).toEqual(['return signin', 'me']);
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    expect(acct.set).toMatchObject({ accessToken: 'from-account', viaAccount: true });
    expect(useStore.getState().authError).toBeNull();
    await vi.waitFor(() => expect(useStore.getState().files.map((f) => f.id)).toEqual(['id:s1']));
    await useStore.getState().saveNow();
  });

  it('a Google or Apple sign-in that isn’t a member’s signs straight back out and says why', async () => {
    acct.returnKind = 'signin';
    acct.serverSignedOut = true;
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(acct.calls.slice(0, 3)).toEqual(['return signin', 'me', 'sign out']);
    expect(acct.session).toBe(false);
    expect(useStore.getState().phase).toBe('setup');
    expect(useStore.getState().authError).toMatch(/isn’t part of a Longbox account yet/);
  });

  it('a failed return from Google or Apple shows its reason and signs nothing in', async () => {
    acct.returnKind = 'signin';
    acct.returnError = 'That sign-in started in another browser or took too long. Try again from here.';
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(acct.session).toBe(false);
    expect(useStore.getState().authError).toBe(acct.returnError);
  });

  it('a device signs in with a code made on another, and reads the account’s Dropbox', async () => {
    library();
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(useStore.getState().phase).toBe('setup');
    await expect(useStore.getState().signInWithCode('nope')).rejects.toThrow(/8 letters and numbers/);
    expect(acct.calls).toEqual([]);
    expect(await useStore.getState().signInWithCode(' k7qm-4xwd ')).toBe('signed-in');
    expect(acct.calls.slice(0, 2)).toEqual(['check K7QM4XWD', 'accept K7QM4XWD']);
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    expect(acct.set).toMatchObject({ accessToken: 'from-account', viaAccount: true });
    await vi.waitFor(() => expect(useStore.getState().files.map((f) => f.id)).toEqual(['id:s1']));
    await useStore.getState().saveNow();
  });

  it('leaves an invite link pasted in place of a code to the join screen, signing nothing in', async () => {
    const useStore = await freshPage();
    await useStore.getState().boot();
    const invite = 'j'.repeat(43);
    expect(await useStore.getState().signInWithCode(`Join me: https://longbox-six.vercel.app/#/join/${invite}`)).toBe('join');
    expect(acct.calls).toEqual([`check ${invite}`]);
    expect(acct.session).toBe(false);
    expect(useStore.getState().phase).toBe('setup');
  });

  it('a reload carries on through the account, and signing out leaves its Dropbox for the other devices', async () => {
    library();
    acct.session = true;
    let useStore = await freshPage();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    expect(acct.calls).toContain('token');
    expect((await useStore.getState().signOut()) as string).toBe('done');
    expect(acct.revoked).toEqual([]);
    expect(acct.calls).toContain('sign out');
    expect(useStore.getState().phase).toBe('setup');
    expect(idb.get('state')).toBeUndefined();
    useStore = await freshPage();
    await useStore.getState().boot();
    expect(useStore.getState().phase).toBe('setup');
  });

  it('connecting Dropbox while signed in hands the connection to the account', async () => {
    library();
    acct.session = true;
    acct.linked = false;
    acct.appKey = 'ownerkey1234'; // kept when the connection came back with the account's key
    acct.oauth = acct.local = { accessToken: 'direct', refreshToken: 'refresh-new', expiresAt: Date.now() + 3_600_000, accountId: 'dbid:B' };
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(acct.calls).toContain('link refresh-new ownerkey1234');
    expect(acct.set).toMatchObject({ accessToken: 'linked', refreshToken: '', viaAccount: true });
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
  });

  it('asks a device to sign in again when its account was signed out elsewhere', async () => {
    acct.session = true;
    acct.serverSignedOut = true;
    const useStore = await freshPage();
    await useStore.getState().boot();
    expect(acct.calls).toContain('sign out');
    expect(useStore.getState().phase).toBe('setup');
    expect(useStore.getState().authError).toMatch(/Sign in again, with a sign-in code/);
  });

  it('leaves a device’s own connection alone until it’s kept with the account', async () => {
    library();
    acct.appKey = 'ownerkey1234';
    acct.linked = false;
    acct.local = { accessToken: 'direct', refreshToken: 'refresh-own', expiresAt: Date.now() + 3_600_000, accountId: 'dbid:B' };
    tokens.signedIn = true;
    tokens.accountId = 'dbid:B';
    const useStore = await freshPage();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    await useStore.getState().signInWithPasskey();
    expect(acct.calls).not.toContain('token');
    expect(acct.set).toBeNull();
    await useStore.getState().keepDropboxWithAccount();
    expect(acct.calls).toContain('link refresh-own ownerkey1234');
    expect(acct.set).toMatchObject({ viaAccount: true });
    expect(useStore.getState().member?.dropbox).toMatchObject({ accountId: 'dbid:B' });
    await useStore.getState().saveNow();
  });

  it('taking Dropbox off the account signs this device out of it', async () => {
    library();
    acct.session = true;
    const useStore = await freshPage();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().phase).toBe('ready'));
    await useStore.getState().removeDropboxFromAccount();
    expect(acct.calls).toContain('unlink');
    expect(useStore.getState().phase).toBe('signed-out');
    expect(useStore.getState().member?.dropbox).toBeNull();
  });
});
