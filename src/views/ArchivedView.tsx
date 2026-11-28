import { archiveComics, archiveSeries } from '../components/archive';
import { Icon } from '../components/Icon';
import { IssueTile } from '../components/IssueTile';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural, seriesTitle } from '../lib/format';
import { useStore } from '../store/store';

/**
 * Series and issues you archived: hidden from the rest of Longbox, with the
 * files left as they are in Dropbox. Restore puts them back.
 */
export function ArchivedView() {
  const archived = useStore((s) => s.library.archived);
  const total = archived.series.length + archived.comics.length;

  return (
    <div className="page page-archived">
      <PageHeader
        back={{ href: '#/series', label: 'All series' }}
        title={
          <>
            Archived <span className="count-pill">{total.toLocaleString()}</span>
          </>
        }
      />
      <p className="muted archived-intro">
        Archived series and issues are hidden from the rest of Longbox: the series list, Reading, search, gaps, storylines and stats. The files stay where they are in
        Dropbox. Restore puts them back on all your devices.
      </p>

      {!total ? (
        <EmptyState title="Nothing archived">
          <p>To archive a series, open its menu, or use Select on the series list. To archive an issue, open its menu, or use Select on its series page.</p>
        </EmptyState>
      ) : null}

      {archived.series.length ? (
        <section className="archived-section" aria-label="Archived series">
          <div className="section-head">
            <h2>Series</h2>
            <button type="button" className="button button-quiet" onClick={() => archiveSeries(archived.series, false)}>
              Restore all {archived.series.length > 1 ? `${archived.series.length.toLocaleString()} series` : ''}
            </button>
          </div>
          <div className="series-grid">
            {archived.series.map((s) => (
              <div key={s.key} className="archived-item">
                <SeriesCard series={s} />
                <button type="button" className="button" onClick={() => archiveSeries([s], false)} aria-label={`Restore ${seriesTitle(s)}`}>
                  <Icon name="archive" size={18} /> Restore
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {archived.comics.length ? (
        <section className="archived-section" aria-label="Archived issues">
          <div className="section-head">
            <h2>Issues</h2>
            <button type="button" className="button button-quiet" onClick={() => archiveComics(archived.comics, false)}>
              Restore all {archived.comics.length > 1 ? plural(archived.comics.length, 'issue') : ''}
            </button>
          </div>
          <div className="issue-grid">
            {archived.comics.map((c) => (
              <div key={c.id} className="archived-item">
                <IssueTile comic={c} showSeries />
                <button type="button" className="button" onClick={() => archiveComics([c], false)} aria-label={`Restore ${c.label}`}>
                  <Icon name="archive" size={18} /> Restore
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
