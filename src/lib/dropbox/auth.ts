/**
 * Dropbox sign-in using OAuth 2 with PKCE: no client secret. Connected directly,
 * the refresh token stays in this browser's storage and is only ever sent to
 * Dropbox. Signed in to a Longbox account, the account keeps it instead (see
 * lib/account), and this browser holds only short-lived access tokens.
 */

const AUTH_URL = 'https://www.dropbox.com/oauth2/authorize';
export const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
const TOKENS_KEY = 'longbox.dropbox.tokens';
const APP_KEY_KEY = 'longbox.dropbox.appKey';
const PKCE_KEY = 'longbox.dropbox.pkce';
/** The Longbox account a Dropbox connect was started for, so the connection only goes to that account. */
const INTENT_KEY = 'longbox.dropbox.forAccount';

export interface DropboxTokens {
  accessToken: string;
  /** Epoch ms after which the access token should be refreshed. */
  expiresAt: number;
  /** Empty when the Longbox account keeps it. */
  refreshToken: string;
  accountId?: string;
  /** The Longbox account keeps this connection: new access tokens come from it, not from Dropbox. */
  viaAccount?: boolean;
}

export class AuthError extends Error {}

export function configuredAppKey(): string | null {
  const fromEnv = (import.meta.env.VITE_DROPBOX_APP_KEY as string | undefined)?.trim();
  return fromEnv || null;
}

export function getAppKey(): string | null {
  return configuredAppKey() || safeGet('local', APP_KEY_KEY);
}

export function setAppKey(key: string): void {
  safeSet('local', APP_KEY_KEY, key.trim());
}

export function redirectUri(): string {
  return `${window.location.origin}/`;
}

export function loadTokens(): DropboxTokens | null {
  const raw = safeGet('local', TOKENS_KEY);
  if (!raw) return null;
  try {
    const t = JSON.parse(raw) as DropboxTokens;
    return t.refreshToken || t.viaAccount ? t : null;
  } catch {
    return null;
  }
}

export function saveTokens(tokens: DropboxTokens | null): void {
  if (tokens) safeSet('local', TOKENS_KEY, JSON.stringify(tokens));
  else safeRemove('local', TOKENS_KEY);
}

function randomString(bytes: number): string {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return base64url(arr);
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return new Uint8Array(digest);
}

/**
 * Send the browser to Dropbox to approve access. Returns when the redirect starts.
 * `forAccount` is the Longbox account (user id) the connection is meant for, when there is one.
 */
export async function beginSignIn(appKey: string, forAccount: string | null = null): Promise<void> {
  const verifier = randomString(48);
  const challenge = base64url(await sha256(verifier));
  const state = randomString(18);
  safeSet('session', PKCE_KEY, JSON.stringify({ verifier, state, appKey, redirect: redirectUri() }));
  safeSet('local', PKCE_KEY, JSON.stringify({ verifier, state, appKey, redirect: redirectUri() }));
  if (forAccount) safeSet('local', INTENT_KEY, forAccount);
  else safeRemove('local', INTENT_KEY);
  const params = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    redirect_uri: redirectUri(),
    token_access_type: 'offline',
    state,
  });
  window.location.assign(`${AUTH_URL}?${params.toString()}`);
}

/** If the page was opened by Dropbox's redirect, trade the code for tokens. */
export async function completeSignInFromUrl(): Promise<DropboxTokens | null> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  if (!code && !error) return null;
  const state = url.searchParams.get('state');
  window.history.replaceState(null, '', `${url.pathname}${url.hash}`);
  const raw = safeGet('session', PKCE_KEY) ?? safeGet('local', PKCE_KEY);
  safeRemove('session', PKCE_KEY);
  safeRemove('local', PKCE_KEY);
  let saved: { verifier: string; state: string; appKey: string; redirect: string } | null = null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }
  if (error) {
    // Dropbox's own description isn't shown: anyone can put words in a link, so only its error code is.
    if (error === 'access_denied') throw new AuthError('Dropbox access was declined.');
    const code = error.replace(/[^a-z_]/gi, '').slice(0, 40) || 'error';
    throw new AuthError(`Dropbox sign-in failed (${code}).`);
  }
  if (!saved || saved.state !== state) {
    throw new AuthError('This sign-in link doesn’t match the one Longbox started. Connect Dropbox again.');
  }
  const body = new URLSearchParams({
    code: code!,
    grant_type: 'authorization_code',
    code_verifier: saved.verifier,
    client_id: saved.appKey,
    redirect_uri: saved.redirect,
  });
  const res = await fetch(TOKEN_URL, { method: 'POST', body });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    throw new AuthError(`Dropbox didn’t accept the sign-in (${String(json.error_description ?? json.error ?? res.status)}).`);
  }
  const tokens: DropboxTokens = {
    accessToken: json.access_token,
    expiresAt: Date.now() + (Number(json.expires_in ?? 14400) - 120) * 1000,
    refreshToken: String(json.refresh_token ?? ''),
    accountId: typeof json.account_id === 'string' ? json.account_id : undefined,
  };
  if (!tokens.refreshToken) throw new AuthError('Dropbox didn’t return a refresh token. Check the app allows offline access.');
  // Connected with a key this device didn't have (a Longbox account's): keep it, for the next refresh.
  if (!getAppKey()) setAppKey(saved.appKey);
  saveTokens(tokens);
  return tokens;
}

/** The Longbox account the last Dropbox connect was started for (read once), or null. */
export function takeConnectIntent(): string | null {
  const v = safeGet('local', INTENT_KEY);
  safeRemove('local', INTENT_KEY);
  return v;
}

export async function refreshTokens(tokens: DropboxTokens, appKey: string): Promise<DropboxTokens> {
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: appKey });
  const res = await fetch(TOKEN_URL, { method: 'POST', body });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    const err = String(json.error ?? res.status);
    if (res.status === 400 || res.status === 401 || err === 'invalid_grant') {
      throw new AuthError('Your Dropbox connection expired or was revoked. Connect Dropbox again.');
    }
    throw new Error(`Couldn’t refresh the Dropbox session (${err}).`);
  }
  const next: DropboxTokens = {
    ...tokens,
    accessToken: json.access_token,
    expiresAt: Date.now() + (Number(json.expires_in ?? 14400) - 120) * 1000,
  };
  saveTokens(next);
  return next;
}

export async function revokeToken(accessToken: string): Promise<void> {
  try {
    await fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
  } catch {
    /* signing out locally is what matters */
  }
}

type StoreKind = 'local' | 'session';

function storage(kind: StoreKind): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}
function safeGet(kind: StoreKind, key: string): string | null {
  try {
    return storage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function safeSet(kind: StoreKind, key: string, value: string) {
  try {
    storage(kind)?.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}
function safeRemove(kind: StoreKind, key: string) {
  try {
    storage(kind)?.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}
