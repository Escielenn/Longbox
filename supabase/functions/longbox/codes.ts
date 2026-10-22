/**
 * Invite and sign-in codes, shared by the longbox Edge Function and the app.
 *
 * Two kinds: a long code for an invite link (32 random bytes, base64url),
 * and a short sign-in code for your own devices, typed by hand where a link
 * can't be opened (an iPad's Home Screen app opens links in Safari, which
 * keeps its own data). A sign-in code is 8 characters of Crockford's base32
 * (no I, L, O or U, so nothing reads as something else), 40 random bits,
 * shown as XXXX-XXXX; it works once and only for SIGN_IN_CODE_MINUTES.
 */

export const SHORT_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const SIGN_IN_CODE_MINUTES = 15;
export const LONG_CODE_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** A new invite code: 32 random bytes, base64url. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A new sign-in code: 8 characters, 5 random bits each (256 is a multiple of 32, so every character is equally likely). */
export function newShortCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let s = '';
  for (const b of bytes) s += SHORT_ALPHABET[b & 31];
  return s;
}

export interface ReadCode {
  code: string;
  /** A short sign-in code, typed by hand (rather than a long one from a link). */
  typed: boolean;
}

/**
 * The code in what someone typed or pasted: a sign-in code in any case, with
 * or without its dash or spaces (O read as 0, I and L as 1), a long invite
 * code, or a whole invite link with either inside. Null when it's none of these.
 */
export function readCode(input: unknown): ReadCode | null {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s || s.length > 2000) return null;
  const link = /#\/join\/([^\s?#&]+)/.exec(s);
  if (link) {
    try {
      s = decodeURIComponent(link[1]);
    } catch {
      return null;
    }
  }
  if (LONG_CODE_RE.test(s)) return { code: s, typed: false };
  const compact = s.replace(/[\s-]+/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  if (compact.length === 8 && [...compact].every((c) => SHORT_ALPHABET.includes(c))) return { code: compact, typed: true };
  return null;
}

/** A sign-in code as people read it: ABCD-EFGH. */
export function showCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}
