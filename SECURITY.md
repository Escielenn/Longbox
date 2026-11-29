# Security

Please don't open a public issue for a security problem. Report it privately
through GitHub instead: on this repository's **Security** tab, choose
**Report a vulnerability**. You'll get a reply within a week.

Useful to include: what you found, how to reproduce it, and what someone could
do with it.

## What Longbox keeps where

- Your ComicVine API key and Metron sign-in stay in your browser. The Vercel
  functions in `api/` pass them on for each lookup and never store them.
- Dropbox sign-in uses OAuth with PKCE, so there's no client secret. Signed in
  directly, the refresh token stays in your browser. With a Longbox account, the
  account keeps it encrypted in Supabase Vault and devices get short-lived
  access tokens.
- The Supabase URL and publishable key in `src/lib/account/config.ts` are public
  by design. The database's row-level security and revoked grants (see
  `supabase/migrations/`) are what protect the data.
