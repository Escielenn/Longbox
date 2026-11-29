/**
 * The reader's keyboard: turning pages, typing a page number to go to, the
 * shortcuts for its options and panels, and Escape stepping back one thing at a time.
 */
import { isTextEntry, keyBelongsToControl } from '../../lib/focus';
import { closeReader } from '../../router';
import type { ReaderPrefs } from '../../store/store';
import { readerAction } from '../keys';
import { NO_ZOOM, type Zoom } from './pages';
import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';

export type ReaderPanel = 'settings' | 'grid' | 'keys' | 'notes' | null;

export interface KeyboardOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  go(delta: 1 | -1): void;
  goTo(page: number): void;
  rtl: boolean;
  continuous: boolean;
  double: boolean;
  ready: boolean;
  pageCount: number;
  panel: ReaderPanel;
  setPanel: Dispatch<SetStateAction<ReaderPanel>>;
  zoom: Zoom;
  setZoom: Dispatch<SetStateAction<Zoom>>;
  showChrome: boolean;
  reveal(ms?: number): void;
  conceal(): void;
  toggleFullscreen(): void;
  toggleDirection(): void;
  cycleFit(): void;
  toggleMark(): void;
  setReaderPrefs(patch: Partial<ReaderPrefs>): void;
  /** Notes are turned on: N opens their panel and O shows the boxes. */
  notesOn: boolean;
  toggleBoxes(): void;
  /** Drag a box around a balloon, for a note that opens on its quotation. */
  startQuote(): void;
}

/** Returns the page number being typed, if any, to go to on Enter. */
export function useReaderKeyboard(o: KeyboardOptions): string | null {
  const { stageRef, go, goTo, rtl, continuous, double, ready, pageCount, panel, setPanel, zoom, setZoom, showChrome, reveal, conceal, toggleFullscreen, toggleDirection, cycleFit, toggleMark, setReaderPrefs, notesOn, toggleBoxes, startQuote } = o;
  /** A page number being typed, to go to on Enter. */
  const [typed, setTyped] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A page number being typed: Enter goes there, Backspace takes a digit off, Escape
      // lets it go. Ahead of the focused control, so Enter doesn't press the button
      // that happens to have focus.
      if (typed != null && !isTextEntry(e.target)) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const n = parseInt(typed, 10);
          if (n >= 1 && n <= pageCount) {
            goTo(n - 1);
            conceal();
            setTyped(null);
          }
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          setTyped((t) => (t && t.length > 1 ? t.slice(0, -1) : null));
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setTyped(null);
          return;
        }
      }
      // Space on a button, arrows in the options or on the page slider, typing in a field:
      // those keys belong to the control, not to turning pages.
      if (keyBelongsToControl(e)) return;
      // Digits start (or add to) a page number to go to.
      if (/^[0-9]$/.test(e.key) && ready && pageCount > 1) {
        e.preventDefault();
        setTyped((t) => `${t ?? ''}${e.key}`.replace(/^0+/, '').slice(0, 4) || (t ?? null));
        return;
      }
      // Turning pages keeps the controls hidden (and puts them away if they were up).
      const next = () => {
        go(1);
        conceal();
      };
      const prev = () => {
        go(-1);
        conceal();
      };
      switch (readerAction(e.key, notesOn)) {
        case 'right':
          if (!continuous) {
            e.preventDefault();
            if (rtl) prev();
            else next();
          }
          break;
        case 'left':
          if (!continuous) {
            e.preventDefault();
            if (rtl) next();
            else prev();
          }
          break;
        case 'forward': {
          if (continuous) break;
          const st = stageRef.current;
          if (st && st.scrollHeight - st.clientHeight - st.scrollTop > 8 && !e.shiftKey) {
            e.preventDefault();
            st.scrollBy({ top: st.clientHeight * 0.85, behavior: 'smooth' });
          } else if (st && e.shiftKey && st.scrollTop > 8) {
            e.preventDefault();
            st.scrollBy({ top: -st.clientHeight * 0.85, behavior: 'smooth' });
          } else {
            e.preventDefault();
            if (e.shiftKey) prev();
            else next();
          }
          break;
        }
        case 'back':
          if (!continuous) {
            e.preventDefault();
            prev();
          }
          break;
        case 'first':
          e.preventDefault();
          goTo(0);
          conceal();
          break;
        case 'last':
          e.preventDefault();
          goTo(Math.max(0, pageCount - 1));
          conceal();
          break;
        case 'fullscreen':
          toggleFullscreen();
          break;
        case 'spread':
          setReaderPrefs({ layout: double ? 'single' : 'double', continuous: false });
          break;
        case 'direction':
          toggleDirection();
          break;
        case 'fit':
          cycleFit();
          break;
        case 'pages':
          setPanel((p) => (p === 'grid' ? null : 'grid'));
          break;
        case 'bookmark':
          if (ready) toggleMark();
          break;
        case 'notes':
          if (ready) setPanel((p) => (p === 'notes' ? null : 'notes'));
          break;
        case 'boxes':
          if (ready) toggleBoxes();
          break;
        case 'quote':
          if (ready) startQuote();
          break;
        case 'help':
          e.preventDefault();
          setPanel((p) => (p === 'keys' ? null : 'keys'));
          break;
        case 'escape':
          // One step back each time: close a panel, undo zoom, show the controls,
          // leave full screen, then close the reader.
          if (e.repeat) return; // held down: the browser takes it out of full screen
          e.preventDefault();
          if (panel) {
            setPanel(null);
            reveal(3000); // the panel belongs to the controls: back to them, not to bare pages
          } else if (zoom.s > 1) setZoom(NO_ZOOM);
          else if (!showChrome) reveal(3000);
          else if (document.fullscreenElement) void document.exitFullscreen();
          else closeReader();
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, goTo, rtl, continuous, pageCount, toggleFullscreen, double, setReaderPrefs, toggleDirection, cycleFit, panel, zoom.s, showChrome, reveal, conceal, ready, toggleMark, typed, notesOn, toggleBoxes, startQuote]); // eslint-disable-line react-hooks/exhaustive-deps

  // A typed page number that goes nowhere for a few seconds is let go.
  useEffect(() => {
    if (typed == null) return;
    const t = setTimeout(() => setTyped(null), 4000);
    return () => clearTimeout(t);
  }, [typed]);

  return typed;
}
