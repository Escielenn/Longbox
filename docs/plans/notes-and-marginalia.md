# Notes and marginalia in Longbox: design plan

Written 2026-11-28. Approved 2026-11-28; Phase 1 is in Longbox 1.7.0 beta 3, Phase 2 in 1.7.0 beta 4.

## What you asked for

1. Write notes on comics, attached to different levels: a whole series, a whole issue, a character, a page, or a part of a page such as a panel.
2. See that an issue has notes, without any mark sitting on top of the cover.
3. Export the notes with a proper citation to the issue, including images of the part of the page a note is about.
4. Turn the whole feature on or off.

## The short version

- Every note has one **anchor** (where it is attached) and any number of **subjects** (what it is about). A note on panel 3 of page 12 of *Watchmen* #1 is anchored to that panel, and can list Rorschach and Alan Moore as subjects. It then shows up on the page, on the issue, on Rorschach's character page and in a search for "Rorschach".
- Notes are saved in your Dropbox, in the Longbox app folder, next to the files Longbox already syncs. They sync between your devices the same way your reading progress does. They work offline.
- The "this issue has notes" mark goes in the caption line under the cover, beside the stars. Nothing is drawn on the cover. In the reader, the boxes you draw on a page stay hidden until you choose to show them.
- Export gives you Markdown (with the cropped images), a printable PDF notebook, and citation files for Zotero or LaTeX (BibTeX/biblatex, CSL-JSON, RIS).
- A switch in Settings turns the feature on. It is off until you turn it on. Turning it off hides everything but deletes nothing.
- Built in five phases. Phase 1 is usable on its own: issue and series notes, the cover-safe mark, a notes page, search, and Markdown export.

## 1. What a note is

| Part | What it holds |
|---|---|
| Text | The note itself, in Markdown (italics, bold, lists, links, block quotes). |
| Anchor | Exactly one place the note is attached. See the table below. |
| Subjects | Optional links to characters, creators, storylines or other series. These come from the ComicVine and Metron data Longbox already has, so names stay consistent. You can also type a subject that has no match. |
| Tags | Your own free labels, such as `gender`, `chapter-3`, `panel-transition`. Typing a tag suggests ones you have used before, so the spelling stays consistent. |
| Quotation | Optional. The exact words from a speech balloon or caption, kept apart from your commentary so export can set it as a quotation. |
| Dates | When the note was made and last changed. |

### Anchors

| Anchor | Attached to | Where you write it |
|---|---|---|
| Series | A whole series | The series page |
| Issue | One issue, including issues you only own in print | The issue card (the sheet that opens from an issue) |
| Character | A character in general, not tied to one issue | The character page |
| Page | One page of a digital copy | The reader |
| Region | A rectangle on one page: a panel, a balloon, a detail | The reader, by dragging a box |

Notes on a page or a region also count as notes on that issue, and notes on an issue also count toward its series. So the series page can show "14 notes in this series" and list them all.

A region is stored as a position on the page measured in fractions of the page's width and height (for example "starts 10% from the left, 40% wide"). That way the box lands in the same spot at any zoom level and on any screen.

### Page numbers

The page number Longbox knows is the position of the image in the file. The printed page number is often different, because files include covers, ads and credits pages. For citation this matters. Each issue gets an optional "printed page 1 is file page N" setting. Export then cites the printed page, and shows the file page in brackets when no printed page is set, for example `[file p. 14]`.

## 2. Showing that notes exist, without covering the cover

- **Issue tiles (series page, home, search):** a small pen mark and a count, such as `✎ 3`, in the line of text under the cover, beside the stars and the read status. It is part of the caption, so it never sits on the image. Screen readers hear "3 notes".
- **Series cards:** the same mark with the total for the series, in the caption under the card.
- **Issue card:** a "Notes" section listing the issue's notes, with buttons to add one or jump to a page note in the reader.
- **Reader, page thumbnails grid:** the pen mark under each thumbnail that has notes.
- **Reader, on the page:** nothing is drawn by default. A "Show notes" button (and a keyboard key) outlines the regions with thin boxes. A side panel, the actual margin, lists the notes for the page you are on. On a phone it is a panel that slides up from the bottom.
- A **"Has notes" filter** on the series page and in search.

## 3. Writing notes in the reader

1. Open the notes panel in the reader.
2. Press "Note on this page", or press "Mark a region" and drag a box over a panel.
3. Type the note. Subjects and tags are offered as you type.
4. When a note has a region, Longbox saves a small image of that region (up to about 1200 pixels wide, JPEG) to your Dropbox at the same moment. This image is what export uses, and what the notes page shows. It means export works later even when the comic is not downloaded on that device.

Bookmarks already allow a short note on a page. Those stay as they are. Each bookmark note gets a "Turn into a page note" option, so nothing has to be re-typed.

## 4. A notes page and search

A new **Notes** page (in the main menu, shown only when the feature is on) lists every note. It can be filtered by series, issue, character, creator, tag and date, and sorted by date or by reading order. This is where you pick notes for export.

Notes are added to Longbox's existing search, so searching a word finds notes that contain it, and opening a result takes you to the page or region.

## 5. Export

You choose what to export: one note, one issue, one series, the results of a filter on the Notes page, or everything. Formats:

| Format | What you get | Good for |
|---|---|---|
| Markdown + images (ZIP) | One Markdown file with each note under a citation heading, and an `images` folder with the region crops linked from the text. Each note has a short YAML header (series, issue, page, subjects, tags). | Obsidian, Scrivener, Word (through Pandoc), any text editor |
| PDF notebook | A printable layout: citation, crop, quotation, your note. Made with the browser's own "Save as PDF", so there is nothing extra to install. | Reading, sharing with a student or a co-author, printing |
| BibTeX / biblatex | One entry per cited issue. biblatex is the better choice for comics because it can name writers and artists in separate roles. | LaTeX |
| CSL-JSON and RIS | One entry per cited issue. | Zotero, EndNote, Mendeley, Pandoc citations |
| JSON | Everything, with every field. Longbox can read it back in. | Your own archive, moving data |

### What a citation contains

Taken from what Longbox already knows about each issue (ComicVine, Metron, ComicInfo.xml in the file, or your own corrections): writer(s), artist(s) (penciller, inker, colourist, letterer when known), issue title, series, volume (series start year), issue number, publisher, cover date, and the page or pages. You pick a default style in Settings. The plan is to start with **MLA 9** and **Chicago 17**, since those two cover most comics scholarship. Example of an MLA 9 note heading:

> Moore, Alan, and Dave Gibbons. "At Midnight, All the Agents..." *Watchmen*, no. 1, DC Comics, Sept. 1986, p. 12.

If a field is missing (no artist known, say), the citation leaves it out rather than guessing, and the export marks that issue so you can fix its details.

Comics have no dedicated type in BibTeX, CSL or RIS. Issues are exported as a book in a series (`@book` with `series` and `number`, CSL `book` with `collection-title` and `collection-number`), which is how Zotero users usually enter single issues.

## 6. Where notes are stored and how they sync

**Recommendation: your Dropbox, not Supabase.**

Today Supabase holds only accounts (who is a member, invite codes, the Dropbox connection). Everything you do in Longbox (reading progress, ratings, bookmarks, lists, corrections) is saved as files in `Dropbox/Apps/Longbox/`. Notes should follow the same rule:

- Your notes stay in a place you own and can see, even if Longbox stopped existing.
- They work offline and sync the same proven way as the rest of your data.
- They are covered by Longbox's weekly backups and by Dropbox's own version history.
- Nothing about your research is held on a server that other members' accounts touch.

### Files

```
Dropbox/Apps/Longbox/
  annotations/
    part-00.json ... part-0f.json   the notes, split into 16 files so each save is small
  annotation-images/
    <note id>.jpg                    one crop per region note
```

Splitting into parts is the same approach Longbox already uses for its metadata. A save only rewrites the part that changed.

### Sync rules

- Changes are saved on the device first, then sent to Dropbox a few seconds later, as with reading progress.
- Each note has its own "last changed" time. When two devices change different notes, both changes are kept.
- When two devices change the **same** note before syncing, the newer version wins, and the other version is kept as a separate note marked "conflict copy", so no writing is ever lost.
- Deleted notes are kept as a small "deleted" marker so the deletion reaches your other devices.

### Not chosen

- **Supabase:** would need new tables, new access rules and a new security review, would not work offline without the same local work anyway, and would put research data on the account server. It would only make sense if notes had to be shared between members in real time.
- **Files next to each comic (sidecar files):** comics can be in folders Longbox should not write to, files get renamed and moved, and it would scatter many small files across your library. Notes follow a comic through renames using the same Dropbox file id and content hash that reading progress already uses.
- **Writing notes into the comic file (ComicInfo.xml):** only possible for CBZ, changes the file, and has no place for regions. Not proposed.

## 7. The on/off switch

- A switch in Settings: **Notes and marginalia**. Off until you turn it on.
- The setting syncs, so turning it on or off on one device does the same on all of them.
- When off: no pen marks, no notes panel, no Notes page, no notes in search. Your notes and images stay in Dropbox untouched, and come back when you turn it on.
- Settings also holds: default citation style, crop image size, and "Show region boxes when the reader opens" (off by default).

## 8. Build order

Each phase ends in a working release you can use before the next one starts.

**Phase 1: notes on issues and series**
- The Settings switch.
- Note storage and sync (the files above), included in backups and Restore.
- Write and edit notes on an issue (issue card) and on a series (series page), with tags.
- The pen mark under covers and on series cards. "Has notes" filter.
- The Notes page with filters. Notes in search.
- Export: Markdown and JSON, with MLA 9 citation headings.

**Phase 2: notes on pages and regions** (built in 1.7.0 beta 4)
- Notes panel in the reader (side panel, bottom panel on phones).
- Page notes and region boxes, drawn by dragging. "Show notes" toggle.
- Crops saved to Dropbox. Markers on page thumbnails.
- "Printed page 1 is file page N" per issue.
- "Turn into a page note" for bookmark notes.

As built: a page or region note is an issue note with `page` (and `rect`) on its anchor, so it counts toward its issue and series with no extra index. The crop is `annotation-images/<note id>.jpg`, and the note's `crop` field holds when it was made. Crops are kept on the device in their own IndexedDB store and uploaded after each notes save or pull, so one made offline goes up later; they aren't in backups. Printed page 1 is `pageOne` on the issue's corrections (ComicOverride), and "Use details from the file" keeps it. "Show boxes when the reader opens" is a per-device reader setting. Keys: N opens the notes panel, O shows or hides the boxes.

**Phase 3: citations and the full export** (built in 1.7.0 beta 5)
- Chicago 17 alongside MLA 9, chosen in Settings.
- BibTeX/biblatex, CSL-JSON and RIS export.
- Markdown export as a ZIP with images. PDF notebook.
- Warnings for issues missing citation details.

As built: the style is a synced setting (`citationStyle`, absent means MLA 9). Chicago 17 follows the bibliography form, with the place of publication left out because Longbox doesn't know it. The ZIP holds `notes.md`, `notes.json`, `images/<note id>.jpg` and `references/` (BibTeX, biblatex, CSL-JSON, RIS); images are read from the device or Dropbox, and the toast says how many couldn't be fetched. The PDF notebook is a print layout shown over the app with Print and Close, using the browser's own Save as PDF. biblatex puts pencillers in `illustrator` and inkers, colourists and letterers in `editora`/`b`/`c` with their types; BibTeX puts the artists in `note`; RIS uses `A3` for artists. The Notes page lists issues and series missing a writer, publisher or date.

**Phase 4: subjects** (built in 1.7.0 beta 6)
- Link notes to characters, creators and storylines.
- Character notes written on the character page.
- Notes listed on character, creator and storyline pages.
- The quotation field.

**Phase 5: holding up over time** (built in 1.7.0 beta 6)
- When a comic file is replaced with a different scan, check that page and region notes still point at the right page (each page note keeps a tiny fingerprint of its page image to compare), and ask you to confirm or move them if not.
- Import from Longbox's JSON export.

As built (Phase 4): a note's `subjects` lists who or what it's about, each `{kind, key, name}` with kind character, creator, storyline, series or other (a typed name with no match). The editor offers the issue's characters, creators and storylines before anything is typed, then matches from the whole library. The quotation is its own field (`quote`), shown as a block quotation and written as one in Markdown. A note written on a character's page is a series anchor with key `@character:<key>`, so devices still on an older Longbox keep it rather than drop it. The index groups notes by subject (`bySubject`); character, creator and storyline pages list them, and the Notes page filters by subject, by notes on characters and by notes with a quotation. Following a link out of an issue card now closes the card.

As built (Phase 5): each page or region note keeps a 64-bit difference hash of its page (`fp`, the page shrunk to 9 by 8 greys) and the file it was taken from (`h`). Notes written before this get one, quietly, the next time their page is on screen. Opening a comic whose file has changed compares each note's page: a match within 10 bits on the same page moves the note silently; otherwise the six pages either side are tried, nearest first, and a bar over the reader asks to move the note, keep it, or look at the page. Import takes the JSON export or the ZIP (with its images), shows what's new, newer, already here or changed on both sides, and merges note by note the way sync does. The export carries no edit history, so a note changed both here and in the file keeps both versions.

**After the plan: five follow-ups** (built in 1.7.0 beta 7, picked by Jason)
- Links between notes: `[[name]]` in a note's text links to the issue ("Saga #1", "Saga No. 1", "Saga (2012) #1"), series, character, creator or storyline of that name, resolved against the library each time it's shown (a name with no match stays as written). An issue's card, a series page and a subject's page list "Notes that link here". The editor offers names after `[[`. A subject's notes include the ones linking to it.
- Saved views: `noteViews` in synced settings (the whole list merges as one setting, newest wins), each `{id, name, q?, seriesKey?, kind?, subject?, tag?}`.
- Export by subject: the subject page exports its notes as a chapter (ZIP, PDF, Markdown) titled "Notes on <name>".
- Notes on a run of issues: a series anchor with `issues: [issue keys]`. Indexed under the series and under each issue; a Longbox without runs shows it as a series note. Exports give it its own place ("Issues #1–#6", the series' citation).
- Quick quotation: Q in the reader (or Quote a balloon) draws a box whose note opens on the quotation field. Since 1.7.0 beta 8 Longbox reads the words in the box (Tesseract, English, LSTM engine, in a worker on the device; `src/lib/ocr.ts`) and fills the quotation unless something's been typed there. Its files are served from Longbox (`build/ocrAssets.ts`, under a versioned `/assets/ocr-…/`), fetched on first use (about 7 MB: one of three engine builds plus the English data), not precached, and kept by the service worker afterwards; the CSP allows nothing else.

## 9. Questions for you

I have picked a default for each, so these do not block the start of Phase 1.

1. **Storage in Dropbox, not Supabase.** Default: Dropbox. Say so if you want notes shared with other Longbox members later; that would change the answer.
2. **Default citation style.** Default: MLA 9 first, Chicago 17 in Phase 3. Is there another style your field or your journals use?
3. **Region shape.** Default: rectangles only. Freehand outlines are possible later, but rectangles cover panels and balloons and are much quicker to draw on a phone.
4. **Private only.** Default: notes are visible only to you. No sharing with other members in this plan.
5. **Name in the app.** Default: "Notes". The word "notes" is already used in a few places for ratings and print copies, which I would rename to "ratings and print copies" so there is no confusion.
