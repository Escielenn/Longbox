/** Longbox accounts, server side: invite links, members, and Dropbox connections kept for each member. */
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_KEY_SETTING, CODE_LIMITS, handle, hashCode, keyedHash, maskEmail, type AuthUser, type Deps, type DropboxAccount, type InviteRow, type MemberRow } from './handler';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-10-21T12:00:00Z');
const OWNER = 'u-owner';

interface World {
  now: number;
  users: Map<string, AuthUser>;
  tokens: Map<string, string>; // access token -> user id
  members: Map<string, MemberRow>;
  invites: InviteRow[];
  links: Map<string, { refresh: string; account: DropboxAccount; appKey: string; at: string }>;
  settings: Map<string, string>;
  /** Refresh tokens Dropbox accepts, and those it has revoked. */
  dropboxGood: Set<string>;
  revokedAccess: string[];
  failSignIn: boolean;
  nextUser: number;
  attempts: Array<{ key: string; at: string }>;
  logs: Array<{ event: string; data: Record<string, unknown> }>;
}

const SECRET = 'test-code-secret';

let w: World;

function deps(): Deps {
  return {
    now: () => w.now,
    codeSecret: SECRET,
    attempts: {
      failures: async (key, since) => w.attempts.filter((a) => a.key === key && a.at >= since).length,
      async fail(key, at) {
        w.attempts.push({ key, at });
      },
    },
    log(event, data) {
      w.logs.push({ event, data });
    },
    async userFromToken(token) {
      const id = w.tokens.get(token);
      return id ? (w.users.get(id) ?? null) : null;
    },
    passkeysEnabled: async () => true,
    db: {
      member: async (id) => w.members.get(id) ?? null,
      members: async () => [...w.members.values()],
      async insertMember(row) {
        w.members.set(row.user_id, { ...row, created_at: new Date(w.now).toISOString() });
      },
      findInvite: async (h) => w.invites.find((i) => i.code_hash === h) ?? null,
      async claimInvite(h, nowIso) {
        const i = w.invites.find((x) => x.code_hash === h && !x.used_at && !x.revoked_at && Date.parse(x.expires_at) > Date.parse(nowIso));
        if (!i) return null;
        i.used_at = nowIso;
        return { ...i };
      },
      async releaseInvite(id) {
        const i = w.invites.find((x) => x.id === id)!;
        i.used_at = null;
        i.used_by = null;
      },
      async finishInvite(id, userId) {
        w.invites.find((x) => x.id === id)!.used_by = userId;
      },
      async insertInvite(row) {
        const inv: InviteRow = { ...row, id: `inv-${w.invites.length + 1}`, created_at: new Date(w.now).toISOString(), used_at: null, used_by: null, revoked_at: null };
        w.invites.push(inv);
        return inv;
      },
      invites: async () => [...w.invites].reverse(),
      async revokeInvite(id, nowIso) {
        const i = w.invites.find((x) => x.id === id && !x.used_at);
        if (i) i.revoked_at = nowIso;
      },
      async revokeOwnCodes(userId, nowIso) {
        for (const i of w.invites) {
          if (i.kind === 'recover' && i.user_id === userId && i.created_by === userId && !i.used_at && !i.revoked_at && Date.parse(i.expires_at) > Date.parse(nowIso)) i.revoked_at = nowIso;
        }
      },
      async dropboxInfo(id) {
        const l = w.links.get(id);
        return l ? { account_id: l.account.accountId, account_name: l.account.name, account_email: l.account.email, app_key: l.appKey, linked_at: l.at } : null;
      },
      async dropboxSecret(id) {
        const l = w.links.get(id);
        return l ? { refresh_token: l.refresh, app_key: l.appKey, account_id: l.account.accountId } : null;
      },
      async saveDropbox(id, refresh, account, appKey) {
        w.links.set(id, { refresh, account, appKey, at: new Date(w.now).toISOString() });
      },
      async forgetDropbox(id) {
        w.links.delete(id);
      },
      setting: async (k) => w.settings.get(k) ?? null,
      async setSetting(k, v) {
        w.settings.set(k, v);
      },
    },
    auth: {
      async createUser(email) {
        if ([...w.users.values()].some((u) => u.email === email)) return 'exists';
        const id = `u-${++w.nextUser}`;
        w.users.set(id, { id, email });
        return { id };
      },
      async signInToken(email) {
        if (w.failSignIn) throw new Error('auth is away');
        return `hash-for-${email}`;
      },
      user: async (id) => w.users.get(id) ?? null,
      users: async () => [...w.users.values()],
      async deleteUser(id) {
        w.users.delete(id);
        w.members.delete(id);
        w.links.delete(id);
        for (const i of w.invites) if (i.used_by === id) i.used_by = null;
        w.invites = w.invites.filter((i) => i.user_id !== id);
      },
    },
    dropbox: {
      async refresh(refresh, appKey) {
        if (!w.dropboxGood.has(refresh)) return { error: 'invalid_grant', revoked: true };
        return { accessToken: `access:${refresh}:${appKey}`, expiresIn: 14400 };
      },
      async account(access) {
        const who = access.split(':')[1];
        return { accountId: `dbid:${who}`, name: `Name ${who}`, email: `${who}@dropbox.test` };
      },
      async revoke(access) {
        w.revokedAccess.push(access);
        w.dropboxGood.delete(access.split(':')[1]);
      },
    },
  };
}

async function call(path: string, body: unknown = {}, token?: string, origin = 'https://longbox-six.vercel.app', address = '203.0.113.7') {
  const res = await handle(
    new Request(`https://x.supabase.co/functions/v1/longbox${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin, 'x-forwarded-for': address, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }),
    deps(),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers };
}

async function addInvite(code: string, over: Partial<InviteRow> = {}) {
  const inv: InviteRow = {
    id: `seed-${w.invites.length + 1}`,
    code_hash: await hashCode(code),
    kind: 'join',
    label: null,
    role: 'member',
    user_id: null,
    created_by: OWNER,
    created_at: new Date(w.now).toISOString(),
    expires_at: new Date(w.now + 7 * DAY).toISOString(),
    used_at: null,
    used_by: null,
    revoked_at: null,
    ...over,
  };
  w.invites.push(inv);
  return inv;
}

/** Sign someone in: an access token for their user id. */
function tokenFor(userId: string): string {
  const t = `token-${userId}`;
  w.tokens.set(t, userId);
  return t;
}

const CODE = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

beforeEach(() => {
  w = {
    now: T0,
    users: new Map([[OWNER, { id: OWNER, email: 'jason@example.com' }]]),
    tokens: new Map(),
    members: new Map([[OWNER, { user_id: OWNER, name: 'Jason', role: 'owner', invited_by: null, created_at: '2026-10-20T00:00:00Z' }]]),
    invites: [],
    links: new Map(),
    settings: new Map(),
    dropboxGood: new Set(),
    revokedAccess: [],
    failSignIn: false,
    nextUser: 0,
    attempts: [],
    logs: [],
  };
});

describe('invite links', () => {
  it('says what a link is for while it’s good, and why it isn’t when it’s not', async () => {
    await addInvite(CODE, { label: 'For Becca' });
    expect((await call('/invite/check', { code: CODE })).body).toMatchObject({ kind: 'join', label: 'For Becca' });
    expect((await call('/invite/check', { code: 'x'.repeat(43) })).body.error).toBe('invite_not_found');
    expect((await call('/invite/check', { code: 'short' })).body.error).toBe('invite_not_found');
    await addInvite('b'.repeat(43), { expires_at: new Date(T0 - 1).toISOString() });
    await addInvite('c'.repeat(43), { used_at: new Date(T0).toISOString() });
    await addInvite('d'.repeat(43), { revoked_at: new Date(T0).toISOString() });
    expect((await call('/invite/check', { code: 'b'.repeat(43) })).body.error).toBe('invite_expired');
    expect((await call('/invite/check', { code: 'c'.repeat(43) })).body.error).toBe('invite_used');
    expect((await call('/invite/check', { code: 'd'.repeat(43) })).body.error).toBe('invite_revoked');
  });

  it('makes an account and signs it in once, with the role the link gives', async () => {
    await addInvite(CODE, { role: 'owner', created_by: null });
    const r = await call('/invite/accept', { code: CODE, name: ' Jason D. Batt ', email: 'New@Example.com ' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ email: 'new@example.com', tokenHash: 'hash-for-new@example.com' });
    const id = [...w.users.values()].find((u) => u.email === 'new@example.com')!.id;
    expect(w.members.get(id)).toMatchObject({ name: 'Jason D. Batt', role: 'owner' });
    expect(w.invites[0]).toMatchObject({ used_by: id });
    expect((await call('/invite/accept', { code: CODE, name: 'Again', email: 'again@example.com' })).body.error).toBe('invite_used');
  });

  it('asks for a name and an email, and uses the link up when the email is taken', async () => {
    await addInvite(CODE);
    expect((await call('/invite/accept', { code: CODE, email: 'a@example.com' })).body.error).toBe('name_needed');
    expect((await call('/invite/accept', { code: CODE, name: 'A', email: 'not an email' })).body.error).toBe('email_needed');
    const taken = await call('/invite/accept', { code: CODE, name: 'A', email: 'jason@example.com' });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe('email_exists');
    // So one link can't be used to find out which emails have accounts.
    expect((await call('/invite/check', { code: CODE })).body.error).toBe('invite_used');
    expect((await call('/invite/accept', { code: CODE, name: 'B', email: 'b@example.com' })).body.error).toBe('invite_used');
  });

  it('undoes an account it couldn’t sign in, so the link can be tried again', async () => {
    await addInvite(CODE);
    w.failSignIn = true;
    expect((await call('/invite/accept', { code: CODE, name: 'A', email: 'a@example.com' })).status).toBe(500);
    expect([...w.users.values()].some((u) => u.email === 'a@example.com')).toBe(false);
    w.failSignIn = false;
    expect((await call('/invite/accept', { code: CODE, name: 'A', email: 'a@example.com' })).status).toBe(200);
  });

  it('signs a member in again with a sign-in link, to save a new passkey', async () => {
    w.users.set('u-9', { id: 'u-9', email: 'becca@example.com' });
    w.members.set('u-9', { user_id: 'u-9', name: 'Becca', role: 'member', invited_by: OWNER, created_at: '' });
    await addInvite(CODE, { kind: 'recover', user_id: 'u-9' });
    // It says whose account it opens, with most of the email hidden.
    expect((await call('/invite/check', { code: CODE })).body).toMatchObject({ kind: 'recover', account: { name: 'Becca', email: 'b***@example.com' } });
    expect((await call('/invite/accept', { code: CODE })).body).toEqual({ email: 'becca@example.com', tokenHash: 'hash-for-becca@example.com' });
  });
});

describe('a member’s Dropbox connection', () => {
  it('turns away a request without a member’s sign-in', async () => {
    expect((await call('/me')).status).toBe(401);
    expect((await call('/dropbox/token', {}, 'nonsense')).body.error).toBe('signed_out');
    w.users.set('u-x', { id: 'u-x', email: 'x@example.com' });
    expect((await call('/me', {}, tokenFor('u-x'))).body.error).toBe('not_member');
  });

  it('keeps the connection, hands out access tokens, and shares the owner’s app key', async () => {
    const t = tokenFor(OWNER);
    expect((await call('/me', {}, t)).body).toMatchObject({ member: { name: 'Jason', role: 'owner' }, dropbox: null, appKey: null });
    expect((await call('/dropbox/token', {}, t)).body.error).toBe('dropbox_not_linked');
    w.dropboxGood.add('r1');
    const linked = await call('/dropbox/link', { refreshToken: 'r1', appKey: 'ownerkey1234' }, t);
    expect(linked.body).toMatchObject({ accessToken: 'access:r1:ownerkey1234', expiresIn: 14400, dropbox: { accountId: 'dbid:r1', name: 'Name r1' } });
    expect(w.settings.get(APP_KEY_SETTING)).toBe('ownerkey1234');
    expect((await call('/dropbox/token', {}, t)).body).toEqual({ accessToken: 'access:r1:ownerkey1234', expiresIn: 14400, accountId: 'dbid:r1' });
    const me = await call('/me', {}, t);
    expect(me.body).toMatchObject({ dropbox: { accountId: 'dbid:r1', email: 'r1@dropbox.test' }, appKey: 'ownerkey1234' });
    expect(JSON.stringify(me.body)).not.toContain('"r1"'); // the refresh token never comes back

    // Another member gets the owner's app key to connect with; theirs doesn't replace it.
    w.users.set('u-2', { id: 'u-2', email: 'two@example.com' });
    w.members.set('u-2', { user_id: 'u-2', name: 'Two', role: 'member', invited_by: OWNER, created_at: '' });
    const t2 = tokenFor('u-2');
    expect((await call('/me', {}, t2)).body.appKey).toBe('ownerkey1234');
    w.dropboxGood.add('r2');
    await call('/dropbox/link', { refreshToken: 'r2', appKey: 'otherkey5678' }, t2);
    expect(w.settings.get(APP_KEY_SETTING)).toBe('ownerkey1234');
  });

  it('won’t keep a connection Dropbox turns down, and forgets one Dropbox revoked', async () => {
    const t = tokenFor(OWNER);
    expect((await call('/dropbox/link', { refreshToken: 'bad', appKey: 'ownerkey1234' }, t)).body.error).toBe('dropbox_revoked');
    expect((await call('/dropbox/link', { refreshToken: 'r1', appKey: 'no!' }, t)).body.error).toBe('bad_request');
    w.dropboxGood.add('r1');
    await call('/dropbox/link', { refreshToken: 'r1', appKey: 'ownerkey1234' }, t);
    w.dropboxGood.delete('r1'); // revoked in Dropbox's settings
    const r = await call('/dropbox/token', {}, t);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('dropbox_revoked');
    expect(w.links.has(OWNER)).toBe(false);
  });

  it('disconnects Dropbox from the account, turning the token off at Dropbox', async () => {
    const t = tokenFor(OWNER);
    w.dropboxGood.add('r1');
    await call('/dropbox/link', { refreshToken: 'r1', appKey: 'ownerkey1234' }, t);
    expect((await call('/dropbox/unlink', {}, t)).body).toEqual({ ok: true });
    expect(w.revokedAccess).toEqual(['access:r1:ownerkey1234']);
    expect(w.links.has(OWNER)).toBe(false);
  });
});

describe('the owner’s people', () => {
  it('lets only the owner make invite links, which then work', async () => {
    w.users.set('u-2', { id: 'u-2', email: 'two@example.com' });
    w.members.set('u-2', { user_id: 'u-2', name: 'Two', role: 'member', invited_by: OWNER, created_at: '' });
    expect((await call('/invites/create', {}, tokenFor('u-2'))).body.error).toBe('owner_only');
    const made = await call('/invites/create', { label: 'For Becca' }, tokenFor(OWNER));
    expect(made.body).toMatchObject({ kind: 'join', expiresAt: new Date(T0 + 7 * DAY).toISOString() });
    const code = made.body.code as string;
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Kept as an HMAC with the server's secret, not a plain hash anyone could recompute.
    expect(w.invites[0].code_hash).toBe(await keyedHash(code, SECRET));
    expect(w.invites[0].code_hash).not.toBe(await hashCode(code));
    expect(JSON.stringify(w.invites)).not.toContain(code);
    expect((await call('/invite/accept', { code, name: 'Becca', email: 'becca@example.com' })).status).toBe(200);
    expect([...w.members.values()].find((m) => m.name === 'Becca')).toMatchObject({ role: 'member', invited_by: OWNER });
  });

  it('lets anyone make a sign-in code for themselves, and only the owner a link for someone else', async () => {
    w.users.set('u-2', { id: 'u-2', email: 'two@example.com' });
    w.members.set('u-2', { user_id: 'u-2', name: 'Two', role: 'member', invited_by: OWNER, created_at: '' });
    const t2 = tokenFor('u-2');
    expect((await call('/invites/create', { kind: 'recover', userId: OWNER }, t2)).body.error).toBe('owner_only');
    const own = await call('/invites/create', { kind: 'recover' }, t2);
    expect(own.body.kind).toBe('recover');
    expect((await call('/invite/accept', { code: own.body.code })).body).toMatchObject({ email: 'two@example.com' });
    const mine = await call('/invites/create', { kind: 'recover' }, tokenFor(OWNER));
    expect((await call('/invite/accept', { code: mine.body.code })).body).toMatchObject({ email: 'jason@example.com' });
  });

  it('makes your own sign-in code short enough to type, good once for 15 minutes', async () => {
    const t = tokenFor(OWNER);
    const made = await call('/invites/create', { kind: 'recover' }, t);
    const code = made.body.code as string;
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(made.body.expiresAt).toBe(new Date(T0 + 15 * 60_000).toISOString());
    expect(JSON.stringify(w.invites)).not.toContain(code);
    // Typed any way at all: lower case, a dash, spaces, an O for a 0 or an l for a 1.
    const typed = ` ${code.slice(0, 4).toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l')} - ${code.slice(4)} `;
    expect((await call('/invite/check', { code: typed })).body).toMatchObject({ kind: 'recover' });
    w.now = T0 + 14 * 60_000;
    expect((await call('/invite/accept', { code: typed })).body).toEqual({ email: 'jason@example.com', tokenHash: 'hash-for-jason@example.com' });
    // A typed code that doesn't work gets the same answer whatever the reason, so guesses learn nothing.
    const again = await call('/invite/accept', { code });
    expect(again.body).toMatchObject({ error: 'invite_not_found', message: expect.stringMatching(/doesn’t work/) });

    const late = await call('/invites/create', { kind: 'recover' }, t);
    w.now += 15 * 60_000 + 1;
    expect((await call('/invite/accept', { code: late.body.code })).body).toMatchObject({ error: 'invite_not_found', message: expect.stringMatching(/15 minutes/) });
    expect((await call('/invite/check', { code: 'ZZZZ-ZZZZ' })).body).toMatchObject({ error: 'invite_not_found', message: expect.stringMatching(/typed it right/) });
    expect((await call('/invite/check', { code: 'UUUU-UUUU' })).status).toBe(400);
  });

  it('takes a whole invite link pasted in place of the code', async () => {
    await addInvite(CODE, { label: 'For Becca' });
    expect((await call('/invite/check', { code: `Here you go: https://longbox-six.vercel.app/#/join/${CODE}` })).body).toMatchObject({ kind: 'join', label: 'For Becca' });
    const mine = await call('/invites/create', { kind: 'recover' }, tokenFor(OWNER));
    expect((await call('/invite/accept', { code: `https://longbox-six.vercel.app/#/join/${mine.body.code}` })).status).toBe(200);
  });

  it('makes a sign-in link for a member, good for a day', async () => {
    w.users.set('u-2', { id: 'u-2', email: 'two@example.com' });
    w.members.set('u-2', { user_id: 'u-2', name: 'Two', role: 'member', invited_by: OWNER, created_at: '' });
    const t = tokenFor(OWNER);
    expect((await call('/invites/create', { kind: 'recover', userId: 'u-nobody' }, t)).body.error).toBe('member_not_found');
    const made = await call('/invites/create', { kind: 'recover', userId: 'u-2' }, t);
    expect(made.body.expiresAt).toBe(new Date(T0 + DAY).toISOString());
    w.now = T0 + DAY + 1;
    expect((await call('/invite/accept', { code: made.body.code })).body.error).toBe('invite_expired');
  });

  it('lists people and links, withdraws a link, and removes a member', async () => {
    const t = tokenFor(OWNER);
    const a = await call('/invites/create', { label: 'Becca' }, t);
    await call('/invite/accept', { code: a.body.code, name: 'Becca', email: 'becca@example.com' });
    const b = await call('/invites/create', { label: 'Sam' }, t);
    await call('/invites/create', { kind: 'recover' }, t);
    const list = await call('/invites/list', {}, t);
    const becca = (list.body.members as Array<{ name: string; email: string; userId: string }>).find((m) => m.name === 'Becca')!;
    expect(becca.email).toBe('becca@example.com');
    expect(list.body.invites).toEqual([
      expect.objectContaining({ kind: 'recover', forName: 'Jason', own: true }),
      expect.objectContaining({ label: 'Sam', usedAt: null, expired: false, own: false }),
      expect.objectContaining({ label: 'Becca', usedBy: 'Becca' }),
    ]);
    await call('/invites/revoke', { id: b.body.id }, t);
    expect((await call('/invite/check', { code: b.body.code })).body.error).toBe('invite_revoked');

    expect((await call('/members/remove', { userId: OWNER }, t)).body.error).toBe('owner_stays');
    w.dropboxGood.add('rb');
    await call('/dropbox/link', { refreshToken: 'rb', appKey: 'ownerkey1234' }, tokenFor(becca.userId));
    expect((await call('/members/remove', { userId: becca.userId }, t)).body).toEqual({ ok: true });
    expect(w.members.has(becca.userId)).toBe(false);
    expect(w.revokedAccess).toEqual(['access:rb:ownerkey1234']);
  });
});

describe('requests', () => {
  it('answers the Longbox site’s preflight, and nobody else’s', async () => {
    const pre = await handle(new Request('https://x.supabase.co/functions/v1/longbox/me', { method: 'OPTIONS', headers: { origin: 'https://longbox-six.vercel.app' } }), deps());
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://longbox-six.vercel.app');
    expect((await call('/health', {}, undefined, 'https://evil.example')).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('checks health over GET or POST, and turns away other methods and unknown paths', async () => {
    const get = await handle(new Request('https://x.supabase.co/longbox/health'), deps());
    expect(await get.json()).toEqual({ ok: true, passkeys: true });
    expect((await handle(new Request('https://x.supabase.co/longbox/me', { method: 'GET' }), deps())).status).toBe(405);
    expect((await call('/nope')).status).toBe(404);
    const bad = await handle(new Request('https://x.supabase.co/longbox/me', { method: 'POST', body: '{nope' }), deps());
    expect(bad.status).toBe(400);
  });
});

describe('guessing codes', () => {
  it('turns an address away after too many codes that didn’t work, and others still get through', async () => {
    await addInvite(CODE);
    for (let i = 0; i < CODE_LIMITS.perAddress; i++) {
      expect((await call('/invite/check', { code: `ABCD-${String(i).padStart(4, '0')}` })).status).toBe(404);
    }
    const limited = await call('/invite/check', { code: CODE });
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe('too_many_tries');
    expect((await call('/invite/accept', { code: CODE, name: 'A', email: 'a@example.com' })).status).toBe(429);
    // Someone else, elsewhere, is unaffected; and the window passes.
    expect((await call('/invite/check', { code: CODE }, undefined, undefined, '198.51.100.1')).status).toBe(200);
    w.now += CODE_LIMITS.windowMinutes * 60_000 + 1;
    expect((await call('/invite/check', { code: CODE })).status).toBe(200);
    expect(w.logs.filter((l) => l.event === 'code_failed')).toHaveLength(CODE_LIMITS.perAddress);
  });

  it('stops everyone for a while when codes fail from all over', async () => {
    await addInvite(CODE);
    for (let i = 0; i < CODE_LIMITS.overall; i++) w.attempts.push({ key: 'all', at: new Date(w.now).toISOString() });
    expect((await call('/invite/check', { code: CODE }, undefined, undefined, '198.51.100.9')).status).toBe(429);
  });

  it('keeps only your newest sign-in code working', async () => {
    const t = tokenFor(OWNER);
    const first = await call('/invites/create', { kind: 'recover' }, t);
    const second = await call('/invites/create', { kind: 'recover' }, t);
    expect((await call('/invite/check', { code: first.body.code })).status).toBe(404);
    expect((await call('/invite/check', { code: second.body.code })).status).toBe(200);
  });

  it('still finds links made before codes were keyed', async () => {
    await addInvite(CODE); // kept as plain SHA-256, the way older links were
    expect((await call('/invite/check', { code: CODE })).status).toBe(200);
    expect((await call('/invite/accept', { code: CODE, name: 'A', email: 'a@example.com' })).status).toBe(200);
  });

  it('logs codes made and used', async () => {
    const t = tokenFor(OWNER);
    const made = await call('/invites/create', { kind: 'recover' }, t);
    await call('/invite/accept', { code: made.body.code });
    expect(w.logs.map((l) => l.event)).toEqual(['code_made', 'code_used']);
  });

  it('hides most of an email', () => {
    expect(maskEmail('becca@example.com')).toBe('b***@example.com');
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail('nope')).toBeNull();
  });
});
