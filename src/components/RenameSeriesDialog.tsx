import { useState } from 'react';
import type { Series } from '../lib/library';
import { useStore } from '../store/store';
import { Modal } from './Modal';

export function RenameSeriesDialog({ series, onClose }: { series: Series; onClose: () => void }) {
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const [name, setName] = useState(series.name);
  const save = () => {
    setSeriesOverride(series.key, { name: name.trim() || undefined });
    onClose();
  };
  return (
    <Modal
      open
      title="Rename series"
      onClose={onClose}
      footer={
        <>
          {series.override?.name ? (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                setSeriesOverride(series.key, { name: undefined });
                onClose();
              }}
            >
              Use the name from the files
            </button>
          ) : (
            <span />
          )}
          <div className="button-row">
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="button button-primary" onClick={save}>
              Rename
            </button>
          </div>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field">
          <span>Series name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" />
        </label>
        <p className="muted">This changes how Longbox shows the series. Files in Dropbox stay as they are.</p>
      </form>
    </Modal>
  );
}
