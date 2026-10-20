import { changeGroups, CHANGELOG, type ChangelogEntry } from '../lib/changelog';
import { APP_VERSION, versionLabel } from '../lib/version';
import { Modal } from './Modal';

function shipped(date: string): string {
  const [y, m, d] = date.split('-').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

/** A version's changes: a list, or for a big release a list under each heading. */
function Changes({ entry, level }: { entry: ChangelogEntry; level: 'h3' | 'h4' }) {
  const Heading = level;
  return (
    <>
      {changeGroups(entry).map((g) => (
        <div key={g.heading || 'changes'} className="whats-new-group">
          {g.heading ? <Heading className="whats-new-heading">{g.heading}</Heading> : null}
          <ul className="whats-new-list">
            {g.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** What changed in this version (and the ones before it). */
export function WhatsNewDialog({ onClose }: { onClose: () => void }) {
  const [latest, ...earlier] = CHANGELOG;
  return (
    <Modal open title={`What’s new in Longbox ${versionLabel(latest.version)}`} onClose={onClose} className="whats-new">
      <Changes entry={latest} level="h3" />
      {earlier.length ? (
        <details className="whats-new-earlier">
          <summary>Earlier versions</summary>
          {earlier.map((e) => (
            <section key={e.version}>
              <h3>
                {versionLabel(e.version)} <span className="muted">{shipped(e.date)}</span>
              </h3>
              <Changes entry={e} level="h4" />
            </section>
          ))}
        </details>
      ) : null}
      <p className="muted">
        This is Longbox {APP_VERSION}, released {shipped(latest.date)}.
      </p>
    </Modal>
  );
}
