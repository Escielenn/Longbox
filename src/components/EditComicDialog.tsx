import { useState } from 'react';
import { CREATOR_ROLES, ROLE_LABELS, splitList, type CreatorRole, type Creators } from '../lib/comicInfo';
import type { Comic } from '../lib/library';
import { parseComicFilename, parseSeriesFolder } from '../lib/parseFilename';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { toast } from './Toast';

const EDIT_ROLES: CreatorRole[] = ['writer', 'penciller', 'inker', 'colorist', 'letterer', 'coverArtist', 'editor'];

/** Correct what Longbox guessed about one comic. Corrections sync to every device. */
export function EditComicDialog({ comic, onClose }: { comic: Comic; onClose: () => void }) {
  const setComicOverride = useStore((s) => s.setComicOverride);
  const existing = useStore((s) => s.state.comicOverrides[comic.id]);
  const [series, setSeries] = useState(existing?.series ?? comic.seriesName);
  const [number, setNumber] = useState(existing?.number ?? comic.number ?? '');
  const [volumeYear, setVolumeYear] = useState(String(existing?.volumeYear ?? ''));
  const [title, setTitle] = useState(existing?.title ?? comic.title ?? '');
  const [publisher, setPublisher] = useState(existing?.publisher ?? comic.publisher ?? '');
  const [creators, setCreators] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const r of CREATOR_ROLES) out[r] = (comic.creators[r] ?? []).join(', ');
    return out;
  });

  const save = () => {
    const c: Creators = {};
    for (const r of EDIT_ROLES) {
      const list = splitList(creators[r] ?? '');
      if (list.length) c[r] = list;
    }
    const year = parseInt(volumeYear, 10);
    setComicOverride(comic.id, {
      series: series.trim() && series.trim() !== comic.seriesName ? series.trim() : existing?.series,
      number: number.trim() || undefined,
      volumeYear: Number.isFinite(year) && year > 1800 ? year : undefined,
      title: title.trim() || undefined,
      publisher: publisher.trim() || undefined,
      creators: c,
    });
    toast('Saved');
    onClose();
  };

  const reset = () => {
    setComicOverride(comic.id, null);
    toast('Back to the details from the file');
    onClose();
  };

  return (
    <Modal
      open
      title={`Edit ${comic.label}`}
      onClose={onClose}
      footer={
        <>
          {existing && Object.keys(existing).length > 1 ? (
            <button type="button" className="button button-quiet" onClick={reset}>
              Use details from the file
            </button>
          ) : (
            <span />
          )}
          <div className="button-row">
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="button button-primary" onClick={save}>
              Save
            </button>
          </div>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field field-wide">
          <span>Series</span>
          <input value={series} onChange={(e) => setSeries(e.target.value)} autoComplete="off" />
        </label>
        <label className="field">
          <span>Issue number</span>
          <input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="decimal" autoComplete="off" />
        </label>
        <label className="field">
          <span>Series start year</span>
          <input value={volumeYear} onChange={(e) => setVolumeYear(e.target.value)} inputMode="numeric" placeholder="e.g. 1963" autoComplete="off" />
        </label>
        <label className="field field-wide">
          <span>Story title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
        </label>
        <label className="field field-wide">
          <span>Publisher</span>
          <input value={publisher} onChange={(e) => setPublisher(e.target.value)} autoComplete="off" />
        </label>
        {EDIT_ROLES.map((r) => (
          <label className="field field-wide" key={r}>
            <span>{ROLE_LABELS[r]}</span>
            <input
              value={creators[r] ?? ''}
              onChange={(e) => setCreators({ ...creators, [r]: e.target.value })}
              placeholder="Names, separated by commas"
              autoComplete="off"
            />
          </label>
        ))}
        <p className="field-note field-wide">
          File: <code>{comic.file.path}</code>
        </p>
        <div className="field-wide">
          <button
            type="button"
            className="button button-quiet button-small"
            onClick={() => {
              const parsed = parseComicFilename(comic.file.name);
              const folder = parseSeriesFolder(comic.file.path.split('/').slice(-2, -1)[0] ?? '');
              if (parsed.series) setSeries(parsed.series);
              setNumber(parsed.number ?? '');
              setTitle(parsed.title ?? '');
              const year = parsed.volumeYear ?? folder.volumeYear;
              if (year) setVolumeYear(String(year));
              toast('Filled in from the file name. Save to keep it.');
            }}
          >
            <Icon name="sparkle" size={16} /> Fill in from the file name
          </button>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
