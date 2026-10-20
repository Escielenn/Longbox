/** Settings, Offline reading: the space allowed, what is downloading, and what is kept. */
import { useOfflineProgress } from '../../components/OfflineControls';
import { toast } from '../../components/Toast';
import { bytes, plural } from '../../lib/format';
import { clearOffline, offlineUsage, removeOffline, stopOfflineDownloads, subscribeOfflineChanges, type OfflineUsage } from '../../lib/offline';
import { useStore } from '../../store/store';
import { Section } from './common';
import { useEffect, useState } from 'react';

/** Comics downloaded for offline reading: the space they may use, what's kept, and the download under way. */
export function OfflineSection() {
  const budget = useStore((s) => s.local.offlineMB);
  const setLocal = useStore((s) => s.setLocal);
  const progress = useOfflineProgress();
  const [usage, setUsage] = useState<OfflineUsage | null>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => void offlineUsage().then((u) => live && setUsage(u));
    refresh();
    const off = subscribeOfflineChanges(refresh);
    return () => {
      live = false;
      off();
    };
  }, []);
  const options = [500, 1000, 2000, 4000, 8000];
  if (!options.includes(budget)) options.push(budget);
  return (
    <Section
      title="Offline reading"
      description="Series, storylines and reading lists you download (from their ⋯ menus) stay on this device until you remove them, for reading with no connection."
    >
      <label className="field">
        <span>Space for offline reading</span>
        <select className="select" value={budget} onChange={(e) => setLocal({ offlineMB: parseInt(e.target.value, 10) })}>
          {options
            .sort((a, b) => a - b)
            .map((mb) => (
              <option key={mb} value={mb}>
                Up to {mb < 1000 ? `${mb} MB` : `${+(mb / 1000).toFixed(1)} GB`}
              </option>
            ))}
        </select>
      </label>
      {progress ? (
        <div className="settings-row">
          <div>
            {/* Read out as it changes: so only what's worth hearing, not every percent. */}
            <div role="status">
              <strong>{progress.paused ? 'Waiting for a connection' : `Downloading${progress.label ? ` ${progress.label}` : ''}`}</strong>
              <div className="muted">
                {plural(progress.waiting, 'issue')} to go
                {progress.error ? `. One couldn’t be downloaded: ${progress.error}` : ''}
              </div>
            </div>
            {progress.total && !progress.paused ? (
              <span className="storyline-bar" aria-hidden="true">
                <span style={{ width: `${Math.round((progress.loaded / progress.total) * 100)}%` }} />
              </span>
            ) : null}
          </div>
          <button type="button" className="button" onClick={stopOfflineDownloads}>
            Stop
          </button>
        </div>
      ) : null}
      {usage?.groups.length ? (
        <ul className="offline-groups">
          {usage.groups.map((g) => (
            <li key={g.key} className="settings-row">
              <div>
                <strong>{g.label}</strong>
                <div className="muted">
                  {g.key.startsWith('series:') ? 'Series' : g.key.startsWith('storyline:') ? 'Storyline' : 'Reading list'} · {plural(g.count, 'issue')}, {bytes(g.bytes)}
                </div>
              </div>
              <button
                type="button"
                className="button button-small"
                aria-label={`Remove ${g.label} from this device`}
                onClick={() => void removeOffline(g.key).then(() => toast(`${g.label} taken off this device`))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing downloaded for offline reading yet.</p>
      )}
      {usage?.count ? (
        <>
          <p className="muted">
            {plural(usage.count, 'comic')} kept, {bytes(usage.bytes)} of {budget < 1000 ? `${budget} MB` : `${+(budget / 1000).toFixed(1)} GB`}.
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button"
              onClick={() => void clearOffline().then(() => toast('Offline copies removed from this device'))}
            >
              Remove all offline copies
            </button>
          </div>
        </>
      ) : null}
    </Section>
  );
}
