/**
 * Keyboard focus: where it goes when something opens or closes, and which
 * key presses belong to the control that has it.
 */

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** Elements a Tab press can reach inside `root`, in order. */
export function focusables(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert]') && el.getClientRects().length > 0);
}

/**
 * Note what has focus now, to go back to later (when a dialog or the reader
 * closes). Back at the page's content when that element has gone.
 */
export function rememberFocus(): () => void {
  const el = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  return () => {
    if (el && el.isConnected && !el.closest('[inert]')) el.focus({ preventScroll: true });
    // Gone: back to the page's content, unless something else has already taken focus.
    else if (!document.activeElement || document.activeElement === document.body) document.getElementById('main')?.focus({ preventScroll: true });
  };
}

/**
 * What a dialog should focus first: an element marked to, then the first field
 * to type in. Null when there's neither: the browser's choice (the first
 * button, usually Close) is the safe one, never a destructive action.
 */
export function initialFocus(root: HTMLElement, content: HTMLElement | null): HTMLElement | null {
  const marked = root.querySelector<HTMLElement>('[data-autofocus], [autofocus]');
  if (marked && marked.getClientRects().length) return marked;
  const scope = content ?? root;
  const field = scope.querySelector<HTMLElement>(
    'input:not([type="hidden"]):not([disabled]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]), textarea:not([disabled])',
  );
  if (field && field.getClientRects().length) return field;
  return null;
}

/** Whether keys typed here go into a field: a text box, a text area, a list to pick from, editable text. */
export function isTextEntry(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return type !== 'checkbox' && type !== 'radio' && type !== 'range';
}

const PRESSABLE_ROLES = new Set(['button', 'radio', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'checkbox', 'switch', 'tab', 'option', 'link']);
const ARROW_ROLES = new Set(['radio', 'slider', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'tab', 'option', 'spinbutton']);

/**
 * Whether a key press is for the focused control rather than the page around
 * it: Space or Enter on a button, arrows in a radio group or on a slider, any
 * key in a text field. The reader uses this so its page-turning keys don't
 * steal a button's Space.
 */
export function keyBelongsToControl(e: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  const el = e.target instanceof HTMLElement ? e.target : null;
  if (!el || el === document.body) return false;
  const tag = el.tagName;
  const role = el.getAttribute('role') ?? '';
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    // A checkbox or radio only wants Space (and arrows, for radios); a range wants arrows too.
    if (type === 'checkbox') return e.key === ' ';
    if (type === 'radio' || type === 'range') return e.key === ' ' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown';
    return e.key !== 'Escape';
  }
  if (e.key === ' ' || e.key === 'Enter') return tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || PRESSABLE_ROLES.has(role);
  if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
    return ARROW_ROLES.has(role) || !!el.closest('[role="radiogroup"], [role="menu"], [role="listbox"], [role="tablist"]');
  }
  return false;
}

/**
 * Arrow keys (and Home, End) move between the options of every radio group in
 * the app, choosing as they go, the way radio buttons work everywhere else.
 * One listener for all of them, installed once at startup.
 */
export function installRadioGroupKeys(doc: Document = document): void {
  doc.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (!el || el.getAttribute('role') !== 'radio') return;
    const group = el.closest('[role="radiogroup"]');
    if (!group) return;
    const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter(
      (r) => !(r as HTMLButtonElement).disabled && r.getAttribute('aria-disabled') !== 'true' && r.getClientRects().length > 0,
    );
    const i = radios.indexOf(el);
    if (i < 0 || radios.length < 2) return;
    let n: number;
    if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = radios.length - 1;
    else {
      const rtl = getComputedStyle(group).direction === 'rtl';
      const forward = e.key === 'ArrowDown' || (e.key === 'ArrowRight') !== rtl;
      n = (i + (forward ? 1 : -1) + radios.length) % radios.length;
    }
    e.preventDefault();
    radios[n].focus();
    if (radios[n].getAttribute('aria-checked') !== 'true') radios[n].click();
  });
}
