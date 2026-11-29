/**
 * The keyboard, in one place: the reader acts on these keys and the shortcuts
 * sheet (?) lists them, so the two can't disagree.
 */
export type ReaderAction =
  | 'right'
  | 'left'
  | 'forward'
  | 'back'
  | 'first'
  | 'last'
  | 'fullscreen'
  | 'spread'
  | 'direction'
  | 'fit'
  | 'pages'
  | 'bookmark'
  | 'notes'
  | 'boxes'
  | 'quote'
  | 'help'
  | 'escape';

export interface Shortcut {
  /** As the sheet shows them. */
  show: string[];
  what: string;
}

export interface ReaderKey extends Shortcut {
  /** The KeyboardEvent.key values that do it. */
  keys: string[];
  action: ReaderAction;
  /** Only while notes are turned on. */
  notes?: boolean;
}

export const READER_KEYS: ReaderKey[] = [
  { keys: ['ArrowRight'], show: ['→'], what: 'Next page (the previous one when reading right to left)', action: 'right' },
  { keys: ['ArrowLeft'], show: ['←'], what: 'Previous page (the next one when reading right to left)', action: 'left' },
  { keys: [' ', 'PageDown'], show: ['Space', 'Page Down'], what: 'Down a tall page, then on to the next; with Shift, back', action: 'forward' },
  { keys: ['PageUp'], show: ['Page Up'], what: 'Previous page', action: 'back' },
  { keys: ['Home'], show: ['Home'], what: 'First page', action: 'first' },
  { keys: ['End'], show: ['End'], what: 'Last page', action: 'last' },
  { keys: ['f', 'F'], show: ['F'], what: 'Full screen', action: 'fullscreen' },
  { keys: ['d', 'D'], show: ['D'], what: 'One page, or two side by side', action: 'spread' },
  { keys: ['m', 'M'], show: ['M'], what: 'Right to left (manga), or left to right', action: 'direction' },
  { keys: ['z', 'Z', 'w', 'W'], show: ['Z', 'W'], what: 'Fit the page, its width, its height, or actual size', action: 'fit' },
  { keys: ['g', 'G'], show: ['G'], what: 'All pages', action: 'pages' },
  { keys: ['b', 'B'], show: ['B'], what: 'Bookmark this page, or take the bookmark off', action: 'bookmark' },
  { keys: ['n', 'N'], show: ['N'], what: 'Notes on this page', action: 'notes', notes: true },
  { keys: ['o', 'O'], show: ['O'], what: 'Show or hide the boxes notes are about', action: 'boxes', notes: true },
  { keys: ['q', 'Q'], show: ['Q'], what: 'Quote a balloon: drag a box around it, and its note opens on the quotation', action: 'quote', notes: true },
  { keys: ['?'], show: ['?'], what: 'These keys', action: 'help' },
  { keys: ['Escape'], show: ['Esc'], what: 'One step back: close a panel, undo zoom, show the controls, leave full screen, close the reader', action: 'escape' },
];

/** Going to a page by number, which the reader handles apart from the keys above. */
export const GO_TO_PAGE: Shortcut = { show: ['0–9', 'Enter'], what: 'Type a page number, then Enter to go to it' };

/** Keys anywhere else in Longbox. */
export const LIBRARY_KEYS: Shortcut[] = [
  { show: ['/'], what: 'Search' },
  { show: ['?'], what: 'These keys' },
  { show: ['A–Z', '#'], what: 'Jump to that letter on Series (in title order), Creators and Characters' },
  { show: ['↑', '↓'], what: 'Move through an open menu; on an issue’s handle while changing an order, move the issue' },
  { show: ['Ctrl+Z'], what: 'Undo, while a notice offers it (⌘Z on a Mac)' },
  { show: ['Esc'], what: 'Close a menu or dialog' },
];

/** The reader's keys, with or without the ones for notes. */
export function readerKeys(notesOn: boolean): ReaderKey[] {
  return notesOn ? READER_KEYS : READER_KEYS.filter((k) => !k.notes);
}

/** What a key does in the reader, if anything. */
export function readerAction(key: string, notesOn = true): ReaderAction | null {
  return readerKeys(notesOn).find((k) => k.keys.includes(key))?.action ?? null;
}
