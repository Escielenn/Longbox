/**
 * Put issues on a reading list: one issue from its menu, or a whole series
 * from the series menu. Pick a list, or name a new one.
 */
import { useState } from 'react';
import { plural } from '../lib/format';
import type { NewListItem } from '../lib/lists';
import { navigate } from '../router';
import { useStore } from '../store/store';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { toast } from './Toast';

export function AddToListDialog({ items, what, onClose }: { items: NewListItem[]; what: string; onClose: () => void }) {
  const lists = useStore((s) => s.library.lists);
  const addToList = useStore((s) => s.addToList);
  const createList = useStore((s) => s.createList);
  const [name, setName] = useState('');

  const added = (listId: string, listName: string, count: number) => {
    onClose();
    toast(
      count ? `Added ${count === 1 ? what : plural(count, 'issue')} to ${listName}` : `${listName} has ${items.length === 1 ? 'it' : 'them'} already`,
      'info',
      { label: 'Open the list', run: () => navigate({ name: 'listDetail', id: listId }) },
    );
  };

  return (
    <Modal open title={`Add ${what} to a reading list`} onClose={onClose} className="move-dialog">
      {lists.length ? (
        <ul className="move-options">
          {lists.map((l, i) => (
            <li key={l.id}>
              <button
                type="button"
                className="move-option list-option"
                // With lists to pick from, the first one has focus (no keyboard popping up on a phone).
                data-autofocus={i === 0 ? '' : undefined}
                onClick={() => added(l.id, l.name, addToList(l.id, items))}
              >
                <Icon name="list" size={20} />
                <span className="move-option-text">
                  <strong>{l.name}</strong>
                  <span className="muted">{plural(l.entries.length, 'issue')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const id = createList(name.trim(), items);
          added(id, name.trim(), items.length);
        }}
      >
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Or name a new list"
          aria-label="New list name"
          autoComplete="off"
        />
        <button type="submit" className="button" disabled={!name.trim()}>
          <Icon name="plus" size={18} />
          New list
        </button>
      </form>
    </Modal>
  );
}
