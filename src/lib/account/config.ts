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
