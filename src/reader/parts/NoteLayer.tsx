/**
 * What notes put on a page in the reader: nothing until you ask. "Show
 * boxes" outlines the parts of the page notes are about, and "Mark a region"
 * lets you drag a box over a panel or a balloon.
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { rectFromCorners } from '../../lib/annotations';
import type { NoteRect } from '../../lib/types';

export interface PageBox {
  id: string;
  rect: NoteRect;
  /** Its number in the notes panel's list for this page, from 1. */
  n: number;
}

function pct(v: number): string {
  return `${(v * 100).toFixed(3)}%`;
}

function boxStyle(r: NoteRect) {
  return { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) };
}

/**
 * Laid over one page image, the same size as it. Boxes are positioned in
 * fractions of the page, so they stay in place at any fit or zoom.
 */
export function NoteLayer({
  page,
  boxes,
  show,
  selected,
  drawing,
  onDrawn,
  onPick,
}: {
  page: number;
  boxes: PageBox[];
  /** Outline every box (otherwise only the one picked in the panel). */
  show: boolean;
  selected: string | null;
  /** Dragging a new box on this page. */
  drawing: boolean;
  onDrawn: (page: number, rect: NoteRect) => void;
  onPick: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [live, setLive] = useState<NoteRect | null>(null);
  const shown = boxes.filter((b) => show || b.id === selected);

  const at = (e: ReactPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1), y: Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1) };
  };
  // The page's own gestures (turning, zooming, the controls) stay out of it while drawing.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  if (!drawing && !shown.length) return null;
  return (
    <div
      ref={ref}
      className={`note-layer${drawing ? ' is-drawing' : ''}`}
      onPointerDown={
        drawing
          ? (e) => {
              stop(e);
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = at(e);
              start.current = { ...p, id: e.pointerId };
              setLive(null);
            }
          : undefined
      }
      onPointerMove={
        drawing
          ? (e) => {
              stop(e);
              const s = start.current;
              if (!s || s.id !== e.pointerId) return;
              const p = at(e);
              setLive({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
            }
          : undefined
      }
      onPointerUp={
        drawing
          ? (e) => {
              stop(e);
              const s = start.current;
              start.current = null;
              setLive(null);
              if (!s || s.id !== e.pointerId) return;
              const p = at(e);
              const rect = rectFromCorners(s.x, s.y, p.x, p.y);
              if (rect) onDrawn(page, rect);
            }
          : undefined
      }
      onPointerCancel={
        drawing
          ? (e) => {
              stop(e);
              start.current = null;
              setLive(null);
            }
          : undefined
      }
      onClick={drawing ? stop : undefined}
      aria-hidden={drawing ? undefined : 'true'}
    >
      {shown.map((b) => (
        <button
          key={b.id}
          type="button"
          tabIndex={-1}
          className={`note-box${b.id === selected ? ' is-selected' : ''}`}
          style={boxStyle(b.rect)}
          onPointerDown={stop}
          onPointerUp={stop}
          onClick={(e) => {
            stop(e);
            onPick(b.id);
          }}
          aria-label={`Note ${b.n}`}
        >
          <span className="note-box-n">{b.n}</span>
        </button>
      ))}
      {live ? <div className="note-box is-live" style={boxStyle(live)} /> : null}
    </div>
  );
}
