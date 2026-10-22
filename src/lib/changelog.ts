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
    version: '1.6.0-beta.6',
    date: '2026-10-21',
    changes: [
      'Signing in a new device needs only a sign-in code: make one on a device that’s signed in (Settings, Longbox account, Make a sign-in code) and type it into Longbox on the other one. A code has 8 letters and numbers, works once and lasts 15 minutes, so an iPad’s Home Screen app, which can’t open a link, signs in without the Dropbox app key.',
      'A new device opens on Sign in to Longbox. Setting up a Longbox of your own with a Dropbox app key is still there, folded away beneath it.',
      'Accounts work with passkeys switched off in Supabase: joining skips the passkey, and Sign in with a passkey appears once they’re on. Settings tells the owner where to switch them on.',
      'The You’re all set screen after joining makes a sign-in code for your next device, and an invite link pasted into the sign-in box works too.',
      'A to Z down the side of Series (in title order), Creators and Characters: tap a letter to jump to it, or slide along the letters to run through the list. A letter with nothing under it lands on the next one; on a keyboard, type a letter to jump.',
    ],
  },
  {
    version: '1.6.0-beta.5',
    date: '2026-10-20',
    changes: [
      'Longbox accounts: sign in with a passkey (Face ID, Touch ID or your device’s PIN). Your account keeps your Dropbox connection, so a new device, your iPad say, only signs in, with no app key and no connecting Dropbox again.',
      'Accounts are by invitation. The owner makes invite links in Settings, Longbox account; whoever opens one makes an account, saves a passkey and connects their own Dropbox.',
      'Settings, Longbox account lists your passkeys, so you can add one on each device or remove one. The owner also sees the people who use this Longbox and their invite links, and can send a sign-in link to someone who lost their passkey, or remove them.',
      'Your Dropbox refresh token is kept encrypted with your account and never sent to your devices; they get short-lived access tokens instead. Signing out on one device leaves your other devices connected, and taking Dropbox off your account turns the connection off everywhere.',
      'A device without your passkey (one outside iCloud Keychain or Google Password Manager) signs in with a one-time link you make in Settings, Longbox account, then saves a passkey of its own.',
      'A device connected to Dropbox itself keeps working as before, and Settings offers to keep its connection with your account.',
    ],
  },
  {
    version: '1.6.0-beta.4',
    date: '2026-10-20',
    changes: [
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
    ],
  },
  {
    version: '1.6.0-beta.3',
    date: '2026-10-20',
    changes: [
      'Settings, Dropbox explains what another device needs. Until the Dropbox app key is built into Longbox, each new device asks for it, so Settings shows the key with a Copy button and how to build it in once; after that a new device only needs Connect Dropbox.',
      'On an iPad or iPhone, Longbox suggests adding it to the Home Screen: Safari clears a website’s data after a week without a visit, which signs Longbox out of Dropbox, while a Home Screen app keeps its own.',
      'Longbox asks the browser to keep its data (your library and your Dropbox sign-in) rather than clear it to free space.',
    ],
  },
  {
    version: '1.6.0-beta.2',
    date: '2026-10-19',
    changes: [
      {
        heading: 'Backups',
        changes: [
          'Settings has a Backups section. Download a backup of everything you’ve made in Longbox (reading, ratings and notes, bookmarks, reading lists, storyline orders, corrections, storylines and the covers you chose, but never your ComicVine key), or a spreadsheet of every issue.',
          'Restore a backup from a file or from Dropbox: Longbox shows what it holds, then merges it in, the newest change winning, or after asking replaces everything with it on every device. Undo puts things back.',
          'Longbox saves a backup to your Dropbox each week, in Apps/Longbox/backups, and keeps the last four. You can turn that off under Settings, Backups.',
        ],
      },
      {
        heading: 'Saving',
        changes: [
          'What Longbox learns about your comics is kept in 17 small files instead of one big metadata.json, so a change saves only its own part. A device still on 1.5 keeps working from the old file until it updates, and what it learns is merged in.',
        ],
      },
    ],
  },
  {
    version: '1.6.0-beta.1',
    date: '2026-10-19',
    changes: [
      {
        heading: 'Keyboard',
        changes: [
          'Press ? for every keyboard shortcut, in the library and in the reader. In the reader, type a page number and press Enter to go straight to it.',
        ],
      },
      {
        heading: 'Covers and file names',
        changes: [
          'A CBR that keeps its cover after its pages gets the right cover once you open it: the first page replaces a quick cover made from another one, on your other devices too. A cover you chose stays.',
          'A file named like “Saga 054.jpg.cbz” files as Saga #54: an image or archive ending left inside a name is dropped.',
        ],
      },
      {
        heading: 'Settings and Dropbox',
        changes: [
          'metadata.json no longer grows forever: what Longbox learned about a comic (its tags, page count and any cover you chose) goes a month after the file leaves your folders. A file that comes back sooner keeps all of it.',
          'Settings, Dropbox says how big Longbox’s files there are, and warns long before metadata.json nears the 150 MB Dropbox takes from Longbox.',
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
