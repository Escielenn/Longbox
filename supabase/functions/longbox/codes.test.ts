/** Invite and sign-in codes: reading what people type or paste, and making new ones. */
import { describe, expect, it } from 'vitest';
import { newCode, newShortCode, readCode, SHORT_ALPHABET, showCode } from './codes.ts';

const LONG = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

describe('reading a code', () => {
  it('reads a typed sign-in code however it was typed', () => {
    for (const typed of ['K7QM4XWD', 'k7qm-4xwd', ' K7QM - 4XWD ', 'k7qm 4xwd', 'K7QM 4XWD']) expect(readCode(typed)).toEqual({ code: 'K7QM4XWD', typed: true });
    // Letters that look like digits are read as the digits (Crockford's base32 has no I, L or O).
    expect(readCode('o0il-1abc')).toEqual({ code: '00111ABC', typed: true });
  });

  it('reads a long invite code, and either kind inside a pasted link', () => {
    expect(readCode(LONG)).toEqual({ code: LONG, typed: false });
    expect(readCode(`https://longbox-six.vercel.app/#/join/${LONG}`)).toEqual({ code: LONG, typed: false });
    expect(readCode(`Open this: https://longbox-six.vercel.app/#/join/${LONG} (works once)`)).toEqual({ code: LONG, typed: false });
    expect(readCode('https://longbox-six.vercel.app/#/join/K7QM4XWD')).toEqual({ code: 'K7QM4XWD', typed: true });
    expect(readCode('https://longbox-six.vercel.app/#/join/K7QM%2D4XWD')).toEqual({ code: 'K7QM4XWD', typed: true });
  });

  it('turns away anything else', () => {
    for (const bad of ['', '   ', 'short', 'K7QM-4XW', 'K7QM-4XWDD', 'UUUU-UUUU', 'K7QM_4XWD', 'https://longbox-six.vercel.app/#/join/%E0%A4%A', 'x'.repeat(2001), null, 42, {}])
      expect(readCode(bad)).toBeNull();
  });
});

describe('making a code', () => {
  it('makes sign-in codes from the 32 characters, spread evenly', () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      const c = newShortCode();
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(readCode(showCode(c))).toEqual({ code: c, typed: true });
      for (const ch of c) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    expect(counts.size).toBe(SHORT_ALPHABET.length);
    // 16,000 characters over 32: about 500 each.
    for (const n of counts.values()) expect(n).toBeGreaterThan(380);
  });

  it('makes long invite codes a link carries as they are', () => {
    const c = newCode();
    expect(c).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readCode(c)).toEqual({ code: c, typed: false });
    expect(showCode('K7QM4XWD')).toBe('K7QM-4XWD');
    expect(showCode(c)).toBe(c);
  });
});
