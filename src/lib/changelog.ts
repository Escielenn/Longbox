/**
 * What changed in each version, newest first, for "What's new" in Settings
 * and the note after an update. CHANGELOG.md in the repository says the same.
 */

/** A few changes under a heading, for a release with a lot in it. */
export interface ChangelogGroup {
  heading: string;
  changes: string[];
}

export interface ChangelogEntry {
  version: string;
  /** When it shipped (YYYY-MM-DD). */
  date: string;
  /** One line each, in plain words: a short list, or for a big release a few groups under headings. */
  changes: string[] | ChangelogGroup[];
}

/** An entry's changes in groups: a short list is one group with no heading. */
export function changeGroups(entry: ChangelogEntry): ChangelogGroup[] {
  const c = entry.changes;
  if (!c.length || typeof c[0] === 'string') return [{ heading: '', changes: c as string[] }];
  return c as ChangelogGroup[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.7.0-beta.11',
    date: '2026-12-02',
    changes: [
      'Sign in with Google or Apple: where this Longbox has them switched on, the sign-in screen offers Sign in with Google and Sign in with Apple. Link either to your account in Settings, Longbox account, and any device can sign in with it, no code or passkey needed.',
      'A Google or Apple account with the same email as your Longbox account signs in to it straight away. One with a different email signs in once you link it in Settings.',
    ],
  },
  {
    version: '1.7.0-beta.10',
    date: '2026-11-29',
    changes: [
      'Longbox now says plainly, on the first screen and in Settings, About, that it’s a reader only: it comes with no comics, and you’re responsible for having the rights to every comic you read with it.',
      'The repository is ready to go public: a README, the MIT License, a security policy and an example settings file.',
    ],
  },
  {
    version: '1.7.0-beta.9',
    date: '2026-11-29',
    changes: [
      'On the Series page, a thin bar now stays at the top as you scroll down the list, with Select, the sort order and a button back to the top. You no longer have to scroll all the way up to start picking series.',
      'Starting to select on a long Series list no longer nudges the cards sideways under the A to Z rail.',
    ],
  },
  {
    version: '1.7.0-beta.8',
    date: '2026-11-29',
    changes: [
      'Quoting a balloon now reads it for you: when you press Q and drag a box around a balloon or caption, Longbox reads the words in it and puts them in the quotation, for you to check against the page. The reading happens on your device, so the page never leaves it. The first time, the text reader loads (about 7 MB); after that it works offline too.',
    ],
  },
  {
    version: '1.7.0-beta.7',
    date: '2026-11-29',
    changes: [
      "Link notes with [[ ]]: type [[ and the name of an issue, a series, a character, a creator or a storyline (Longbox offers names as you type), and the note links to it. An issue’s card, a series page and a character’s, creator’s or storyline’s page list the notes that link there, so a note on one issue can point at another and be found from it.",
      "Saved views on the Notes page: filter the notes the way you want (words, series, what they’re on, who they’re about, a tag), choose Save this view and give it a name. It’s a tap to open again, on all your devices.",
      "Export a chapter: a character’s, creator’s or storyline’s page exports every note about them (named under About, or linked) as one chapter, Markdown and images, a PDF notebook or Markdown, headed “Notes on …”.",
      "One note on a run of issues: on a series page, Add a note on several issues and pick where it starts and ends. It shows on the series page and on each of those issues’ cards, the Notes page can show only these, and exports file it under the issues it covers.",
      "Quote a balloon in the reader: press Q (or Quote a balloon in the notes) and drag a box around the balloon or caption. Its note opens on the quotation, with the page and the box’s image already there.",
      "A box just drawn in the reader now opens with its note ready to type in.",
    ],
  },
  {
    version: '1.7.0-beta.6',
    date: '2026-11-29',
    changes: [
      "Say who or what a note is about: under Say who or what it’s about, pick the issue’s characters, creators and storylines, or type any name in your library (or any name at all). The note shows them as links.",
      "Character pages have notes of their own: Add a note on a character from their page. Character, creator and storyline pages list every note about them, and the Notes page can show only the notes about one of them, only notes on characters, or only notes with a quotation.",
      "A quotation field for the exact words from a balloon or caption, kept apart from what you write about them. Exports give it as a block quotation, and search finds it.",
      "When a comic’s file is replaced by another scan, Longbox checks that each page note still points at the right page. If a page seems to have moved (a scan with an extra ad, say) or can’t be found, a bar in the reader asks whether to move the note, keep it where it is, or look at the page first.",
      "Import notes, on the Notes page: choose a Longbox notes export (JSON, or the ZIP with its images). It shows what’s new before anything changes, and a note changed both here and in the file keeps both versions.",
      "Following a link out of an issue card (a character, a storyline, a note’s subject) now closes the card.",
    ],
  },
  {
    version: '1.7.0-beta.5',
    date: '2026-11-28',
    changes: [
      "Citation style: Settings, Notes and marginalia now offers Chicago 17 alongside MLA 9. It's the same on all your devices, and the Markdown and PDF exports use it. JSON gives both.",
      "Markdown and images (ZIP): one file with your notes, each under its issue's citation and with a short header (series, issue, page, tags), the images of your boxes in an images folder linked from the text, and the citation files.",
      "PDF notebook: your notes laid out for paper, with each issue's citation, each box's image and your text. Choose Save as PDF in the print dialog to keep it as a PDF.",
      "Citation files for Zotero, EndNote, Mendeley and LaTeX: biblatex (writers and artists in their own roles), BibTeX, CSL-JSON and RIS, one entry for each issue or series your notes are about.",
      "The Notes page lists the issues and series whose citations are missing a writer, publisher or date, so you can open each one and fill in its details. Exports leave out a missing detail rather than guess it.",
    ],
  },
  {
    version: '1.7.0-beta.4',
    date: '2026-11-28',
    changes: [
      "Notes on pages: in the reader, the pen at the top opens your notes for the page you're on. Write a note on the page, or choose Mark a region and drag a box over a panel or a balloon to write a note about just that part.",
      "The boxes stay hidden until you ask for them: Show boxes on the page in the reader's notes, or press O (N opens the notes). Settings, Notes and marginalia can show them whenever the reader opens, on this device.",
      "A box's image is cut from the page as you save its note and kept in your Dropbox, in /Apps/Longbox/annotation-images, so the Notes page shows it on any device without the comic downloaded. Images made offline go up when you're back online.",
      "Printed page numbers: in the reader's notes, set which page of the file is printed page 1 and notes give the printed page (p. 12). Until then they give the page's place in the file ([file p. 14]). It syncs, and Use details from the file leaves it alone.",
      "All pages marks the pages that have notes, the Notes page can show only notes on pages, and a page note opens its page in the reader. Exports give each note's page, and JSON adds its box, its image and its citation with the page.",
      "A bookmark's short note can become a note on its page: Turn into a page note, on Bookmarks and on the issue card, with Undo.",
      "Archive: hide series and issues you don’t want. Archive a series from its ⋯ menu, or pick several with Select on Series; archive an issue from its ⋯ menu, or pick several with Select on its series page. Archived ones leave the series list, Reading, search, gaps, storylines and stats, and show only under Series, Tidy up, Archived, where Restore puts them back. The files stay where they are in Dropbox, every device sees the change, and you can undo it.",
    ],
  },
  {
    version: '1.7.0-beta.3',
    date: '2026-11-28',
    changes: [
      "Notes and marginalia: write notes on an issue (from its card, also for issues you only have in print) or on a whole series (on its page), in Markdown, with your own tags. Turn them on in Settings, Notes and marginalia; they're off until you do, and turning them off hides them without deleting anything.",
      "A small pen and a count in the line under a cover, and on a series card, says it has notes. Nothing is drawn on the cover. A series page's issues have a Has notes filter.",
      "Notes, in the top bar (on a phone, from Bookmarks), lists every note to look through by words, series, tag or whether it's on an issue or a series. Search finds the words in your notes too.",
      "Export the notes shown as Markdown, each issue and series under its MLA 9 citation (writer, title, artist, series, number, publisher, date, leaving out what Longbox doesn't know and saying so), or as JSON with every field.",
      "Your notes sync to your other devices and are saved in your Dropbox, in /Apps/Longbox/annotations, and in your backups. If two devices change the same note before syncing, Longbox keeps both versions, so nothing you write is lost.",
    ],
  },
  {
    version: '1.7.0-beta.2',
    date: '2026-11-28',
    changes: [
      "Date added: a series page can list its issues by date added, newest first (Issues, next to the filters), and Series’ Recently added sort is now Date added (newest first). Longbox remembers when it first saw each file, so a file you move or save details into keeps its date.",
      "Merge into one series: on Series, tap Select, pick the series you want, then Merge into one series to file every issue under one of them, another series, or a new one you name. A series page’s issues have the same Select, with Move to one series. The files stay where they are in Dropbox, every device files them the new way, and you can undo it.",
    ],
  },
  {
    version: '1.7.0-beta.1',
    date: '2026-11-25',
    changes: [
      "New issues: follow a series from its page (Follow, next to Mark all read; it needs a ComicVine match) and New issues, from Home, lists what the series you follow put out in the last four weeks and what’s due in the next four, week by week, with the issues you don’t have yet picked out. Longbox asks ComicVine at most twice a day, one lookup for up to 100 series, and the page offers to follow the matched series you’ve read in the last three months.",
      "Save details into the file: from an issue’s ⋯ menu, after saving in Edit details, or for a whole series from its ⋯ menu, Longbox writes your corrections into the CBZ’s ComicInfo.xml in Dropbox, so other comic apps see them too. ComicVine’s characters, teams, storylines, link and issue id go in where the file has none. Everything else in the file’s tags stays as it was, and the pages are copied as they are, not packed again.",
      "Only CBZ files can take new details (CBR, CB7, CBT and PDF can’t be written in a browser). Longbox checks the new file reads back before it replaces the old one, and won’t write over a file that changed in Dropbox meanwhile. An issue stays in its series afterwards, with its cover and reading.",
      "The ComicVine self-test in Settings also checks finding a series’ issues by on-sale date, which New issues depends on.",
      "Official covers: a series matched on ComicVine can show ComicVine’s cover for each issue instead of the file’s first page (scanner credits, ads, a cover kept at the back), from the series’ ⋯ menu, or for every matched series at once in Settings, Covers. It syncs to your other devices. A cover you chose for an issue stays, and without a connection each file’s own cover shows.",
      "Credits from Metron: add your free Metron account in Settings, Metron, and Longbox fills in who worked on each issue (writer, artist, inker, colorist, letterer, cover artist, editor) for your matched series, from the series’ ⋯ menu or for all of them in Settings. Search, Creators and each creator’s page then find your comics by creator. Your file’s own tags and your edits come first. The sign-in stays on the device; the credits sync.",
      "Suggested storylines: Storylines opens with what to read next: storylines you’ve started (the latest first), ones you have every issue of, ComicVine story arcs several of your issues are in (add the whole storyline in one tap to see the rest in reading order), and stories your files’ tags group together.",
      "Buy what’s missing: a missing issue’s card, and each series under Gaps, link to a Midtown Comics search for the issue and for its collected editions.",
    ],
  },
  {
    version: '1.6.0',
    date: '2026-10-21',
    changes: [
      {
        heading: 'Longbox accounts',
        changes: [
          'Longbox accounts: sign in on any device and your library, your reading and your Dropbox come with you. Your account keeps your Dropbox connection, so a new device, your iPad say, never asks for the Dropbox app key or connects to Dropbox again.',
          'A new device signs in with a sign-in code: make one in Settings, Longbox account (or on the screen after you join) and type it into Longbox on the other device. A code has 8 letters and numbers, works once and lasts 15 minutes, so an iPad’s Home Screen app, which can’t open a link, signs in too. Where passkeys are switched on, Face ID, Touch ID or your device’s PIN signs you in as well.',
          'Accounts are by invitation. The owner makes invite links in Settings, Longbox account; whoever opens one makes an account and connects their own Dropbox. The owner also sees the people who use this Longbox and their links, and can send someone a sign-in link or remove them.',
          'Your Dropbox refresh token is kept encrypted with your account and never sent to your devices, which get short-lived access tokens instead. Signing out on one device leaves your other devices connected, and taking Dropbox off your account turns the connection off everywhere.',
          'A new device opens on Sign in to Longbox, with setting up a Longbox of your own (a Dropbox app key) folded away beneath it. A device connected to Dropbox itself keeps working as before, and Settings offers to keep its connection with your account.',
        ],
      },
      {
        heading: 'Finding your way',
        changes: [
          'A to Z down the side of Series (in title order), Creators and Characters: tap a letter to jump to it, or slide along the letters to run through the list. A letter with nothing under it lands on the next one; on a keyboard, type a letter to jump.',
          'Press ? for every keyboard shortcut, in the library and in the reader. In the reader, type a page number and press Enter to go straight to it.',
        ],
      },
      {
        heading: 'More kinds of comic',
        changes: [
          'Longbox reads CB7 (7-Zip), CBT (tar) and PDF comics as well as CBR and CBZ. They show up in your library with covers and page counts, along with the ComicInfo tags a CB7 or CBT carries, and open in the reader like any other.',
          'PDF pages are drawn to fit your screen, sharp on a high-resolution display. A password-protected PDF or 7-Zip file says so rather than failing quietly.',
        ],
      },
      {
        heading: 'Reading stats',
        changes: [
          'Reading stats, from Recently finished on Home: issues and pages read, your reading streak, issues by month and pages day by day, the series, creators and characters you read most, and a look back at any year.',
          'Stats count what you read in the reader, on every device. Issues marked read from a menu are counted apart, so ticking off a back catalog doesn’t look like a month of reading.',
          'From this version Longbox notes how many pages you read each day. Before it, pages count each finished issue whole.',
        ],
      },
      {
        heading: 'Backups',
        changes: [
          'Settings has a Backups section. Download a backup of everything you’ve made in Longbox (reading, ratings and notes, bookmarks, reading lists, storyline orders, corrections, storylines and the covers you chose, but never your ComicVine key), or a spreadsheet of every issue.',
          'Restore a backup from a file or from Dropbox: Longbox shows what it holds, then merges it in, the newest change winning, or after asking replaces everything with it on every device. Undo puts things back.',
          'Longbox saves a backup to your Dropbox each week, in Apps/Longbox/backups, and keeps the last four. You can turn that off under Settings, Backups.',
        ],
      },
      {
        heading: 'Saving and your devices',
        changes: [
          'What Longbox learns about your comics is kept in 17 small files instead of one big metadata.json, so a change saves only its own part. A device still on 1.5 keeps working from the old file until it updates, and what it learns is merged in.',
          'metadata.json no longer grows forever: what Longbox learned about a comic (its tags, page count and any cover you chose) goes a month after the file leaves your folders. A file that comes back sooner keeps all of it.',
          'Settings, Dropbox says how big Longbox’s files there are, and warns long before metadata.json nears the 150 MB Dropbox takes from Longbox.',
          'On an iPad or iPhone, Longbox suggests adding it to the Home Screen, since Safari clears a website’s data after a week without a visit while a Home Screen app keeps its own. Longbox also asks the browser to keep its data rather than clear it to free space.',
        ],
      },
      {
        heading: 'Covers, names and help',
        changes: [
          'A CBR that keeps its cover after its pages gets the right cover once you open it: the first page replaces a quick cover made from another one, on your other devices too. A cover you chose stays.',
          'A file named like “Saga 054.jpg.cbz” files as Saga #54: an image or archive ending left inside a name is dropped.',
          'Copy diagnostics also counts reading lists and offline downloads, and gives the size of each of Longbox’s files in Dropbox.',
          'What’s new puts a big release’s notes under a few headings, like these.',
        ],
      },
    ],
  },
  {
    version: '1.5.2',
    date: '2026-10-19',
    changes: [
      'Finding a storyline is quicker: Longbox looks in ComicVine’s list of storylines first, since ComicVine’s search doesn’t give storylines back, and tries the search only when the list has none by that name.',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-10-19',
    changes: [
      'Add a storyline finds storylines by name even when ComicVine’s search comes back empty for them: Longbox then looks through ComicVine’s list of storylines instead.',
      'The ComicVine self-test also checks finding a storyline by name, and checks a storyline’s reading order before you’ve added one of your own.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-10-19',
    changes: [
      {
        heading: 'Reading lists and storylines',
        changes: [
          'Reading lists: import community reading orders as CBL files (the format ComicRack, Kavita and Komga use), make your own from any issue’s or series’ ⋯ menu, or save a storyline as a list. Put the issues in the order you want, read on with Next in, and save a list back out as a CBL file. Lists sync to your other devices, and changes made on two devices before they synced are all kept.',
          'Put a storyline in your own order with Change order on its page. Your order syncs, and Use ComicVine’s order puts it back.',
          'The Gaps page, its want list and its CSV include the issues your storylines and reading lists are missing, and Home shows what’s next in the storylines and lists you’re partway through.',
        ],
      },
      {
        heading: 'Offline and speed',
        changes: [
          'Download a series, storyline or reading list for offline reading from its ⋯ menu. Downloads stay on the device until you remove them, within the space you choose under Settings, Offline reading (1 GB on a phone and 2 GB on a computer to start).',
          'Near the end of an issue, the next one downloads quietly so it opens at once, unless your device is set to save data.',
          'Longbox starts faster: the first load is about a quarter smaller, and each screen but Home loads when you first open it. Big libraries rebuild more than twice as fast, search keeps up with new comics instead of starting over, and long series show their first issues at once.',
          'Coming back to the tab checks Dropbox for changes without downloading everything again.',
        ],
      },
      {
        heading: 'Matching on ComicVine',
        changes: [
          'Series whose files ComicTagger or Mylar tagged match on ComicVine by themselves, and never in place of a match you made yourself. Match series, on the Series page and in Settings, suggests matches for the rest and uses the sure ones in one go.',
          'Issues numbered like 1.LR, 001.BEY or 5.NOW keep their numbers and match ComicVine’s, and CBRs whose pages are stored out of order get the right quick cover.',
        ],
      },
      {
        heading: 'Keyboard and screen readers',
        changes: [
          'Everything works from the keyboard: a Skip to content link, menus you move through with the arrow keys, dialogs that put you back where you were, reading orders you rearrange with the arrow keys, and Ctrl+Z (⌘Z on a Mac) to undo from a notice. The reader takes focus when it opens and hands it back when it closes.',
          'Screen readers hear each page’s title, how many search results there are, and issue names as you see them ("Read Saga No. 4"). Buttons and fields have darker outlines, small controls are easier to tap, and notices with an Undo button stay up for ten seconds.',
        ],
      },
      {
        heading: 'Syncing safely',
        changes: [
          'A cover you chose stays put: opening the comic no longer puts its first page back on every device.',
          'Settings changed on two devices merge one by one, two tabs on one device no longer undo each other’s reading progress, and a change made just before you close or reload is kept.',
          'Disconnecting Dropbox clears that account’s library from this device, and connecting a different account starts from its own library. Disconnect asks first if a cover you chose or a storyline you added hasn’t reached Dropbox yet.',
          'Longbox won’t save over files written by a newer version of itself on another device, and asks you to reload instead.',
          'Editing an issue keeps it in the series you moved it to and saves only what you changed, and a comic you delete and upload again keeps its corrections and reading progress. Changing folders during a scan scans the folders you chose, and the whole Dropbox plus a folder inside it no longer counts every comic twice.',
        ],
      },
      {
        heading: 'Settings, help and the lock',
        changes: [
          'If part of Longbox fails, you get a Reload button instead of a blank page. On a phone, a comic over 200 MB asks before opening, and Home fits the window on phones, tablets and computers.',
          'The version shows in small type under the Longbox logo. Settings has What’s new, a ComicVine self-test that checks the lookups Longbox depends on with your key, and Copy diagnostics: how Longbox is doing on this device, to paste into a message when something goes wrong, with file names and keys taken out.',
          'The password lock slows down repeated wrong passwords, turns an address away for ten minutes after 15 wrong ones, and can sign devices in with a secret of its own. A ComicVine lookup that takes longer than 15 seconds is given up instead of hanging.',
        ],
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-10-18',
    changes: [
      'The first release: a CBR and CBZ reader for comics in Dropbox, with series, runs and gaps, ratings, print copies, bookmarks, creators, ComicVine matching, storylines across series, sync between devices, offline reading and a password lock.',
    ],
  },
];
