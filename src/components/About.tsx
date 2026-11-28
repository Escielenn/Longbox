/**
 * Shared pieces for descriptions, casts and storylines: text that opens with
 * "More", and chips that link to character and storyline pages.
 */
import { useState } from 'react';
import { paragraphs } from '../lib/cvText';
import { creatorKey } from '../lib/library';
import { routeHref } from '../router';
import { Icon } from './Icon';
import { safeCvUrl } from '../lib/safeUrl';

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).replace(/\s+\S*$/, '')}…`;
}

/** A description: the first part, with More to read the rest, and where it came from. */
export function Expandable({
  text,
  source,
  url,
  limit = 320,
}: {
  text: string;
  source?: 'tags' | 'comicvine' | null;
  url?: string | null;
  limit?: number;
}) {
  const [open, setOpen] = useState(false);
  url = safeCvUrl(url);
  const paras = paragraphs(text);
  if (!paras.length) return null;
  const long = text.length > limit || paras.length > 1;
  const shown = open || !long ? paras : [clip(paras[0], limit)];
  return (
    <div className="about-text">
      {shown.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {long || source ? (
        <p className="about-foot">
          {long ? (
            <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Less' : 'More'}
            </button>
          ) : null}
          {source === 'comicvine' ? (
            <span className="muted">
              From{' '}
              {url ? (
                <a className="text-link" href={url} target="_blank" rel="noopener noreferrer">
                  ComicVine
                </a>
              ) : (
                'ComicVine'
              )}
            </span>
          ) : source === 'tags' ? (
            <span className="muted">From the file’s tags</span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** Characters and teams as links to their pages. */
export function CastChips({ names, max = 18, onNavigate }: { names: string[]; max?: number; onNavigate?: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? names : names.slice(0, max);
  return (
    <ul className="chip-list chip-list-small">
      {shown.map((n) => (
        <li key={n}>
          <a className="chip" href={routeHref({ name: 'characterDetail', key: creatorKey(n) })} onClick={onNavigate}>
            {n}
          </a>
        </li>
      ))}
      {names.length > shown.length ? (
        <li>
          <button type="button" className="chip chip-more" onClick={() => setAll(true)}>
            {names.length - shown.length} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** Storylines as links to their pages. */
export function StorylineChips({ storylines, onNavigate }: { storylines: Array<{ key: string; name: string }>; onNavigate?: () => void }) {
  return (
    <ul className="chip-list chip-list-small">
      {storylines.map((s) => (
        <li key={s.key}>
          <a className="chip chip-storyline" href={routeHref({ name: 'storylineDetail', key: s.key })} onClick={onNavigate}>
            <Icon name="storyline" size={14} />
            {s.name}
          </a>
        </li>
      ))}
    </ul>
  );
}
