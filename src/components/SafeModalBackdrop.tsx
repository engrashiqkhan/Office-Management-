import React from 'react';
import { useSafeModal } from '../lib/modalBehavior';

interface SafeModalBackdropProps {
  open?: boolean;
  onClose: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Drop-in backdrop overlay for modals/drawers that:
 * 1. NEVER closes when the user drags to highlight/mark text and releases outside the dialog.
 * 2. Registers an Escape-key handler on the topmost active modal stack.
 */
export const SafeModalBackdrop: React.FC<SafeModalBackdropProps> = ({
  open = true,
  onClose,
  disabled = false,
  className = 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs',
  children,
}) => {
  const { onBackdropMouseDown, onBackdropClick } = useSafeModal(open, onClose, disabled);
  if (!open) return null;

  return (
    <div
      className={className}
      role="dialog"
      aria-modal="true"
      onMouseDown={onBackdropMouseDown}
      onClick={onBackdropClick}
    >
      {children}
    </div>
  );
};
