/**
 * Where Longbox accounts live: the Longbox project on Supabase. Both values
 * are public by design (the publishable key only reaches what the database's
 * row-level security and the longbox Edge Function allow), so they're built
 * in; VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY can point a copy of
 * Longbox at a project of its own.
 *
 * This module stays small and loads with the app; the account code itself
 * (Supabase's auth client) loads only on a device that uses an account.
 */
export const SUPABASE_URL = ((import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || 'https://jlplwgbjsakkemzyhwor.supabase.co').replace(/\/+$/, '');
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || 'sb_publishable_eKA7FFSQu9HvjhT4kw89WA_gW5mCOg-';
export const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/longbox`;

/** Where the account's session is kept in this browser (Supabase's auth client writes it). */
export const SESSION_KEY = 'longbox.account';

/** Whether this browser holds a Longbox account session, without loading the account code. */
export function hasAccountSession(): boolean {
  try {
    return !!window.localStorage.getItem(SESSION_KEY);
  } catch {
    return false;
  }
}

/** Passkeys need a secure page with WebAuthn (every current browser has it). */
export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;
}

/** The sign-in providers Longbox offers where its Supabase project has them switched on. */
export type Provider = 'google' | 'apple';
export const PROVIDERS: Provider[] = ['google', 'apple'];

/** Marks the address Google or Apple send the browser back to, so it isn't taken for Dropbox's return. */
export const PROVIDER_RETURN = 'longbox_auth';

/** Whether this page was opened by Google or Apple coming back, and for what (without loading the account code). */
export function providerReturnKind(): 'signin' | 'link' | null {
  try {
    const kind = new URL(window.location.href).searchParams.get(PROVIDER_RETURN);
    return kind === 'signin' || kind === 'link' ? kind : null;
  } catch {
    return null;
  }
}

/** Where the outcome of linking Google or Apple waits for Settings to show it, across the trip there and back. */
export const LINK_NOTICE_KEY = 'longbox.account.linkNotice';

export interface ServerInfo {
  /** Passkeys are switched on for this Longbox's accounts (a setting in its Supabase project). */
  passkeys: boolean;
  /** Google and Apple sign-in switched on in its Supabase project. */
  providers: Provider[];
}

/** Which of Google and Apple the Supabase project has switched on (its public auth settings). */
function providersOn(): Promise<Provider[]> {
  return fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } })
    .then((res) => (res.ok ? (res.json() as Promise<{ external?: Record<string, unknown> }>) : {}))
    .then((r: { external?: Record<string, unknown> }) => PROVIDERS.filter((p) => r.external?.[p] === true))
    .catch(() => [] as Provider[]);
}

let serverInfoAsked: Promise<ServerInfo> | null = null;

/**
 * What Longbox's account server offers, asked once a page (without loading
 * the account code); nothing is on offer while it can't be reached.
 */
export function serverInfo(): Promise<ServerInfo> {
  if (serverInfoAsked) return serverInfoAsked;
  // A plain GET, so the browser needn't ask permission first (no preflight).
  const health = fetch(`${FUNCTION_URL}/health`)
    .then((res) => (res.ok ? (res.json() as Promise<{ passkeys?: unknown }>) : {}))
    .then((r: { passkeys?: unknown }) => r.passkeys === true)
    .catch(() => null);
  serverInfoAsked = Promise.all([health, providersOn()]).then(([passkeys, providers]) => {
    if (passkeys === null && !providers.length) serverInfoAsked = null; // offline: ask again next time
    return { passkeys: passkeys === true, providers };
  });
  return serverInfoAsked;
}

/** Whether this device can sign in with a passkey: the browser can, and this Longbox has them switched on. */
export async function passkeysOffered(): Promise<boolean> {
  return passkeysSupported() && (await serverInfo()).passkeys;
}

/** Which of Google and Apple this Longbox offers for signing in. */
export async function providersOffered(): Promise<Provider[]> {
  return (await serverInfo()).providers;
}
