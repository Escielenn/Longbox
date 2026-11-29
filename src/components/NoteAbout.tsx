/** What a note is attached to, as a link: the issue card, the series page or the character page. */
import type { PlaceInfo } from '../lib/annotationExport';
import { routeHref } from '../router';
import { openIssueSheet } from './IssueSheet';

/** What a note is about, as a link: the issue card, or the series page. */
export function NoteAbout({ place }: { place: PlaceInfo }) {
  if (place.kind === 'character') {
    return (
      <p className="note-about">
        <span className="note-about-kind">Character</span>
        {place.characterKey ? <a href={routeHref({ name: 'characterDetail', key: place.characterKey })}>{place.label}</a> : <span>{place.label}</span>}
      </p>
    );
  }
  if (place.kind === 'run') {
    return (
      <p className="note-about">
        <span className="note-about-kind">Issues</span>
        {place.series ? <a href={routeHref({ name: 'seriesDetail', key: place.series.key })}>{place.label}</a> : <span>{place.label}</span>}
      </p>
    );
  }
  if (place.kind === 'series') {
    return (
      <p className="note-about">
        <span className="note-about-kind">Series</span>
        {place.series ? <a href={routeHref({ name: 'seriesDetail', key: place.series.key })}>{place.label}</a> : <span>{place.label}</span>}
      </p>
    );
  }
  const series = place.series;
  const open = place.comic
    ? () => openIssueSheet({ kind: 'comic', id: place.comic!.id })
    : series && place.issueKey
      ? () => openIssueSheet({ kind: 'gap', seriesKey: series.key, cellKey: place.issueKey!, label: place.issueKey!.startsWith('@') ? '' : place.issueKey! })
      : null;
  return (
    <p className="note-about">
      <span className="note-about-kind">Issue</span>
      {open ? (
        <button type="button" className="link-button" onClick={open}>
          {place.label}
        </button>
      ) : (
        <span>{place.label}</span>
      )}
      {series ? (
        <a className="muted" href={routeHref({ name: 'seriesDetail', key: series.key })}>
          {series.name}
        </a>
      ) : null}
    </p>
  );
}
