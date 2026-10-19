import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Menu, type MenuItem } from '../components/Menu';
import { Modal } from '../components/Modal';
import { useOffline } from '../components/OfflineControls';
import { OrderList } from '../components/OrderList';
import { EmptyState } from '../components/Shell';
import { toast } from '../components/Toast';
import { issueLabel, plural } from '../lib/format';
import { gapLabel, type ComicEntry, type StorylineGap } from '../lib/library';
import { moveKey, toCbl } from '../lib/lists';
import { removeOffline } from '../lib/offline';
import { navigate, openReader, type ReaderContext } from '../router';
import { useStore } from '../store/store';
import { listProgress } from './ListsView';

function RenameDialog({ name, onClose, onRename }: { name: string; onClose: () => void; onRename: (name: string) => void }) {
  const [value, setValue] = useState(name);
  return (
    <Modal open title="Rename the list" onClose={onClose}>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onRename(value.trim());
        }}
      >
        <input className="input" value={value} onChange={(e) => setValue(e.target.value)} aria-label="List name" autoFocus autoComplete="off" />
        <button type="submit" className="button button-primary" disabled={!value.trim()}>
          Rename
        </button>
      </form>
    </Modal>
  );
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'application/xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Reading list'}.cbl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ListView({ listId }: { listId: string }) {
  const list = useStore((s) => s.library.listsById.get(listId));
  const record = useStore((s) => s.lists.lists[listId]);
  const setListItems = useStore((s) => s.setListItems);
  const renameList = useStore((s) => s.renameList);
  const deleteList = useStore((s) => s.deleteList);
  const restoreList = useStore((s) => s.restoreList);
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const files = useMemo(() => (list ? list.entries.flatMap((e) => (e.kind === 'comic' ? [e.comic.file] : [])) : []), [list]);
  const offline = useOffline({ key: `list:${listId}`, label: list?.name ?? 'Reading list' }, files);

  const back = (
    <a className="back-link" href="#/lists">
      <Icon name="left" size={18} />
      Reading lists
    </a>
  );

  if (!list || !record) {
    return (
      <div className="page">
        {back}
        <EmptyState title={record?.deleted ? `${record.name} was deleted` : 'No reading list here'}>
          {record?.deleted ? (
            <button type="button" className="button" onClick={() => restoreList(listId)}>
              Bring it back
            </button>
          ) : null}
        </EmptyState>
      </div>
    );
  }

  const context: ReaderContext = { kind: 'list', id: list.id };
  const yours = list.entries.filter((e): e is ComicEntry => e.kind === 'comic').map((e) => e.comic);
  const missing = list.entries.filter((e): e is StorylineGap => e.kind === 'missing');
  const current = yours.find((c) => c.status === 'reading') ?? yours.find((c) => c.status !== 'read') ?? null;

  const menu: MenuItem[] = [
    ...(offline.item ? [offline.item] : []),
    { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(true) },
    { label: 'Save as a CBL file', icon: 'download', onSelect: () => download(list.name, toCbl(list.name, record.items)) },
    {
      label: 'Delete the list',
      icon: 'trash',
      onSelect: () => {
        deleteList(list.id);
        void removeOffline(`list:${list.id}`);
        navigate({ name: 'lists' });
        toast(`${list.name} deleted`, 'info', { label: 'Undo', run: () => restoreList(list.id) });
      },
    },
  ];

  const remove = (key: string) => {
    const before = record.items;
    const gone = before.find((i) => i.id === key);
    setListItems(list.id, before.filter((i) => i.id !== key));
    const entry = list.entries.find((e) => (e.kind === 'comic' ? e.key : e.id) === key);
    const label = entry ? (entry.kind === 'comic' ? entry.comic.label : gapLabel(entry)) : (gone?.series ?? 'Issue');
    toast(`${label} taken out of ${list.name}`, 'info', { label: 'Undo', run: () => setListItems(list.id, before) });
  };

  const move = (key: string, to: number) => {
    const ids = moveKey(
      record.items.map((i) => i.id),
      key,
      to,
    );
    const byId = new Map(record.items.map((i) => [i.id, i]));
    setListItems(
      list.id,
      ids.map((id) => byId.get(id)!),
    );
  };

  return (
    <div className="page page-storyline">
      {back}
      <header className="index-card storyline-head">
        <div className="index-card-top">
          <h1 className="series-title">{list.name}</h1>
          <span className="filed">Reading list</span>
        </div>
        <div className="storyline-head-body">
          <p className="storyline-progress">{listProgress(list)}</p>
          {offline.line ? <p className="offline-line">{offline.line}</p> : null}
          {list.entries.length ? (
            <span className="storyline-bar is-large" aria-hidden="true">
              <span style={{ width: `${Math.round((list.owned / list.entries.length) * 100)}%` }} />
            </span>
          ) : null}
          {list.source ? <p className="muted">Imported from {list.source}.</p> : null}
          <div className="series-actions">
            {current ? (
              <button type="button" className="button button-primary" onClick={() => openReader(current.id, undefined, context)}>
                <Icon name="play" size={18} />
                {current.status === 'reading' ? 'Continue' : yours.some((c) => c.status === 'read') ? 'Read next' : 'Start reading'}: {current.seriesName} {issueLabel(current)}
              </button>
            ) : yours.length ? (
              <button type="button" className="button button-primary" onClick={() => openReader(yours[0].id, undefined, context)}>
                <Icon name="play" size={18} />
                Read again
              </button>
            ) : null}
            {missing.length ? (
              <button
                type="button"
                className="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${list.name}: ${missing.map(gapLabel).join(', ')}`);
                  toast('Want list copied');
                }}
              >
                <Icon name="copy" size={18} />
                Copy want list
              </button>
            ) : null}
            <Menu label="More list options" items={menu} />
          </div>
        </div>
      </header>

      <section className="storyline-order-panel" aria-label="Reading order">
        <div className="section-head">
          <h2>Reading order</h2>
          <span className="muted">{missing.length ? `${plural(missing.length, 'issue')} not in your Dropbox` : ''}</span>
          {list.entries.length ? (
            <span className="section-tools">
              <button type="button" className={`button button-small${editing ? ' button-primary' : ''}`} onClick={() => setEditing(!editing)} aria-pressed={editing}>
                {editing ? 'Done' : 'Change order'}
              </button>
            </span>
          ) : null}
        </div>
        {editing ? <p className="order-hint">Drag an issue by its handle, or use its arrows; × takes it out. Changes are saved as you go and reach your other devices.</p> : null}
        {list.entries.length ? (
          <OrderList entries={list.entries} context={context} editing={editing} onMove={move} onRemove={remove} />
        ) : (
          <EmptyState title="Nothing in this list yet">
            <p>Add issues from the ⋯ menu on any issue (Add to a reading list), or a whole series from its menu.</p>
          </EmptyState>
        )}
      </section>
      {renaming ? (
        <RenameDialog
          name={list.name}
          onClose={() => setRenaming(false)}
          onRename={(name) => {
            renameList(list.id, name);
            setRenaming(false);
          }}
        />
      ) : null}
    </div>
  );
}
