import { CHANGELOG } from '../lib/changelog';
import { APP_VERSION, versionLabel } from '../lib/version';
import { Modal } from './Modal';

function shipped(date: string): string {
  const [y, m, d] = date.split('-').map((x) => parseInt(x, 10));
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

/** What changed in this version (and the ones before it). */
export function WhatsNewDialog({ onClose }: { onClose: () => void }) {
  const [latest, ...earlier] = CHANGELOG;
  return (
    <Modal open title={`What’s new in Longbox ${versionLabel(latest.version)}`} onClose={onClose} className="whats-new">
      <ul className="whats-new-list">
        {latest.changes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      {earlier.length ? (
        <details className="whats-new-earlier">
          <summary>Earlier versions</summary>
          {earlier.map((e) => (
            <section key={e.version}>
              <h3>
                {versionLabel(e.version)} <span className="muted">{shipped(e.date)}</span>
              </h3>
              <ul className="whats-new-list">
                {e.changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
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
