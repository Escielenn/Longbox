# Changelog

What changed in each version of Longbox, newest first. The app shows the same
list under Settings, About, What's new (from `src/lib/changelog.ts`).

## 1.5.0-beta.1 (2026-10-18)

- A cover you chose stays put: opening the comic no longer puts its first page back on every device.
- Disconnecting Dropbox clears that account's library from this device, and connecting a different account starts from its own library instead of mixing in the last one. Disconnect asks first if a cover you chose or a storyline you added hasn't reached Dropbox yet.
- Two tabs open on the same device no longer undo each other's reading progress.
- Editing an issue keeps it in the series you moved it to, and saves only what you changed.
- Changing folders while a scan is running scans the folders you chose, and choosing the whole Dropbox along with a folder inside it no longer counts every comic twice.
- If part of Longbox fails, you get a Reload button instead of a blank page.
- Settings changed on two devices merge one by one, so a folder change on your phone can't undo a publisher merge made on your laptop.
- A change made just before you close or reload is kept, and updates wait until they won't interrupt you.
- Longbox won't save over files written by a newer version of itself on another device, and asks you to reload instead.
- A comic you delete and upload again keeps its corrections along with its reading progress.
- A cover that needs the whole comic downloaded is never downloaded twice at once.
- Home fits the window on phones, tablets and computers.
- Settings shows the version, what's new, and a ComicVine self-test that checks the lookups Longbox depends on with your key.
- Every push runs the type check, unit tests, build and browser test on GitHub.

## 1.0.0

The first release: a CBR and CBZ reader for comics in Dropbox, with series,
runs and gaps, ratings, print copies, bookmarks, creators, ComicVine matching,
storylines across series, sync between devices, offline reading and a password lock.
