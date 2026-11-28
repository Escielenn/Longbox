/** Every keyboard shortcut, in Longbox and in the reader (? opens it). */
import { GO_TO_PAGE, LIBRARY_KEYS, readerKeys } from '../reader/keys';
import { KeyList } from './KeyList';
import { useNotesEnabled } from './Annotations';
import { Modal } from './Modal';

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const notesOn = useNotesEnabled();
  return (
    <Modal open title="Keyboard shortcuts" onClose={onClose} className="shortcuts" scrollable>
      <h3>Anywhere</h3>
      <KeyList keys={LIBRARY_KEYS} />
      <h3>In the reader</h3>
      <KeyList keys={[...readerKeys(notesOn), GO_TO_PAGE]} />
    </Modal>
  );
}
