# Making a change and releasing it

How a change gets from an idea to the Longbox people use. `main` is what's
live: Vercel deploys every push to it to the production site, so nothing goes
to `main` except through a pull request.

## 1. Work on a branch

Make a branch from `main`, commit there, and push it. Every push runs the
**Checks** workflow (type check, unit tests, the production build and the
browser test against stand-ins for Dropbox, ComicVine and Supabase).

To run the same checks yourself:

```sh
npm ci
npm run typecheck
python3 e2e/fixtures/make_fixtures.py   # test comics; needs rar, unrar, pillow and py7zr
npm test
npm run build
python3 e2e/run.py                      # needs Python Playwright and Chromium
```

Without the test comics, the archive tests skip rather than fail.

## 2. Open a pull request

Open a pull request into `main`. The template asks what changes, how it was
checked and anything that must happen before merging. Two things to look at
before merging:

- **Checks** has passed.
- **The Vercel preview.** Vercel builds every branch at its own address and
  links it on the pull request. Try the change there; it uses the real Dropbox
  and Supabase, so it's your real library.

## 3. Merge

Merging deploys it:

- **The app** goes out through Vercel within a minute or two. Open copies
  update themselves (the service worker reloads them when that won't interrupt
  anything).
- **The account server**, if the change touched `supabase/`, goes out through
  the **Supabase** workflow: new migrations in `supabase/migrations/` are
  applied first, then the `longbox` Edge Function is deployed. It needs the
  `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` repository secrets (see
  the top of `.github/workflows/supabase.yml`); without them it deploys
  nothing and says so. It can also be run by hand from the Actions tab.

A migration that the new app code depends on reaches the database a minute or
so after Vercel starts serving that code, so write migrations that the old
code can live with (add tables and columns; don't rename or drop in the same
release).

## 4. Versions and release notes

When a change is something people will notice, put it in the release notes in
both places, in plain words:

- `CHANGELOG.md`
- `src/lib/changelog.ts` (Settings, About, What's new, and the note after an update)

To make a release, set the version in `package.json` (`npm version
1.7.0-beta.2 --no-git-tag-version` also updates `package-lock.json`) and give
the new entry that version and date. Betas are `1.7.0-beta.1`, `-beta.2` and
so on; the app shows them as "1.7 beta 1". A finished release replaces its
betas' entries with one set of notes.

## Settings in Vercel

These are environment variables in the Vercel project (Settings, Environment
Variables). Ones starting `VITE_` are built into the app, so change them and
then redeploy.

| Variable | What it's for |
| --- | --- |
| `VITE_DROPBOX_APP_KEY` | The Dropbox app key, so devices don't ask for one. |
| `VITE_SENTRY_DSN` | Turns on crash reports (below). |
| `LONGBOX_PASSWORD` | Turns on the password lock in front of the whole site. |
| `LONGBOX_LOCK_SECRET` | A long random value the lock signs sign-ins with. |

## Crash reports

With `VITE_SENTRY_DSN` set to a Sentry project's DSN (a Browser JavaScript
project; Sentry shows the DSN when you make one), every device sends a report
when part of Longbox fails. Reports are scrubbed like Copy diagnostics: no file
or folder names, page addresses, email addresses or keys, and nothing about
anyone's comics. Each device can turn them off in Settings, About. Without the
variable, Longbox sends nothing and doesn't load Sentry's code.
