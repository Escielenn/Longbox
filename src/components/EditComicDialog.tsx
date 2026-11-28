import { useState } from 'react';
import { CREATOR_ROLES, ROLE_LABELS } from '../lib/comicInfo';
import { EDIT_ROLES, editPatch, type EditForm } from '../lib/editComic';
import type { Comic } from '../lib/library';
import { parseComicFilename, parseSeriesFolder } from '../lib/parseFilename';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { canSaveToFile, saveDetailsWithToasts } from './saveToFiles';
import { toast } from './Toast';

/** Correct what Longbox guessed about one comic. Corrections sync to every device. */
export function EditComicDialog({ comic, onClose }: { comic: Comic; onClose: () => void }) {
  const setComicOverride = useStore((s) => s.setComicOverride);
  const patchComicOverrides = useStore((s) => s.patchComicOverrides);
  const existing = useStore((s) => s.state.comicOverrides[comic.id]);
  // The form as it opened: only what you change from this is saved.
  const [initial] = useState<EditForm>(() => {
    const creators: Record<string, string> = {};
    for (const r of CREATOR_ROLES) creators[r] = (comic.creators[r] ?? []).join(', ');
    return {
      series: existing?.series ?? comic.seriesName,
      number: existing?.number ?? comic.number ?? '',
      volumeYear: String(existing?.volumeYear ?? ''),
      title: existing?.title ?? comic.title ?? '',
      publisher: existing?.publisher ?? comic.publisher ?? '',
      creators,
    };
  });
  const [series, setSeries] = useState(initial.series);
  const [number, setNumber] = useState(initial.number);
  const [volumeYear, setVolumeYear] = useState(initial.volumeYear);
  const [title, setTitle] = useState(initial.title);
  const [publisher, setPublisher] = useState(initial.publisher);
  const [creators, setCreators] = useState<Record<string, string>>(initial.creators);

  const save = () => {
    const patch = editPatch(initial, { series, number, volumeYear, title, publisher, creators });
    if (Object.keys(patch).length) {
      patchComicOverrides([comic.id], patch);
      toast(
        'Saved',
        'info',
        canSaveToFile(comic)
          ? {
              label: 'Save into the file too',
              run: () => {
                const now = useStore.getState().library.byId.get(comic.id);
                if (now) void saveDetailsWithToasts([now]);
              },
            }
          : undefined,
      );
    }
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
          {existing && Object.keys(existing).some((k) => !['updatedAt', 'h', 'p', 'pageOne'].includes(k)) ? (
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
