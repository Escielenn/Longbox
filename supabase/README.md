# Longbox accounts on Supabase

The Longbox project (`jlplwgbjsakkemzyhwor`) holds Longbox accounts:

- `migrations/` is the database: members, invite links (only a hash of each
  code is stored), each member's Dropbox connection (its refresh token is in
  Vault), and the Dropbox app key members' devices connect with.
- `functions/longbox/` is the Edge Function the app talks to. `handler.ts` is
  the logic and `codes.ts` reads invite and sign-in codes (the app uses the
  same file; both are unit-tested with `npm test`); `index.ts` wires in Supabase and
  Dropbox. It's deployed with JWT verification off, since invite links are
  opened before anyone has an account; requests that need a member check the
  caller's access token themselves.

The app reaches the project with its URL and publishable key (built into
`src/lib/account/config.ts`; both are public by design). Accounts work with
nothing switched on in the Supabase dashboard: devices sign in with sign-in
codes. For passkeys as well, switch them on under Authentication (relying
party ID `longbox-six.vercel.app`, origin `https://longbox-six.vercel.app`);
the app offers them once the function's health check says they're on. Turning
new sign-ups off there keeps stray accounts out, though accounts made any other
way than an invite link can't reach anything.

Deploy the function with all three files (`index.ts`, `handler.ts`,
`codes.ts`) and JWT verification off.
