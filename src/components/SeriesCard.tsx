import type { Series } from '../lib/library';
import { issueLabel, seriesSummary } from '../lib/format';
import { routeHref } from '../router';
import { Cover } from './Cover';
import { RunStrip } from './RunStrip';

export function SeriesCard({ series }: { series: Series }) {
  const missing = series.run.missing.length;
  return (
    <a className="series-card" href={routeHref({ name: 'seriesDetail', key: series.key })}>
      <Cover file={series.cover.file} title={series.name} number={issueLabel(series.cover)} />
      <div className="series-card-body">
        <h3 className="series-card-title">{series.name}</h3>
        <p className="series-card-meta">
          {series.volumeLabel ? <span>{series.volumeLabel}</span> : null}
          {series.publisher ? <span>{series.publisher}</span> : null}
          {series.format === 'collected' ? <span>Collected</span> : null}
          {series.format === 'annual' ? <span>Annuals</span> : null}
        </p>
        <RunStrip run={series.run} />
        <p className="series-card-stat">
          <span>{seriesSummary(series)}</span>
          {missing > 0 ? <span className="stat-missing">{missing.toLocaleString()} missing</span> : null}
          {series.run.complete && series.run.expectedCount > 1 ? <span className="stat-complete">Complete</span> : null}
        </p>
      </div>
    </a>
  );
}
