/**
 * Longbox accounts in the browser: signing in with a passkey (Supabase Auth),
 * invite links, and the Dropbox connection the account keeps on the server.
 * Loaded only when a device uses an account (see config.ts).
 *
 * A signed-in device never holds the Dropbox refresh token: it asks the
 * longbox Edge Function for a short-lived access token whenever it needs one.
 */
import { GoTrueClient, isAuthError } from '@supabase/auth-js';
import { FUNCTION_URL, SESSION_KEY, SUPABASE_KEY, SUPABASE_URL } from './config';

let client: GoTrueClient | null = null;

export function auth(): GoTrueClient {
  client ??= new GoTrueClient({
    url: `${SUPABASE_URL}/auth/v1`,
    headers: { apikey: SUPABASE_KEY },
    storageKey: SESSION_KEY,
    persistSession: true,
    autoRefreshToken: true,
    // Dropbox's sign-in comes back with ?code= in the address, which isn't Supabase's to read.
    detectSessionInUrl: false,
  });
  return client;
}

/** Something the account couldn't do, with the server's (or the browser's) reason in plain words. */
export class AccountError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
  /** The account is signed out (or gone): sign in again. */
  get signedOut(): boolean {
    return this.code === 'signed_out' || this.code === 'not_member';
  }
  /** Nothing to do with this device's connection: the network or Longbox's server. */
  get transient(): boolean {
    return this.code === 'network' || this.code === 'server' || this.code === 'dropbox_unavailable';
  }
}

/** What a passkey prompt's failure means for the person looking at it. */
function passkeyError(err: unknown): AccountError {
  const name = (err as { name?: string; cause?: { name?: string } })?.cause?.name ?? (err as { name?: string })?.name;
  const code = (err as { code?: string })?.code;
  if (name === 'NotAllowedError' || code === 'ERROR_CEREMONY_ABORTED') return new AccountError('cancelled', 'The passkey prompt was closed before it finished.');
  if (code === 'passkey_disabled') return new AccountError('passkey_disabled', 'Passkeys aren’t switched on for Longbox accounts yet.');
  if (code === 'webauthn_credential_not_found') return new AccountError('unknown_passkey', 'That passkey isn’t one Longbox knows. It may belong to an account that was removed.');
  if (code === 'webauthn_credential_exists') return new AccountError('passkey_exists', 'This device already has a passkey for your account.');
  if (code === 'webauthn_challenge_expired') return new AccountError('expired', 'That took too long. Try again.');
  if (name === 'InvalidStateError') return new AccountError('passkey_exists', 'This device already has a passkey for your account.');
  const message = err instanceof Error ? err.message : String(err);
  return new AccountError(code ?? 'passkey', message || 'The passkey didn’t work.');
}

export async function session() {
  const { data } = await auth().getSession();
  return data.session;
}

/** The user id this device is signed in as, or null. */
export async function currentUserId(): Promise<string | null> {
  return (await session())?.user.id ?? null;
}

/** Ask the longbox Edge Function something, signed in as this device's account when `signed` says so. */
async function call<T>(path: string, body: Record<string, unknown> = {}, signed = true): Promise<T> {
  const headers: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
  if (signed) {
    const s = await session();
    if (!s) throw new AccountError('signed_out', 'Sign in to your Longbox account again.', 401);
    headers.Authorization = `Bearer ${s.access_token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${FUNCTION_URL}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new AccountError('network', 'Longbox’s account server didn’t answer. Check you’re online.');
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new AccountError(String(json.error ?? 'server'), String(json.message ?? `Longbox’s account server said ${res.status}.`), res.status);
  return json as T;
}

// --- Signing in ------------------------------------------------------------------

export async function signInWithPasskey(): Promise<void> {
  try {
    const { error } = await auth().signInWithPasskey();
    if (error) throw error;
  } catch (err) {
    throw passkeyError(err);
  }
}

export async function registerPasskey(): Promise<void> {
  try {
    const { error } = await auth().registerPasskey();
    if (error) throw error;
  } catch (err) {
    throw passkeyError(err);
  }
}

export interface Passkey {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string | null;
}

export async function passkeys(): Promise<Passkey[]> {
  const { data, error } = await auth().passkey.list();
  if (error) throw passkeyError(error);
  return (data ?? []) as Passkey[];
}

export async function removePasskey(passkeyId: string): Promise<void> {
  const { error } = await auth().passkey.delete({ passkeyId });
  if (error) throw passkeyError(error);
}

/** Sign this device out of the account (other devices stay signed in). */
export async function signOutHere(): Promise<void> {
  try {
    await auth().signOut({ scope: 'local' });
  } catch {
    /* signed out locally whatever the server says */
  }
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable */
  }
}

// --- Invite links ------------------------------------------------------------------

export interface InviteInfo {
  kind: 'join' | 'recover';
  label: string | null;
  expiresAt: string;
  /** For a sign-in code or link: whose account it signs in to (the email mostly hidden). */
  account?: { name: string | null; email: string | null };
}

export function checkInvite(code: string): Promise<InviteInfo> {
  return call<InviteInfo>('/invite/check', { code }, false);
}

/** Use an invite link: makes the account (or, for a sign-in link, finds it) and signs this device in. */
export async function acceptInvite(code: string, name?: string, email?: string): Promise<void> {
  const r = await call<{ email: string; tokenHash: string }>('/invite/accept', { code, name, email }, false);
  const { error } = await auth().verifyOtp({ token_hash: r.tokenHash, type: 'magiclink' });
  if (error) throw new AccountError(isAuthError(error) ? (error.code ?? 'auth') : 'auth', 'Longbox made your account but couldn’t sign you in. Try the link again.');
}

// --- The account and its Dropbox ----------------------------------------------------

export interface Me {
  user: { id: string; email: string | null };
  member: { name: string; role: 'owner' | 'member'; since: string };
  dropbox: { accountId: string; name: string | null; email: string | null; linkedAt: string } | null;
  appKey: string | null;
}

export function me(): Promise<Me> {
  return call<Me>('/me');
}

export interface AccountToken {
  accessToken: string;
  /** Epoch ms after which to ask for another. */
  expiresAt: number;
  accountId: string;
}

const expiry = (expiresIn: number) => Date.now() + (Math.max(300, expiresIn) - 120) * 1000;

/** A fresh Dropbox access token from the account. */
export async function dropboxToken(): Promise<AccountToken> {
  const r = await call<{ accessToken: string; expiresIn: number; accountId: string }>('/dropbox/token');
  return { accessToken: r.accessToken, expiresAt: expiry(r.expiresIn), accountId: r.accountId };
}

/** Keep this device's Dropbox connection with the account; Dropbox answers with a fresh access token. */
export async function linkDropbox(refreshToken: string, appKey: string): Promise<AccountToken> {
  const r = await call<{ accessToken: string; expiresIn: number; dropbox: { accountId: string } }>('/dropbox/link', { refreshToken, appKey });
  return { accessToken: r.accessToken, expiresAt: expiry(r.expiresIn), accountId: r.dropbox.accountId };
}

/** Take Dropbox off the account, turning the connection off at Dropbox: every device signed in to it loses Dropbox. */
export async function unlinkDropbox(): Promise<void> {
  await call('/dropbox/unlink');
}

// --- The owner's people ---------------------------------------------------------------

export interface MadeInvite {
  code: string;
  id: string;
  kind: 'join' | 'recover';
  expiresAt: string;
}

export interface PendingInvite {
  id: string;
  kind: 'join' | 'recover';
  label: string | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy: string | null;
  forName: string | null;
  /** A member's sign-in code for their own device, rather than a link the owner sent. */
  own?: boolean;
  expired: boolean;
}

export interface Person {
  userId: string;
  name: string;
  role: 'owner' | 'member';
  email: string | null;
  lastSignIn: string | null;
  since: string;
}

export function createInvite(kind: 'join' | 'recover', opts: { label?: string; userId?: string } = {}): Promise<MadeInvite> {
  return call<MadeInvite>('/invites/create', { kind, ...opts });
}

export function people(): Promise<{ invites: PendingInvite[]; members: Person[] }> {
  return call('/invites/list');
}

export async function revokeInvite(id: string): Promise<void> {
  await call('/invites/revoke', { id });
}

export async function removeMember(userId: string): Promise<void> {
  await call('/members/remove', { userId });
}

/** The link to send for an invite code. */
export function inviteLink(code: string): string {
  return `${window.location.origin}/#/join/${encodeURIComponent(code)}`;
}
