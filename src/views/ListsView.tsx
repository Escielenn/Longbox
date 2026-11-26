import { useRef, useState, type ReactNode } from 'react';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { EmptyState, PageHeader } from '../components/Shell';
import { toast } from '../components/Toast';
import { CblError, parseCbl } from '../lib/cbl';
import { issueLabel, plural } from '../lib/format';
import type { ComicEntry, ReadingListView } from '../lib/library';
import { itemsFromCbl } from '../lib/lists';
import { navigate, routeHref } from '../router';
import { useStore } from '../store/store';
import { ReadingOrderTabs } from './StorylinesView';

/** "12 of 40 on hand, 3 read" */
export function listProgress(list: ReadingListView): string {
  const total = list.entries.length;
  if (!total) return 'No issues yet';
  const have = list.owned === total ? `All ${plural(total, 'issue')} on hand` : `${list.owned.toLocaleString()} of ${plural(total, 'issue')} on hand`;
  return list.owned ? `${have}, ${list.read.toLocaleString()} read` : have;
}

function ListCard({ list }: { list: ReadingListView }) {
  const covers = list.entries
    .filter((e): e is ComicEntry => e.kind === 'comic')
    .slice(0, 3)
    .map((e) => e.comic);
  const total = list.entries.length;
  return (
    <li>
      <a className="storyline-card" href={routeHref({ name: 'listDetail', id: list.id })}>
        <span className={`storyline-covers n-${Math.max(1, covers.length)}`} aria-hidden="true">
          {covers.length ? (
            covers.map((c) => (
              <span key={c.id} className="storyline-cover">
                <Cover file={c.file} title={c.seriesName} number={issueLabel(c)} fallback={c.cvCover} prefer={c.preferCvCover} />
              </span>
            ))
          ) : (
            <span className="storyline-cover storyline-cover-blank">
              <Icon name="list" size={28} />
            </span>
          )}
        </span>
        <span className="storyline-card-body">
          <strong className="storyline-card-title">{list.name}</strong>
          <span className="storyline-card-progress">{listProgress(list)}</span>
          {total ? (
            <span className="storyline-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((list.owned / total) * 100)}%` }} />
            </span>
          ) : null}
          <span className="storyline-source">{list.source ? `Imported from ${list.source}` : 'Your list'}</span>
        </span>
      </a>
    </li>
  );
}

/** Name a new list. */
export function NewListDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <Modal open title="New reading list" onClose={onClose}>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onCreate(name.trim());
        }}
      >
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name it" aria-label="List name" autoFocus autoComplete="off" />
        <button type="submit" className="button button-primary" disabled={!name.trim()}>
          Make the list
        </button>
      </form>
    </Modal>
  );
}

/** Read a CBL file and make a list of it. */
export function useCblImport(): { pick: () => void; input: ReactNode } {
  const ref = useRef<HTMLInputElement>(null);
  const createList = useStore((s) => s.createList);
  const input = (
    <input
      ref={ref}
      type="file"
      accept=".cbl,.xml,application/xml,text/xml"
      hidden
      onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
          const list = parseCbl(await file.text());
          const id = createList(list.name, itemsFromCbl(list), file.name);
          const found = useStore.getState().library.listsById.get(id);
          toast(`Imported ${list.name}: ${found ? listProgress(found) : plural(list.books.length, 'issue')}`);
          navigate({ name: 'listDetail', id });
        } catch (err) {
          toast(err instanceof CblError ? err.message : 'That file couldn’t be read as a reading list.', 'error');
        }
      }}
    />
  );
  return { pick: () => ref.current?.click(), input };
}

export function ListsView() {
  const lists = useStore((s) => s.library.lists);
  const createList = useStore((s) => s.createList);
  const [naming, setNaming] = useState(false);
  const cbl = useCblImport();

  const actions = (
    <>
      <button type="button" className="button" onClick={() => setNaming(true)}>
        <Icon name="plus" size={18} />
        New list
      </button>
      <button type="button" className="button" onClick={cbl.pick}>
        <Icon name="upload" size={18} />
        Import CBL
      </button>
    </>
  );

  return (
    <div className="page">
      <PageHeader
        title={
          <>
            Reading lists {lists.length ? <span className="count-pill">{lists.length.toLocaleString()}</span> : null}
          </>
        }
      >
        {actions}
      </PageHeader>
      <ReadingOrderTabs current="lists" />
      {lists.length ? (
        <ul className="storyline-list">
          {lists.map((l) => (
            <ListCard key={l.id} list={l} />
          ))}
        </ul>
      ) : (
        <EmptyState title="No reading lists yet">
          <p>A reading list puts issues from any series in the order you want to read them, and shows the ones you don’t have.</p>
          <p>
            Import a community reading order as a CBL file (the format ComicRack, Kavita and Komga use), make your own and add issues from their ⋯ menus, or
            save a storyline as a list to change it freely.
          </p>
          <div className="button-row">{actions}</div>
        </EmptyState>
      )}
      {cbl.input}
      {naming ? (
        <NewListDialog
          onClose={() => setNaming(false)}
          onCreate={(name) => {
            const id = createList(name);
            setNaming(false);
            navigate({ name: 'listDetail', id });
          }}
        />
      ) : null}
    </div>
  );
}
