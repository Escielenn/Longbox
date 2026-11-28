/**
 * The longbox Edge Function: Longbox accounts.
 *
 * Invite-only. The owner makes invite links; someone opening one creates an
 * account (Supabase Auth, signed in at once through a one-time token, no
 * email sent) and saves a passkey. Each member's Dropbox connection is kept
 * here: the refresh token goes into Vault and never leaves this function,
 * which hands signed-in devices short-lived access tokens instead. So a new
 * device only signs in (with a passkey, or a sign-in code made on a device
 * that's signed in already); it never asks for the Dropbox app key or
 * connects Dropbox again.
 *
 * A code is an invite link's long code or a typed sign-in code (codes.ts);
 * check and accept take either, or a pasted link with one inside.
 *
 *   GET|POST /health                          anyone       { ok, passkeys }
 *   POST /invite/check   { code }             anyone       { kind, label, expiresAt, account? }
 *   POST /invite/accept  { code, name, email } anyone      { email, tokenHash }
 *   POST /me                                  signed in    { user, member, dropbox, appKey }
 *   POST /dropbox/link   { refreshToken, appKey } signed in { accessToken, expiresIn, dropbox }
 *   POST /dropbox/token                       signed in    { accessToken, expiresIn, accountId }
 *   POST /dropbox/unlink                      signed in    { ok }
 *   POST /invites/create { kind, label?, userId? } owner (or a member's own sign-in code) { code, id, kind, expiresAt }
 *   POST /invites/list                        owner        { invites, members }
 *   POST /invites/revoke { id }               owner        { ok }
 *   POST /members/remove { userId }           owner        { ok }
 *
 * The two "anyone" code routes count failed codes per address and overall
 * and turn callers away for a while after too many (CODE_LIMITS), so codes
 * can't be guessed by brute force. Codes are kept as an HMAC keyed with a
 * server-only secret, so a copy of the invites table doesn't give them away.
 *
 * Everything it touches comes in through Deps, so the logic runs (and is
 * tested) without Supabase or Dropbox. index.ts wires up the real ones.
 */
import { newCode, newShortCode, readCode, SIGN_IN_CODE_MINUTES } from './codes.ts';

export type Role = 'owner' | 'member';

export interface MemberRow {
  user_id: string;
  name: string;
  role: Role;
  invited_by: string | null;
  created_at: string;
}

export interface InviteRow {
  id: string;
  code_hash: string;
  kind: 'join' | 'recover';
  label: string | null;
  role: Role;
  user_id: string | null;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  revoked_at: string | null;
}

export interface DropboxInfo {
  account_id: string;
  account_name: string | null;
  account_email: string | null;
  app_key: string;
  linked_at: string;
}

export interface DropboxSecret {
  refresh_token: string;
  app_key: string;
  account_id: string;
}

export interface AuthUser {
  id: string;
  email: string | null;
  last_sign_in_at?: string | null;
}

export interface Deps {
  now(): number;
  /** The server-only key codes are hashed with (HMAC); null for plain SHA-256. */
  codeSecret: string | null;
  /** Failed code attempts: how many under a key since a time, and noting one more. */
  attempts: {
    failures(key: string, sinceIso: string): Promise<number>;
    fail(key: string, nowIso: string): Promise<void>;
  };
  /** A security event for the logs (failed and used codes, admin actions, Dropbox links). */
  log(event: string, data: Record<string, unknown>): void;
  /** The signed-in user an access token belongs to, or null. */
  userFromToken(token: string): Promise<AuthUser | null>;
  passkeysEnabled(): Promise<boolean>;
  db: {
    member(userId: string): Promise<MemberRow | null>;
    members(): Promise<MemberRow[]>;
    insertMember(row: Omit<MemberRow, 'created_at'>): Promise<void>;
    findInvite(codeHash: string): Promise<InviteRow | null>;
    /** Marks the invite used if it's still good (unused, not revoked, not expired), atomically; null when it isn't. */
    claimInvite(codeHash: string, nowIso: string): Promise<InviteRow | null>;
    releaseInvite(id: string): Promise<void>;
    finishInvite(id: string, userId: string): Promise<void>;
    insertInvite(row: Omit<InviteRow, 'id' | 'created_at' | 'used_at' | 'used_by' | 'revoked_at'>): Promise<InviteRow>;
    invites(): Promise<InviteRow[]>;
    revokeInvite(id: string, nowIso: string): Promise<void>;
    /** Withdraws a member's own sign-in codes that are still good, so only the newest works. */
    revokeOwnCodes(userId: string, nowIso: string): Promise<void>;
    dropboxInfo(userId: string): Promise<DropboxInfo | null>;
    dropboxSecret(userId: string): Promise<DropboxSecret | null>;
    saveDropbox(userId: string, refreshToken: string, account: DropboxAccount, appKey: string): Promise<void>;
    forgetDropbox(userId: string): Promise<void>;
    setting(key: string): Promise<string | null>;
    setSetting(key: string, value: string): Promise<void>;
  };
  auth: {
    /** A new, confirmed user; 'exists' when the email already has an account. */
    createUser(email: string, name: string): Promise<{ id: string } | 'exists'>;
    /** A one-time sign-in token (the hash the client verifies), without sending any email. */
    signInToken(email: string): Promise<string>;
    user(id: string): Promise<AuthUser | null>;
    users(): Promise<AuthUser[]>;
    deleteUser(id: string): Promise<void>;
  };
  dropbox: {
    refresh(refreshToken: string, appKey: string): Promise<{ accessToken: string; expiresIn: number } | { error: string; revoked: boolean }>;
    account(accessToken: string): Promise<DropboxAccount>;
    revoke(accessToken: string): Promise<void>;
  };
}

export interface DropboxAccount {
  accountId: string;
  name: string | null;
  email: string | null;
}

export const APP_KEY_SETTING = 'dropbox_app_key';
const DAY = 24 * 60 * 60 * 1000;
export const INVITE_DAYS = { join: 7, recover: 1 } as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const APP_KEY_RE = /^[a-z0-9]{10,20}$/i;

/** Failed codes allowed in a window: per address, and from everyone together. */
export const CODE_LIMITS = { windowMinutes: 15, perAddress: 10, overall: 300 } as const;

export const DEFAULT_ORIGINS = ['https://longbox-six.vercel.app', 'http://localhost:5173', 'http://localhost:4173'];

class Problem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The plain SHA-256 a code was kept as before codes were keyed; still found, so older links keep working. */
export async function hashCode(code: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));
}

/** How a code is kept: HMAC-SHA-256 with the server-only secret (or plain SHA-256 without one). */
export async function keyedHash(code: string, secret: string | null): Promise<string> {
  if (!secret) return hashCode(code);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(code)));
}

/** The hash an existing invite is kept under: the keyed one, or the older plain one. */
async function locate(deps: Deps, code: string): Promise<string> {
  const keyed = await keyedHash(code, deps.codeSecret);
  if (!deps.codeSecret || (await deps.db.findInvite(keyed))) return keyed;
  const plain = await hashCode(code);
  return (await deps.db.findInvite(plain)) ? plain : keyed;
}

/** The caller's address as the platform reports it (its first x-forwarded-for entry). */
function addressOf(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (fwd || req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
}

/** Turns the caller away when too many codes have failed lately, from them or from everyone. */
async function checkCodeLimit(deps: Deps, address: string, now: number) {
  const since = new Date(now - CODE_LIMITS.windowMinutes * 60_000).toISOString();
  const [mine, all] = await Promise.all([deps.attempts.failures(`addr:${address}`, since), deps.attempts.failures('all', since)]);
  if (mine >= CODE_LIMITS.perAddress || all >= CODE_LIMITS.overall) {
    deps.log('code_limited', { address, mine, all });
    throw new Problem(429, 'too_many_tries', `Too many codes that didn’t work. Wait ${CODE_LIMITS.windowMinutes} minutes and try again.`);
  }
}

async function noteCodeFailure(deps: Deps, address: string, nowIso: string, why: string) {
  deps.log('code_failed', { address, why });
  await Promise.all([deps.attempts.fail(`addr:${address}`, nowIso), deps.attempts.fail('all', nowIso)]);
}

/** An email with most of it hidden, to show whose account a code signs in to: b***@example.com. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at < 1) return null;
  return `${email[0]}***${email.slice(at)}`;
}

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

/** Why a code doesn't work, in the words for what the person has: a typed sign-in code, or a link. */
async function inviteProblem(deps: Deps, hash: string, typed: boolean): Promise<Problem> {
  const inv = await deps.db.findInvite(hash);
  // A typed code gets one answer whatever the reason, so guessing one teaches nothing.
  if (typed) {
    return new Problem(
      404,
      'invite_not_found',
      `That sign-in code doesn’t work. Check you typed it right; each one works once, for ${SIGN_IN_CODE_MINUTES} minutes. If it still doesn’t, make a new one.`,
    );
  }
  if (!inv) return new Problem(404, 'invite_not_found', 'This invite link isn’t one Longbox knows. Check you have the whole link.');
  if (inv.revoked_at) return new Problem(410, 'invite_revoked', 'This invite link was withdrawn. Ask for a new one.');
  if (inv.used_at) return new Problem(410, 'invite_used', 'This invite link has already been used. Ask for a new one.');
  return new Problem(410, 'invite_expired', 'This invite link has expired. Ask for a new one.');
}

/** The code a request carries, or why there isn't one. */
function codeOf(body: Body) {
  const read = readCode(body.code);
  if (!read) throw new Problem(400, 'invite_not_found', 'That isn’t a whole sign-in code or invite link. A sign-in code has 8 letters and numbers, like K7QM-4XWD.');
  return read;
}

function goodInvite(inv: InviteRow, now: number): boolean {
  return !inv.used_at && !inv.revoked_at && Date.parse(inv.expires_at) > now;
}

async function signedIn(req: Request, deps: Deps): Promise<{ user: AuthUser; member: MemberRow }> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
  const user = m ? await deps.userFromToken(m[1].trim()) : null;
  if (!user) throw new Problem(401, 'signed_out', 'Sign in to your Longbox account again.');
  const member = await deps.db.member(user.id);
  if (!member) throw new Problem(403, 'not_member', 'This account isn’t a member of this Longbox.');
  return { user, member };
}

function ownerOnly(member: MemberRow) {
  if (member.role !== 'owner') throw new Problem(403, 'owner_only', 'Only the owner of this Longbox can do that.');
}

/** A fresh access token for a member's Dropbox; a revoked connection is forgotten. */
async function accessFor(deps: Deps, userId: string): Promise<{ accessToken: string; expiresIn: number; secret: DropboxSecret }> {
  const secret = await deps.db.dropboxSecret(userId);
  if (!secret) throw new Problem(404, 'dropbox_not_linked', 'Your account doesn’t have a Dropbox connection yet.');
  const r = await deps.dropbox.refresh(secret.refresh_token, secret.app_key);
  if ('error' in r) {
    if (r.revoked) {
      await deps.db.forgetDropbox(userId);
      throw new Problem(409, 'dropbox_revoked', 'Your Dropbox connection was turned off in Dropbox. Connect Dropbox again.');
    }
    throw new Problem(502, 'dropbox_unavailable', `Dropbox didn’t answer (${r.error}). Try again in a moment.`);
  }
  return { accessToken: r.accessToken, expiresIn: r.expiresIn, secret };
}

type Body = Record<string, unknown>;

async function route(path: string, req: Request, body: Body, deps: Deps): Promise<unknown> {
  const now = deps.now();
  const address = addressOf(req);
  const nowIso = new Date(now).toISOString();
  switch (path) {
    case '/health':
      return { ok: true, passkeys: await deps.passkeysEnabled() };

    case '/invite/check': {
      await checkCodeLimit(deps, address, now);
      const { code, typed } = codeOf(body);
      const hash = await locate(deps, code);
      const inv = await deps.db.findInvite(hash);
      if (!inv || !goodInvite(inv, now)) {
        await noteCodeFailure(deps, address, nowIso, 'check');
        throw await inviteProblem(deps, hash, typed);
      }
      // A sign-in code says whose account it opens, so nobody is signed in to someone else's without knowing.
      let account: { name: string | null; email: string | null } | undefined;
      if (inv.kind === 'recover' && inv.user_id) {
        const [m, u] = await Promise.all([deps.db.member(inv.user_id), deps.auth.user(inv.user_id)]);
        account = { name: m?.name ?? null, email: maskEmail(u?.email ?? null) };
      }
      return { kind: inv.kind, label: inv.label, expiresAt: inv.expires_at, ...(account ? { account } : {}) };
    }

    case '/invite/accept': {
      await checkCodeLimit(deps, address, now);
      const { code, typed } = codeOf(body);
      const hash = await locate(deps, code);
      const peek = await deps.db.findInvite(hash);
      if (!peek || !goodInvite(peek, now)) {
        await noteCodeFailure(deps, address, nowIso, 'accept');
        throw await inviteProblem(deps, hash, typed);
      }
      let name: string | null = null;
      let email: string | null = null;
      if (peek.kind === 'join') {
        name = text(body.name, 80);
        email = text(body.email, 254)?.toLowerCase() ?? null;
        if (!name) throw new Problem(400, 'name_needed', 'Add your name.');
        if (!email || !EMAIL_RE.test(email)) throw new Problem(400, 'email_needed', 'Add your email address.');
      }
      // Claimed before anything is created, so the same link can't make two accounts.
      const inv = await deps.db.claimInvite(hash, nowIso);
      if (!inv) throw await inviteProblem(deps, hash, typed);
      let created: string | null = null;
      let keepClaimed = false;
      try {
        let userId: string;
        if (inv.kind === 'join') {
          const made = await deps.auth.createUser(email!, name!);
          if (made === 'exists') {
            // The link is used up either way, so one link can't be used to test which emails have accounts.
            keepClaimed = true;
            deps.log('join_email_taken', { address, invite: inv.id });
            throw new Problem(
              409,
              'email_exists',
              'That email can’t be used for a new Longbox account, so this invite link is used up. If you already have an account, sign in with a sign-in code from a device that’s signed in (Settings, Longbox account); otherwise ask for a new link.',
            );
          }
          userId = created = made.id;
          await deps.db.insertMember({ user_id: userId, name: name!, role: inv.role, invited_by: inv.created_by });
        } else {
          const user = inv.user_id ? await deps.auth.user(inv.user_id) : null;
          if (!user?.email) throw new Problem(410, 'invite_expired', 'The account this link was for no longer exists.');
          userId = user.id;
          email = user.email;
        }
        await deps.db.finishInvite(inv.id, userId);
        const tokenHash = await deps.auth.signInToken(email!);
        deps.log('code_used', { address, invite: inv.id, kind: inv.kind, user: userId, createdBy: inv.created_by });
        return { email, tokenHash };
      } catch (err) {
        // Nothing is kept from a try that didn't finish, so the link still works.
        if (created) await deps.auth.deleteUser(created).catch(() => undefined);
        if (!keepClaimed) await deps.db.releaseInvite(inv.id).catch(() => undefined);
        throw err;
      }
    }

    case '/me': {
      const { user, member } = await signedIn(req, deps);
      const link = await deps.db.dropboxInfo(user.id);
      return {
        user: { id: user.id, email: user.email },
        member: { name: member.name, role: member.role, since: member.created_at },
        dropbox: link ? { accountId: link.account_id, name: link.account_name, email: link.account_email, linkedAt: link.linked_at } : null,
        appKey: link?.app_key ?? (await deps.db.setting(APP_KEY_SETTING)),
      };
    }

    case '/dropbox/link': {
      const { user, member } = await signedIn(req, deps);
      const refreshToken = text(body.refreshToken, 2000);
      const appKey = text(body.appKey, 40);
      if (!refreshToken || !appKey || !APP_KEY_RE.test(appKey)) throw new Problem(400, 'bad_request', 'That isn’t a Dropbox connection Longbox can keep.');
      const r = await deps.dropbox.refresh(refreshToken, appKey);
      if ('error' in r) throw new Problem(r.revoked ? 409 : 502, r.revoked ? 'dropbox_revoked' : 'dropbox_unavailable', r.revoked ? 'Dropbox no longer accepts that connection. Connect Dropbox again.' : `Dropbox didn’t answer (${r.error}). Try again in a moment.`);
      const account = await deps.dropbox.account(r.accessToken);
      await deps.db.saveDropbox(user.id, refreshToken, account, appKey);
      deps.log('dropbox_linked', { address, user: user.id, dropbox: account.accountId });
      // The owner's app key is the one everyone else's devices connect with.
      if (member.role === 'owner' && (await deps.db.setting(APP_KEY_SETTING)) !== appKey) await deps.db.setSetting(APP_KEY_SETTING, appKey);
      return { accessToken: r.accessToken, expiresIn: r.expiresIn, dropbox: { accountId: account.accountId, name: account.name, email: account.email } };
    }

    case '/dropbox/token': {
      const { user } = await signedIn(req, deps);
      const { accessToken, expiresIn, secret } = await accessFor(deps, user.id);
      return { accessToken, expiresIn, accountId: secret.account_id };
    }

    case '/dropbox/unlink': {
      const { user } = await signedIn(req, deps);
      try {
        const { accessToken } = await accessFor(deps, user.id);
        await deps.dropbox.revoke(accessToken);
      } catch (err) {
        if (!(err instanceof Problem) || err.code === 'dropbox_unavailable') throw err;
      }
      await deps.db.forgetDropbox(user.id);
      deps.log('dropbox_unlinked', { address, user: user.id });
      return { ok: true };
    }

    case '/invites/create': {
      const { user, member } = await signedIn(req, deps);
      const kind = body.kind === 'recover' ? 'recover' : 'join';
      const label = text(body.label, 80);
      let forUser: string | null = null;
      if (kind === 'recover') {
        forUser = text(body.userId, 64) ?? user.id;
        // Anyone can make a sign-in code for themselves, to sign in on a device without their passkey.
        if (forUser !== user.id) ownerOnly(member);
        if (!(await deps.db.member(forUser))) throw new Problem(404, 'member_not_found', 'That person isn’t a member.');
      } else ownerOnly(member);
      // Your own: a short code to type on the device in your hand, good for minutes.
      // For someone else: a link to send them, good for a day (or a week, to join).
      const own = kind === 'recover' && forUser === user.id;
      const code = own ? newShortCode() : newCode();
      // Only your newest sign-in code works, so there's never a pile of live ones to guess at.
      if (own) await deps.db.revokeOwnCodes(user.id, nowIso);
      const inv = await deps.db.insertInvite({
        code_hash: await keyedHash(code, deps.codeSecret),
        kind,
        label,
        role: 'member',
        user_id: forUser,
        created_by: user.id,
        expires_at: new Date(now + (own ? SIGN_IN_CODE_MINUTES * 60_000 : INVITE_DAYS[kind] * DAY)).toISOString(),
      });
      deps.log('code_made', { address, invite: inv.id, kind, by: user.id, for: forUser });
      return { code, id: inv.id, kind, expiresAt: inv.expires_at };
    }

    case '/invites/list': {
      const { member } = await signedIn(req, deps);
      ownerOnly(member);
      const [invites, members, users] = await Promise.all([deps.db.invites(), deps.db.members(), deps.auth.users()]);
      const byId = new Map(users.map((u) => [u.id, u]));
      const names = new Map(members.map((m) => [m.user_id, m.name]));
      return {
        invites: invites
          .filter((i) => !i.revoked_at)
          .map((i) => ({
            id: i.id,
            kind: i.kind,
            label: i.label,
            createdAt: i.created_at,
            expiresAt: i.expires_at,
            usedAt: i.used_at,
            usedBy: i.used_by ? (names.get(i.used_by) ?? null) : null,
            forName: i.user_id ? (names.get(i.user_id) ?? null) : null,
            // A member's sign-in code for their own device, rather than a link the owner sent.
            own: i.kind === 'recover' && !!i.user_id && i.user_id === i.created_by,
            expired: !i.used_at && Date.parse(i.expires_at) <= now,
          })),
        members: members.map((m) => ({
          userId: m.user_id,
          name: m.name,
          role: m.role,
          email: byId.get(m.user_id)?.email ?? null,
          lastSignIn: byId.get(m.user_id)?.last_sign_in_at ?? null,
          since: m.created_at,
        })),
      };
    }

    case '/invites/revoke': {
      const { member } = await signedIn(req, deps);
      ownerOnly(member);
      const id = text(body.id, 64);
      if (!id) throw new Problem(400, 'bad_request', 'Which invite?');
      await deps.db.revokeInvite(id, nowIso);
      deps.log('invite_revoked', { address, invite: id });
      return { ok: true };
    }

    case '/members/remove': {
      const { user, member } = await signedIn(req, deps);
      ownerOnly(member);
      const id = text(body.userId, 64);
      if (!id || !(await deps.db.member(id))) throw new Problem(404, 'member_not_found', 'That person isn’t a member.');
      if (id === user.id) throw new Problem(400, 'owner_stays', 'The owner can’t remove themselves.');
      // Their Dropbox connection is turned off at Dropbox too, as far as it can be.
      try {
        const { accessToken } = await accessFor(deps, id);
        await deps.dropbox.revoke(accessToken);
      } catch {
        /* not linked, or Dropbox is away: removing the account still drops the token */
      }
      await deps.auth.deleteUser(id);
      deps.log('member_removed', { address, user: id, by: user.id });
      return { ok: true };
    }

    default:
      throw new Problem(404, 'not_found', 'No such request.');
  }
}

/** The whole function: CORS, the route, and errors as { error, message }. */
export async function handle(req: Request, deps: Deps, allowedOrigins: string[] = DEFAULT_ORIGINS): Promise<Response> {
  const cors = corsHeaders(req.headers.get('origin'), allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  // The path after the function's name: /functions/v1/longbox/invite/check → /invite/check
  const path = new URL(req.url).pathname.replace(/^.*?\/longbox(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  if (req.method !== 'POST' && !(req.method === 'GET' && path === '/health')) return json({ error: 'method', message: 'Use POST.' }, 405);
  let body: Body = {};
  if (req.method === 'POST') {
    try {
      const raw = await req.text();
      body = raw ? (JSON.parse(raw) as Body) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    } catch {
      return json({ error: 'bad_request', message: 'That request wasn’t JSON.' }, 400);
    }
  }
  try {
    return json(await route(path, req, body, deps));
  } catch (err) {
    if (err instanceof Problem) return json({ error: err.code, message: err.message }, err.status);
    console.error('longbox function', path, err);
    return json({ error: 'server', message: 'Something went wrong on Longbox’s server. Try again in a moment.' }, 500);
  }
}
