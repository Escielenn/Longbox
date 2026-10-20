/** The reader's keys, in a panel of its own (? opens it). */
import { useRef } from 'react';
import { Icon } from '../../components/Icon';
import { KeyList } from '../../components/KeyList';
import { GO_TO_PAGE, READER_KEYS } from '../keys';
import { usePanelFocus } from './hooks';

export function ReaderKeys({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePanelFocus(ref, 'button');
  return (
    <div ref={ref} className="reader-panel reader-shortcuts" role="dialog" aria-label="Reader keys">
      <div className="reader-panel-head">
        <h2>Reader keys</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close the keys">
          <Icon name="close" />
        </button>
      </div>
      <KeyList keys={[...READER_KEYS, GO_TO_PAGE]} />
    </div>
  );
}
