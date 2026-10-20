/** The reader's settings panel: fit, layout, direction, background. */
import { Icon } from '../../components/Icon';
import type { FitMode, LayoutMode, ReaderPrefs } from '../../store/store';
import { usePanelFocus } from './hooks';
import { useRef } from 'react';

export function ReaderSettings({
  prefs,
  rtl,
  onPrefs,
  onDirection,
  onClose,
}: {
  prefs: ReaderPrefs;
  rtl: boolean;
  onPrefs: (p: Partial<ReaderPrefs>) => void;
  onDirection: () => void;
  onClose: () => void;
}) {
  const layouts: Array<[LayoutMode | 'continuous', string]> = [
    ['auto', 'Auto'],
    ['single', 'One page'],
    ['double', 'Two pages'],
    ['continuous', 'Scroll'],
  ];
  const fits: Array<[FitMode, string]> = [
    ['page', 'Page'],
    ['width', 'Width'],
    ['height', 'Height'],
    ['original', 'Actual'],
  ];
  const activeLayout = prefs.continuous ? 'continuous' : prefs.layout;
  const ref = useRef<HTMLDivElement>(null);
  usePanelFocus(ref, '[role="radio"][aria-checked="true"]');
  return (
    <div ref={ref} className="reader-panel" role="dialog" aria-label="Reading options">
      <div className="reader-panel-head">
        <h2>Reading options</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close options">
          <Icon name="close" />
        </button>
      </div>
      <div className="reader-option">
        <span>Layout</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Layout">
          {layouts.map(([v, t]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={activeLayout === v}
              className={activeLayout === v ? 'is-on' : ''}
              onClick={() => onPrefs(v === 'continuous' ? { continuous: true } : { layout: v, continuous: false })}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="reader-option">
        <span>Fit</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Fit">
          {fits.map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={prefs.fit === v} className={prefs.fit === v ? 'is-on' : ''} disabled={prefs.continuous} onClick={() => onPrefs({ fit: v })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="reader-option">
        <span>Direction</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Reading direction">
          <button type="button" role="radio" aria-checked={!rtl} className={!rtl ? 'is-on' : ''} onClick={() => rtl && onDirection()}>
            Left to right
          </button>
          <button type="button" role="radio" aria-checked={rtl} className={rtl ? 'is-on' : ''} onClick={() => !rtl && onDirection()}>
            Right to left
          </button>
        </div>
      </div>
      <div className="reader-option">
        <span>Background</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Background">
          {(
            [
              ['ink', 'Black'],
              ['slate', 'Grey'],
              ['paper', 'White'],
            ] as const
          ).map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={prefs.background === v} className={prefs.background === v ? 'is-on' : ''} onClick={() => onPrefs({ background: v })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <p className="reader-keys">
        Press <kbd>?</kbd> for every key, or type a page number and press <kbd>Enter</kbd> to go to it.
      </p>
    </div>
  );
}
