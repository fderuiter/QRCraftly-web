import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button } from './Button';
import { useScrollLock } from '../../hooks/useScrollLock';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { FocusTarget } from '../../hooks/useRestoreFocus';
import { usePresence } from '../../hooks/usePresence';

interface ModalProps {
  /**
   * Whether the modal is open.
   */
  isOpen: boolean;
  /**
   * Callback function to close the modal.
   */
  onClose: () => void;
  /**
   * The title of the modal.
   */
  title: string;
  /**
   * The content of the modal.
   */
  children: React.ReactNode;
  /**
   * Whether clicking on the backdrop should close the modal.
   */
  dismissOnBackdropClick?: boolean;
  /**
   * `md` (default) is a compact dialog. `lg` fills the screen on phones and is a large dialog
   * on wider screens, for content such as a camera viewfinder. `sheet` is a bottom-aligned
   * sheet modal with a `max-h-[85dvh]` scrollable container.
   */
  size?: 'md' | 'lg' | 'sheet';
  /**
   * Accessible name of the close button.
   */
  closeLabel?: string;
  /**
   * Optional fallback element ref or resolver to focus when closing if the
   * element that opened the modal is no longer connected or focusable.
   */
  fallbackFocusTarget?: FocusTarget;
}

const SIZE_CLASSES = {
  md: {
    backdrop: 'items-center justify-center p-4',
    panel: 'max-h-[90vh] max-w-md rounded-xl motion-safe:animate-pop-in motion-safe:in-data-closed:animate-pop-out',
    header: 'px-6 py-4',
    body: 'p-6',
  },
  lg: {
    backdrop: 'items-center justify-center p-0 sm:p-4',
    panel:
      'h-full max-h-none max-w-3xl sm:h-auto sm:max-h-[95vh] sm:rounded-xl motion-safe:animate-pop-in motion-safe:in-data-closed:animate-pop-out',
    header: 'px-6 py-4',
    body: 'p-0 sm:p-4',
  },
  sheet: {
    backdrop: 'items-end justify-center p-0',
    panel:
      'max-h-[85dvh] rounded-t-2xl motion-safe:animate-slide-in motion-safe:in-data-closed:animate-slide-out',
    header: 'px-4 py-3',
    body: 'overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]',
  },
} as const;

/**
 * Modal component that renders a modal dialog with an optional backdrop dismissal.
 * @param root0 The props for the modal component.
 * @param root0.isOpen Whether the modal is open.
 * @param root0.onClose Callback function to close the modal.
 * @param root0.title The title of the modal.
 * @param root0.children The content of the modal.
 * @param root0.dismissOnBackdropClick Whether clicking on the backdrop should close the modal.
 * @param root0.size Compact (`md`) or large (`lg`, full screen on phones).
 * @param root0.closeLabel Accessible name of the close button.
 * @param root0.fallbackFocusTarget Optional fallback element ref or resolver to focus when closing if the trigger is detached.
 * @returns The rendered modal element or null.
 */
export const Modal: React.FC<ModalProps> = ({ 
  isOpen, 
  onClose, 
  title, 
  children,
  dismissOnBackdropClick = false,
  size = 'md',
  closeLabel = 'Close modal',
  fallbackFocusTarget,
}) => {
  const sizeClasses = SIZE_CLASSES[size];
  const containerRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  // Unique per instance so two dialogs never share a labelling id.
  const titleId = `modal-title-${useId()}`;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Stays mounted briefly after closing so the exit animation can play (instant under reduced motion).
  const { mounted: present, closing } = usePresence(isOpen);

  useScrollLock(isOpen);
  useFocusTrap(containerRef, isOpen && mounted, fallbackFocusTarget);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isOpen, onClose]);

  // Sibling elements of the active modal must dynamically receive aria-hidden="true" when open
  useEffect(() => {
    if (!isOpen || !mounted) return;

    const modalElement = containerRef.current;
    if (!modalElement) return;

    const originalStates = new Map<Element, string | null>();
    const siblings = Array.from(document.body.children).filter(
      (child) => child !== modalElement && !['SCRIPT', 'STYLE', 'LINK'].includes(child.tagName)
    );

    siblings.forEach((sibling) => {
      originalStates.set(sibling, sibling.getAttribute('aria-hidden'));
      sibling.setAttribute('aria-hidden', 'true');
    });

    return () => {
      siblings.forEach((sibling) => {
        const originalVal = originalStates.get(sibling);
        if (originalVal === null || originalVal === undefined) {
          sibling.removeAttribute('aria-hidden');
        } else {
          sibling.setAttribute('aria-hidden', originalVal);
        }
      });
    };
  }, [isOpen, mounted]);

  if (!present) return null;
  if (!mounted) return null;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dismissOnBackdropClick && e.target === e.currentTarget) {
      onClose();
    }
  };

  return createPortal(
    <div 
      ref={containerRef}
      className={`fixed inset-0 z-50 flex bg-scrim ${sizeClasses.backdrop} data-closed:pointer-events-none motion-safe:animate-fade-in motion-safe:data-closed:animate-fade-out`}
      role="presentation"
      data-closed={closing || undefined}
      inert={closing || undefined}
      onClick={handleBackdropClick}
    >
      <div 
        role="dialog" 
        aria-modal="true" 
        aria-labelledby={titleId}
        className={`flex w-full flex-col overflow-hidden bg-surface shadow-modal ${sizeClasses.panel}`}
      >
        <div className={`flex items-center justify-between border-b border-line-subtle ${sizeClasses.header}`}>
          <h2 id={titleId} className="text-lg font-semibold text-fg">{title}</h2>
          <Button variant="ghost" iconOnly size="sm" onClick={onClose} aria-label={closeLabel} className="shrink-0">
            <X className="size-5" />
          </Button>
        </div>
        <div className={`overflow-y-auto ${sizeClasses.body}`}>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};
