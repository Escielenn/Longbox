/**
 * What changed in each version, newest first, for "What's new" in Settings
 * and the note after an update. CHANGELOG.md in the repository says the same.
 */

export interface ChangelogEntry {
  version: string;
  /** When it shipped (YYYY-MM-DD). */
  date: string;
  /** One line each, in plain words. */
  changes: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.5.0-beta.4',
    date: '2026-10-19',
    changes: [
      'Reading lists changed on two devices before they synced keep what both did: the issues added on each, one taken out on either, a new name, and the moves.',
      'Undo after taking an issue out of a list puts it back where it was, and a list that names an issue twice shows it once, so Next in goes forward.',
      'A storyline you put in your own order keeps it once Longbox fetches the whole storyline from ComicVine.',
      'Offline reading: an issue two downloads share stays for both, two tabs downloading at once keep each other’s copies, Remove all offline copies clears everything, and a dropped connection tries again by itself.',
      'Turning to the next issue while it’s still downloading ahead waits for that download instead of starting another, and closing the reader stops it. On a phone, a comic over 200 MB isn’t downloaded ahead.',
      'Matching from your files’ tags waits for a connection instead of skipping series, leaves alone a series you matched by hand meanwhile, and won’t match a series to one with a different name.',
      'A CBR whose cover is stored last gets its quick cover from that page alone, without reading the archive up to it.',
      'Moving issues with the keyboard keeps your place, and taking one out moves to the next. The download progress in Settings no longer reads out every percent.',
    ],
  },
  {
    version: '1.5.0-beta.3',
    date: '2026-10-19',
    changes: [
      'Reading lists: import community reading orders as CBL files (the format ComicRack, Kavita and Komga use), make your own from any issue’s or series’ ⋯ menu, or save a storyline as a list. Drag issues into the order you want, read on with "Next in", and save a list back out as a CBL file. Lists sync to your other devices.',
      'Put a storyline in your own order with Change order on its page. Your order syncs, and Use ComicVine’s order puts it back.',
      'Download a series, storyline or reading list for offline reading from its ⋯ menu. Downloads stay on the device until you remove them, within the space you choose under Settings, Offline reading (1 GB on a phone and 2 GB on a computer to start).',
      'Near the end of an issue, the next one downloads quietly so it opens at once, unless your device is set to save data.',
      'The Gaps page, its want list and its CSV include the issues your storylines and reading lists are missing, and Home shows what’s next in the storylines and lists you’re partway through.',
      'Series whose files ComicTagger or Mylar tagged match on ComicVine by themselves. Match series, on the Series page and in Settings, suggests matches for the rest and uses the sure ones in one go.',
      'Issues numbered like 1.LR, 001.BEY or 5.NOW keep their numbers and match ComicVine’s.',
      'CBRs whose pages are stored out of order get the right quick cover.',
    ],
  },
  {
    version: '1.5.0-beta.2',
    date: '2026-10-19',
    changes: [
      'The version shows in small type under the Longbox logo, so you can tell when an update has reached a device.',
      'Everything works from the keyboard: a Skip to content link, menus you move through with the arrow keys, dialogs that put you back where you were, and Ctrl+Z (⌘Z on a Mac) to undo from a notice. The reader takes focus when it opens and hands it back when it closes.',
      'Screen readers hear each page’s title, how many search results there are, and issue names as you see them ("Read Saga No. 4").',
      'Notices with an Undo button stay up for ten seconds, and wait while you point at or tab to them.',
      'Buttons and fields have darker outlines, and small controls are easier to tap.',
      'Longbox starts faster: the first load is about a quarter smaller, and each screen but Home loads when you first open it.',
      'Big libraries rebuild more than twice as fast, search keeps up with new comics instead of starting over, and long series show their first issues at once.',
      'Coming back to the tab checks Dropbox for changes without downloading everything again.',
      'On a phone, a comic over 200 MB asks before opening, since it can need more memory than a phone tab gets.',
      'Settings, About has Copy diagnostics: how Longbox is doing on this device, to paste into a message when something goes wrong, with file names and keys taken out.',
      'The password lock slows down repeated wrong passwords and turns an address away for ten minutes after 15 wrong ones. It can sign devices in with a secret of its own instead of a key made from the password.',
      'A ComicVine lookup that takes longer than 15 seconds is given up instead of hanging, and answers are kept only in your browser.',
    ],
  },
  {
    version: '1.5.0-beta.1',
    date: '2026-10-18',
    changes: [
      'A cover you chose stays put: opening the comic no longer puts its first page back on every device.',
      'Disconnecting Dropbox clears that account’s library from this device, and connecting a different account starts from its own library instead of mixing in the last one. Disconnect asks first if a cover you chose or a storyline you added hasn’t reached Dropbox yet.',
      'Two tabs open on the same device no longer undo each other’s reading progress.',
      'Editing an issue keeps it in the series you moved it to, and saves only what you changed.',
      'Changing folders while a scan is running scans the folders you chose, and choosing the whole Dropbox along with a folder inside it no longer counts every comic twice.',
      'If part of Longbox fails, you get a Reload button instead of a blank page.',
      'Settings changed on two devices merge one by one, so a folder change on your phone can’t undo a publisher merge made on your laptop.',
      'A change made just before you close or reload is kept, and updates wait until they won’t interrupt you.',
      'Longbox won’t save over files written by a newer version of itself on another device, and asks you to reload instead.',
      'A comic you delete and upload again keeps its corrections along with its reading progress.',
      'A cover that needs the whole comic downloaded is never downloaded twice at once.',
      'Home fits the window on phones, tablets and computers.',
      'Settings shows the version, what’s new, and a ComicVine self-test that checks the lookups Longbox depends on with your key.',
    ],
  },
];
