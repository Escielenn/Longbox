# Longbox accounts on Supabase

The Longbox project (`jlplwgbjsakkemzyhwor`) holds Longbox accounts:

- `migrations/` is the database: members, invite links (only a hash of each
  code is stored), each member's Dropbox connection (its refresh token is in
  Vault), and the Dropbox app key members' devices connect with.
- `functions/longbox/` is the Edge Function the app talks to. `handler.ts` is
  the logic (unit-tested with `npm test`); `index.ts` wires in Supabase and
  Dropbox. It's deployed with JWT verification off, since invite links are
  opened before anyone has an account; requests that need a member check the
  caller's access token themselves.

The app reaches the project with its URL and publishable key (built into
`src/lib/account/config.ts`; both are public by design). In the Supabase
dashboard, Authentication needs passkeys on (relying party ID
`longbox-six.vercel.app`, origin `https://longbox-six.vercel.app`), and new
sign-ups off, so accounts come only from invite links.
