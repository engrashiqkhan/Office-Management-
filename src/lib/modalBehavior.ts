import { useEffect, useRef, type MouseEvent } from 'react';

/**
 * Global LIFO stack of active modal Escape handlers so pressing Esc
 * closes ONLY the topmost open modal/drawer without affecting underlying ones.
 */
const escapeStack: Array<{ id: symbol; handler: () => void }> = [];
let keyListenerAttached = false;

function ensureGlobalKeyListener() {
  if (keyListenerAttached || typeof window === 'undefined') return;
  keyListenerAttached = true;
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (escapeStack.length === 0) return;
    const top = escapeStack[escapeStack.length - 1];
    if (top) {
      e.stopPropagation();
      top.handler();
    }
  });
}

/**
 * Registers an Escape-key handler while `open` is true and returns safe
 * backdrop mouse handlers that NEVER dismiss the modal when the user drags
 * to highlight/mark text and releases outside the modal box.
 */
export function useSafeModal(
  open: boolean,
  onClose: () => void,
  disabled = false
): {
  onBackdropMouseDown: (e: MouseEvent<HTMLElement>) => void;
  onBackdropClick: (e: MouseEvent<HTMLElement>) => void;
} {
  const backdropMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);

  onCloseRef.current = onClose;
  disabledRef.current = disabled;

  useEffect(() => {
    if (!open) {
      backdropMouseDownRef.current = false;
      return;
    }
    ensureGlobalKeyListener();
    const id = Symbol('modal');
    const entry = {
      id,
      handler: () => {
        if (!disabledRef.current) {
          onCloseRef.current();
        }
      },
    };
    escapeStack.push(entry);
    return () => {
      const idx = escapeStack.findIndex((item) => item.id === id);
      if (idx !== -1) escapeStack.splice(idx, 1);
    };
  }, [open]);

  return {
    onBackdropMouseDown: (e: MouseEvent<HTMLElement>) => {
      // Only record true if pointer press began directly on the dim backdrop itself.
      backdropMouseDownRef.current = e.target === e.currentTarget;
    },
    onBackdropClick: (e: MouseEvent<HTMLElement>) => {
      const startedOnBackdrop = backdropMouseDownRef.current;
      backdropMouseDownRef.current = false;
      if (disabledRef.current) return;
      if (!startedOnBackdrop || e.target !== e.currentTarget) return;
      // Extra safeguard: if any text is currently highlighted/selected, never close on backdrop click.
      const sel = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
      if (sel && sel.trim().length > 0) return;
      onCloseRef.current();
    },
  };
}
