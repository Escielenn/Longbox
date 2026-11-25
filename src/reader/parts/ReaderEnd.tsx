/** The card at the end of an issue: rate it, read the next one (in its storyline or series), or go back. */
import { ratingText, StarInput } from '../../components/Collection';
import { toast } from '../../components/Toast';
import { issueLabel } from '../../lib/format';
import { gapLabel, type Comic, type Series, type StorylineGap } from '../../lib/library';
import { closeReader, replaceReader, routeHref } from '../../router';
import { useStore } from '../../store/store';

/** The next issue in the series, and the issue numbers missing before it. */
export function nextInSeries(series: Series | undefined, comic: Comic): { next: Comic | null; skipped: string[] } {
  if (!series) return { next: null, skipped: [] };
  const i = series.comics.findIndex((c) => c.id === comic.id);
  const next = i >= 0 ? (series.comics[i + 1] ?? null) : null;
  if (!next || comic.numberValue == null || next.numberValue == null) return { next, skipped: [] };
  const skipped = series.run.missing.filter((m) => m.value > comic.numberValue! && m.value < next.numberValue!).map((m) => m.label);
  return { next, skipped };
}

export function ReaderEnd({
  comic,
  series,
  title,
  next,
  skipped,
  storyline,
  storylineNext,
  storylineSkipped,
  onStartOver,
}: {
  comic: Comic;
  series: Series | undefined;
  title: string;
  /** The next issue in the series, and the issues missing before it. */
  next: Comic | null;
  skipped: string[];
  /** The storyline or reading list this issue is being read in, if it's in one. */
  storyline: { name: string } | undefined;
  storylineNext: Comic | null;
  storylineSkipped: StorylineGap[];
  onStartOver(): void;
}) {
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  return (
    <div className="reader-end" role="region" aria-label="End of issue">
      <div className="reader-end-card">
        <p className="reader-end-kicker">Finished</p>
        <h2>{title}</h2>
        <div className="reader-end-rate">
          <span>Rate it</span>
          <StarInput
            value={comic.rating}
            label={`Rate ${title}`}
            onChange={(v) => {
              setIssueNotes([{ key: comic.noteKey, fileId: comic.id, current: comic.note }], { rating: v });
              toast(v ? `Rated ${ratingText(v)}` : 'Rating cleared');
            }}
          />
        </div>
        {storyline ? (
          storylineNext ? (
            <>
              {storylineSkipped.length ? (
                <p className="reader-end-note">
                  {storylineSkipped.length === 1
                    ? `${gapLabel(storylineSkipped[0])} comes next in ${storyline.name}, and it isn’t in your collection.`
                    : `${storylineSkipped.length} issues of ${storyline.name} come before the next one you have: ${storylineSkipped.slice(0, 3).map(gapLabel).join(', ')}${storylineSkipped.length > 3 ? '…' : ''}`}
                </p>
              ) : null}
              <button type="button" className="button button-primary button-large" onClick={() => replaceReader(storylineNext.id)} autoFocus>
                Next in {storyline.name}: {storylineNext.seriesName} {issueLabel(storylineNext)}
              </button>
            </>
          ) : (
            <p className="reader-end-note">That’s the last issue of {storyline.name} in your collection.</p>
          )
        ) : null}
        {next && next.id !== storylineNext?.id ? (
          <>
            {skipped.length && !storyline ? (
              <p className="reader-end-note">
                {skipped.length === 1 ? `#${skipped[0]} isn’t in your collection.` : `#${skipped[0]} to #${skipped[skipped.length - 1]} aren’t in your collection.`}
              </p>
            ) : null}
            <button type="button" className={`button button-large${storyline ? '' : ' button-primary'}`} onClick={() => replaceReader(next.id)} autoFocus={!storyline}>
              {storyline ? `Next in ${series?.name ?? 'the series'}: ` : 'Read '}
              {issueLabel(next)}
              {next.title ? `: ${next.title}` : ''}
            </button>
          </>
        ) : !storyline && series && series.comics.length > 1 ? (
          <p className="reader-end-note">That’s the last issue of {series.name} in your collection.</p>
        ) : null}
        <div className="button-row">
          <button type="button" className="button" onClick={onStartOver}>
            Start over
          </button>
          {series ? (
            <a
              className="button"
              href={routeHref({ name: 'seriesDetail', key: series.key })}
              onClick={(e) => {
                e.preventDefault();
                window.location.hash = routeHref({ name: 'seriesDetail', key: series.key });
              }}
            >
              Back to {series.name}
            </a>
          ) : null}
          <button type="button" className="button" onClick={closeReader}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
