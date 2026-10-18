/**
 * Publishers: spellings of one publisher ("Marvel", "Marvel Comics",
 * "Marvel Entertainment") already show as one. Here you merge the rest by
 * hand (Atlas into Marvel, say), rename one, or separate a merge again.
 * The choices sync with your settings.
 */
import { useMemo, useState } from 'react';
import { plural } from '../lib/format';
import type { PublisherEntry } from '../lib/library';
import { useStore } from '../store/store';
import { Modal } from './Modal';
import { toast } from './Toast';

export function PublishersDialog({ onClose }: { onClose: () => void }) {
  const publishers = useStore((s) => s.library.publishers);
  const chosen = useStore((s) => s.state.settings.publisherNames);
  const mergePublishers = useStore((s) => s.mergePublishers);
  const separatePublishers = useStore((s) => s.separatePublishers);
  const setSettings = useStore((s) => s.setSettings);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');

  const selection = useMemo(() => publishers.filter((p) => picked.has(p.name)), [publishers, picked]);
  // Suggest the name of the biggest publisher picked.
  const suggestion = [...selection].sort((a, b) => b.seriesCount - a.seriesCount)[0]?.name ?? '';
  const target = (name.trim() || suggestion).trim();

  const toggle = (p: PublisherEntry) => {
    const next = new Set(picked);
    if (next.has(p.name)) next.delete(p.name);
    else next.add(p.name);
    setPicked(next);
    setName('');
  };

  const withUndo = (message: string) => {
    const before = chosen ? { ...chosen } : undefined;
    toast(message, 'info', { label: 'Undo', run: () => setSettings({ publisherNames: before }) });
  };

  const apply = () => {
    if (!selection.length || !target) return;
    const keys = selection.flatMap((p) => p.keys);
    const before = chosen ? { ...chosen } : undefined;
    mergePublishers(keys, target);
    setPicked(new Set());
    setName('');
    const message = selection.length > 1 ? `Merged ${plural(selection.length, 'publisher')} into ${target}` : `Renamed to ${target}`;
    toast(message, 'info', { label: 'Undo', run: () => setSettings({ publisherNames: before }) });
  };

  return (
    <Modal
      open
      wide
      title="Publishers"
      onClose={onClose}
      className="publishers-dialog"
      footer={
        selection.length ? (
          <form
            className="publisher-merge"
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <label className="field">
              <span>{selection.length > 1 ? `Show ${plural(selection.length, 'publisher')} as` : 'Rename to'}</span>
              <input className="input" value={name} placeholder={suggestion} onChange={(e) => setName(e.target.value)} list="publisher-names" autoComplete="off" />
              <datalist id="publisher-names">
                {selection.map((p) => (
                  <option key={p.name} value={p.name} />
                ))}
              </datalist>
            </label>
            <div className="button-row">
              <button type="button" className="button" onClick={() => setPicked(new Set())}>
                Clear
              </button>
              <button type="submit" className="button button-primary" disabled={!target || (selection.length === 1 && target === selection[0].name)}>
                {selection.length > 1 ? 'Merge' : 'Rename'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <span className="muted">Tick two or more to merge them, or one to rename it.</span>
            <button type="button" className="button" onClick={onClose}>
              Done
            </button>
          </>
        )
      }
    >
      <p className="muted">
        Different spellings of the same publisher already show as one; the other spellings are listed under each name. Merge the ones Longbox can’t tell are
        the same.
      </p>
      {publishers.length ? (
        <ul className="publisher-list">
          {publishers.map((p) => {
            const others = p.spellings.filter((s) => s !== p.name);
            const byHand = p.keys.filter((k) => chosen?.[k] != null);
            return (
              <li key={p.name} className={picked.has(p.name) ? 'is-picked' : ''}>
                <label className="check">
                  <input type="checkbox" checked={picked.has(p.name)} onChange={() => toggle(p)} />
                  <span className="publisher-text">
                    <strong>{p.name}</strong>
                    <span className="muted">
                      {plural(p.seriesCount, 'series', 'series')}
                      {others.length ? `. Also written ${others.join(', ')}` : ''}
                    </span>
                  </span>
                </label>
                {byHand.length ? (
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    onClick={() => {
                      separatePublishers(byHand);
                      withUndo(p.mergedKeys.length ? `Separated ${p.name}` : `${p.name} is back to its usual name`);
                    }}
                  >
                    {p.mergedKeys.length ? 'Separate' : 'Reset name'}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">No publishers yet. They come from ComicInfo.xml, folder names and ComicVine.</p>
      )}
    </Modal>
  );
}
