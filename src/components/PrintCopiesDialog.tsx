import { useMemo, useState } from 'react';
import { formatRanges, parseRanges } from '../lib/gaps';
import { plural } from '../lib/format';
import { noteTargets, type Series } from '../lib/library';
import { useStore } from '../store/store';
import { Modal } from './Modal';
import { toast } from './Toast';

const LIMIT = 2000;

/** Note a stack of print copies at once: "I own 1 to 50 in print, and I've read them". */
export function PrintCopiesDialog({ series, preset, onClose }: { series: Series; preset?: string; onClose: () => void }) {
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  const [text, setText] = useState(preset ?? '');
  const [own, setOwn] = useState(true);
  const [read, setRead] = useState(false);

  const values = useMemo(() => {
    const ranges = parseRanges(text);
    if (!ranges) return null;
    const out: number[] = [];
    for (const [a, b] of ranges) for (let v = a; v <= b && out.length <= LIMIT; v++) out.push(v);
    return out;
  }, [text]);
  const tooMany = !!values && values.length > LIMIT;
  const valid = !!values && values.length > 0 && !tooMany;

  const save = () => {
    if (!valid) return;
    setIssueNotes(noteTargets(series, values!.map(String)), own ? (read ? { print: true, read: true } : { print: true }) : { print: false });
    toast(own ? `Noted ${plural(values!.length, 'print copy', 'print copies')}` : `Cleared ${plural(values!.length, 'print copy', 'print copies')}`);
    onClose();
  };

  return (
    <Modal
      open
      title="Print copies"
      onClose={onClose}
      footer={
        <div className="button-row">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="button button-primary" disabled={!valid} onClick={save}>
            Save
          </button>
        </div>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p className="muted">Tick off the printed issues of {series.name} you own, so they stop showing as wanted. They still count as gaps in your digital run.</p>
        <label className="field">
          <span>Issue numbers</span>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="1-12, 15, 20-24" autoFocus inputMode="text" spellCheck={false} />
        </label>
        <p className={`hint${text && !valid ? ' is-error' : ''}`} aria-live="polite">
          {!text
            ? 'Numbers and ranges, separated by commas.'
            : tooMany
              ? `That’s more than ${LIMIT.toLocaleString()} issues. Try a smaller range.`
              : valid
                ? `${plural(values!.length, 'issue')}: ${formatRanges(values!)}`
                : 'Use numbers and ranges, like 1-12, 15.'}
        </p>
        <div className="segmented" role="radiogroup" aria-label="Print copies">
          <button type="button" role="radio" aria-checked={own} className={own ? 'is-on' : ''} onClick={() => setOwn(true)}>
            I own these
          </button>
          <button type="button" role="radio" aria-checked={!own} className={!own ? 'is-on' : ''} onClick={() => setOwn(false)}>
            I don’t own these
          </button>
        </div>
        {own ? (
          <label className="check">
            <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
            <span>I’ve read them too</span>
          </label>
        ) : null}
      </form>
    </Modal>
  );
}
