import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  // tabindex="-1" takes anything out of the Tab order, inputs included
  // (e.g. the camera's hidden phone-camera input).
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getAttribute('tabindex') !== '-1',
  );
}

interface Scope {
  root: HTMLElement;
  onEscape: RefObject<(() => void) | null>;
}

/** Open scopes, innermost last. Only the innermost traps Tab; Escape goes
 *  to the innermost scope that handles it. */
const scopes: Scope[] = [];

interface Options {
  /** Lock page scroll while mounted. Off for a prompt inside a dialog. */
  lockScroll?: boolean;
  /** Element to focus first; defaults to the first focusable inside. */
  initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * Modal focus handling for a dialog: moves focus in on mount, keeps Tab
 * inside, sends Escape to `onEscape`, locks page scroll, and puts focus and
 * scroll back on unmount.
 *
 * The effect runs once per mount; `onEscape` is read through a ref so a
 * re-render with a new callback never re-focuses or forgets the opener.
 * Keys are heard on `document`, so they still work when focus has fallen
 * to the page (for example after the focused thumbnail was removed).
 * Focusable elements are looked up at keypress time, because controls
 * enable and disappear while the dialog is open.
 *
 * Pass `onEscape: null` for a nested scope that only traps focus and lets
 * an outer scope handle Escape.
 */
export function useDialogFocus(
  ref: RefObject<HTMLElement | null>,
  onEscape: (() => void) | null,
  { lockScroll = true, initialFocus }: Options = {},
): void {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = 'hidden';

    (initialFocus?.current ?? focusables(root)[0] ?? root).focus();

    const scope: Scope = { root, onEscape: onEscapeRef };
    scopes.push(scope);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const owner = [...scopes].reverse().find((s) => s.onEscape.current);
        if (owner === scope) {
          event.preventDefault();
          scope.onEscape.current?.();
        }
        return;
      }
      if (event.key !== 'Tab' || scopes[scopes.length - 1] !== scope) return;
      const items = focusables(root);
      if (items.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active !== null && root.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      scopes.splice(scopes.indexOf(scope), 1);
      if (lockScroll) document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
    // Mount-only by design: see the doc comment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
