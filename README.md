# Longbox

A comic reader and collection tracker that runs in your browser, for comics you
keep in Dropbox (CBR, CBZ, CB7, CBT and PDF). It installs as an app on phones,
tablets and computers, and works offline for what you've downloaded.

- Read with taps, swipes and keyboard shortcuts.
- Track what you've read, what you're missing, storylines and reading lists.
- Match series on ComicVine for details, official covers and new issues each
  week, and add credits from Metron.
- Optional invite-only accounts (Supabase), so your library, reading and Dropbox
  follow you to every device.

What's changed in each version is in [CHANGELOG.md](CHANGELOG.md).

## A reader, not a source of comics

Longbox is a reader only. It comes with no comics, and it can't find, buy,
download or share them: it opens files you already keep in your own Dropbox.
**You are responsible for having the proper licenses or rights to every digital
comic you read with Longbox**, such as DRM-free copies you bought, comics
released under an open license, or works in the public domain.

Longbox is free, open-source software, provided as is under the MIT License.
It isn't affiliated with any comics publisher, or with Dropbox, ComicVine or
Metron.

## Run your own

You need Node 20 or later.

```sh
npm ci
npm run dev
```

1. Make a Dropbox app in the [App Console](https://www.dropbox.com/developers/apps)
   (Scoped access, Full Dropbox) with the permissions `files.metadata.read`,
   `files.content.read` and `files.content.write`, and add your site's address
   (for example `http://localhost:5173/`) as a redirect URI. Longbox walks you
   through this the first time and asks for the app key, or you can set
   `VITE_DROPBOX_APP_KEY`.
2. Deploy to Vercel: the project builds with `vite build`, and `api/` holds the
   ComicVine and Metron proxies.
3. Optional: set up accounts with your own Supabase project (see
   [supabase/README.md](supabase/README.md)) and point Longbox at it with
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
4. Optional: lock the whole site with a password by setting `LONGBOX_PASSWORD`
   and `LONGBOX_LOCK_SECRET`.

All the settings are listed in [.env.example](.env.example).

## Checks

```sh
npm run typecheck
npm test
```

The archive tests need generated test comics: install `rar`, `unrar` and the
Python packages `py7zr` and `pillow`, then run
`python3 e2e/fixtures/make_fixtures.py`. The browser test is `e2e/run.py`
(Playwright for Python), run after `npm run build`. CI runs all of it on every
push (`.github/workflows/checks.yml`).

## Data sources and credits

- Comic details, story arcs and cover images come from
  [ComicVine](https://comicvine.gamespot.com/), using each person's own API key
  under ComicVine's API terms (free, non-commercial use). Covers are shown from
  ComicVine and aren't stored in this repository.
- Creator credits come from [Metron](https://metron.cloud/), a community comics
  database, with each person's own Metron account.
- Cover art and comics belong to their publishers and creators.
- "Buy" links are plain searches on Midtown Comics; Longbox has no affiliation
  with it.
- Fonts: IBM Plex Sans, IBM Plex Mono and Zilla Slab, under the SIL Open Font
  License.

## License

[MIT](LICENSE)
