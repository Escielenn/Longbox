/**
 * Sign-in codes and invite codes, read the same way here as on Longbox's
 * account server: the one module serves both (see the server's codes.ts).
 * Small, so it loads with the app: the first screen reads what's typed.
 */
export { readCode, showCode, SIGN_IN_CODE_MINUTES, type ReadCode } from '../../../supabase/functions/longbox/codes.ts';
