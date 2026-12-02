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

## Google and Apple sign-in

The app offers Sign in with Google and Sign in with Apple once they're switched
on in the project (it reads the project's public auth settings), and members
can link either in Settings, Longbox account. Nothing in the Edge Function
changes: a Google or Apple sign-in is the same Supabase user, so the member
check works as before. Setup, all in dashboards:

1. **Site URL and redirect URLs** (Authentication, URL Configuration). Set the
   Site URL to `https://longbox-six.vercel.app` and add
   `https://longbox-six.vercel.app/**` to the redirect URLs. Without this,
   Supabase sends people back to `http://localhost:3000` instead of Longbox.
2. **Google** (Google Cloud console, APIs & Services). Set up the OAuth consent
   screen (External, app name Longbox), then Credentials, Create credentials,
   OAuth client ID, Web application. Authorized JavaScript origin:
   `https://longbox-six.vercel.app`. Authorized redirect URI:
   `https://jlplwgbjsakkemzyhwor.supabase.co/auth/v1/callback`. Paste the client
   ID and secret into Supabase, Authentication, Sign In / Providers, Google, and
   switch it on.
3. **Apple** (Apple Developer account, Certificates, Identifiers & Profiles).
   Make an App ID with Sign in with Apple, then a Services ID (this is the
   client ID) with Sign in with Apple configured: domain
   `jlplwgbjsakkemzyhwor.supabase.co`, return URL
   `https://jlplwgbjsakkemzyhwor.supabase.co/auth/v1/callback`. Make a Key with
   Sign in with Apple and download the .p8 file. In Supabase, Authentication,
   Sign In / Providers, Apple: switch it on, enter the Services ID, and use the
   secret generator there with your Team ID, Key ID and the .p8 file. Apple's
   secret expires after six months, so it has to be made again then.
4. **Manual linking** (Authentication, Sign In / Providers, under User
   Signups): switch on Allow manual linking, so members can link Google or
   Apple in Settings.
5. **New sign-ups off** (same place): keep Allow new users to sign up off. A
   Google or Apple account whose email matches an existing member then signs
   in to that member (Supabase links them automatically when the provider has
   verified the email), and anyone else is turned away with a plain message
   instead of getting a stray user.

Deploy the function with all three files (`index.ts`, `handler.ts`,
`codes.ts`) and JWT verification off.
