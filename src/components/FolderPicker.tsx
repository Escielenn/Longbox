import { useEffect, useState } from 'react';
import { listSubfolders, type FolderItem } from '../lib/dropbox/scan';
import { Icon } from './Icon';

/** Browse Dropbox folders and pick the ones that hold comics. */
export function FolderPicker({ selected, onToggle }: { selected: string[]; onToggle: (path: string) => void }) {
  const [path, setPath] = useState('/');
  const [items, setItems] = useState<FolderItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setItems(null);
    setError(null);
    listSubfolders(path)
      .then((list) => live && setItems(list))
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [path]);

  const crumbs = path === '/' ? [] : path.split('/').filter(Boolean);
  const isSelected = (p: string) => selected.some((s) => s.toLowerCase() === p.toLowerCase());
  const coveredBy = (p: string) => selected.find((s) => s !== '/' && p.toLowerCase().startsWith(`${s.toLowerCase()}/`)) ?? (selected.includes('/') && p !== '/' ? '/' : undefined);

  return (
    <div className="folder-picker">
      <nav className="crumbs" aria-label="Folder path">
        <button type="button" className="crumb" onClick={() => setPath('/')} aria-current={path === '/' ? 'location' : undefined}>
          Dropbox
        </button>
        {crumbs.map((c, i) => {
          const p = `/${crumbs.slice(0, i + 1).join('/')}`;
          return (
            <span key={p} className="crumb-wrap">
              <Icon name="right" size={14} />
              <button type="button" className="crumb" onClick={() => setPath(p)} aria-current={p === path ? 'location' : undefined}>
                {c}
              </button>
            </span>
          );
        })}
      </nav>
      <div className="folder-current">
        <span>
          {path === '/' ? 'Your whole Dropbox' : crumbs[crumbs.length - 1]}
          {coveredBy(path) ? <span className="muted"> (already included)</span> : null}
        </span>
        <button type="button" className={`button${isSelected(path) ? ' button-primary' : ''}`} onClick={() => onToggle(path)} disabled={!!coveredBy(path)}>
          {isSelected(path) ? (
            <>
              <Icon name="check" size={18} /> Included
            </>
          ) : (
            'Include this folder'
          )}
        </button>
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {!items && !error ? <p className="muted folder-loading">Loading folders</p> : null}
      {items && !items.length ? <p className="muted">No folders inside.</p> : null}
      {items?.length ? (
        <ul className="folder-list">
          {items.map((f) => (
            <li key={f.path}>
              <button type="button" className="folder-row" onClick={() => setPath(f.path)}>
                <Icon name="folder" size={20} />
                <span className="folder-name">{f.name}</span>
                {isSelected(f.path) ? <span className="tag">Included</span> : null}
                <Icon name="right" size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
