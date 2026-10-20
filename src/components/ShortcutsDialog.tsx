/** Every keyboard shortcut, in Longbox and in the reader (? opens it). */
import { GO_TO_PAGE, LIBRARY_KEYS, READER_KEYS } from '../reader/keys';
import { KeyList } from './KeyList';
import { Modal } from './Modal';

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal open title="Keyboard shortcuts" onClose={onClose} className="shortcuts" scrollable>
      <h3>Anywhere</h3>
      <KeyList keys={LIBRARY_KEYS} />
      <h3>In the reader</h3>
      <KeyList keys={[...READER_KEYS, GO_TO_PAGE]} />
    </Modal>
  );
}
