import React, { createContext, useContext, useState, useCallback, type ReactNode, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';
import { getNotificationColors, getNotificationIcon } from '../../utils/notificationStyles';
import { mergeClasses } from './styles';
import { EXIT_DURATION_MS, motionAllowed } from '../../hooks/usePresence';

/**
 * Type of the toast notification message.
 */
type ToastType = 'success' | 'error' | 'info' | 'warning';

/**
 * A message structure inside the toast state.
 */
interface ToastMessage {
  /**
   * Unique message identifier.
   */
  id: string;
  /**
   * Style and icon state variant.
   */
  type: ToastType;
  /**
   * The text message to display.
   */
  message: string;
  /**
   * Time in ms before automatically closing.
   */
  duration?: number;
  /**
   * Keeps the toast open until the user dismisses it or runs its action.
   */
  persistent?: boolean;
  /**
   * Optional action button shown next to the message.
   */
  /**
   * Set while the toast plays its exit animation (it is inert and about to be removed).
   */
  closing?: boolean;
  action?: {
    /**
     * Visible button label.
     */
    label: string;
    /**
     * Runs when the button is pressed; the toast closes afterwards.
     */
    onClick: () => void;
  };
}

/**
 * Properties offered by the Toast context.
 */
interface ToastContextType {
  /**
   * Adds a new toast message.
   */
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  /**
   * Removes an existing toast message.
   */
  removeToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

/**
 * Context hook for components to trigger toast alerts.
 * @returns Toast context interface.
 */
export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    // Return safe fallback for unit tests running outside ToastProvider
    return {
      addToast: () => {},
      removeToast: () => {},
    };
  }
  return context;
};

/**
 * Context Provider wrapping the app to offer accessible status toasts.
 * @param root0 The provider properties.
 * @param root0.children Child elements.
 * @returns React Context Provider element.
 */
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const regionRef = useRef<HTMLElement>(null);
  const regionReturnFocusRef = useRef<Element | null>(null);

  const captureOutsideFocus = useCallback((candidate: Element | null) => {
    if (
      candidate instanceof HTMLElement &&
      candidate !== document.body &&
      !regionRef.current?.contains(candidate)
    ) {
      regionReturnFocusRef.current = candidate;
    }
  }, []);

  const addToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      if (typeof document !== 'undefined') {
        captureOutsideFocus(document.activeElement);
      }
      const id = Math.random().toString(36).substring(2, 9);
      const isAlert = toast.type === 'error' || toast.type === 'warning';
      const persistent = toast.persistent ?? (isAlert || Boolean(toast.action));
      setToasts((prev) => {
        if (
          isAlert &&
          prev.some(
            (existing) =>
              !existing.closing && existing.type === toast.type && existing.message === toast.message
          )
        ) {
          return prev;
        }
        return [...prev, { ...toast, persistent, id }];
      });
    },
    [captureOutsideFocus]
  );

  const removeToast = useCallback((id: string) => {
    const drop = () => setToasts((prev) => prev.filter((t) => t.id !== id));
    if (!motionAllowed()) {
      drop();
      return;
    }
    // Slide and fade out first; under reduced motion (above) it goes at once.
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    setTimeout(drop, EXIT_DURATION_MS);
  }, []);

  const dismissAllPersistent = useCallback(() => {
    const target = regionReturnFocusRef.current;
    if (
      regionRef.current?.contains(document.activeElement) &&
      target instanceof HTMLElement &&
      target.isConnected
    ) {
      target.focus();
    }
    if (!motionAllowed()) {
      setToasts((prev) => prev.filter((t) => !t.persistent));
      return;
    }
    setToasts((prev) => prev.map((t) => (t.persistent ? { ...t, closing: true } : t)));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => !(t.persistent && t.closing)));
    }, EXIT_DURATION_MS);
  }, []);

  const politeToasts = toasts.filter((toast) => toast.type === 'info' || toast.type === 'success');
  const assertiveToasts = toasts.filter((toast) => toast.type === 'warning' || toast.type === 'error');
  const activePersistentToasts = toasts.filter((toast) => Boolean(toast.persistent) && !toast.closing);

  return (
    <ToastContext.Provider value={{ addToast, removeToast }}>
      {children}
      <section
        aria-label="Notifications"
        ref={regionRef}
        onFocusCapture={(event) => {
          if (event.relatedTarget instanceof Element) {
            captureOutsideFocus(event.relatedTarget);
          }
        }}
        className="pointer-events-none fixed right-28 bottom-24 left-4 z-50 flex flex-col items-center gap-2 md:right-4 md:bottom-4 md:left-auto md:items-end"
      >
        <div
          aria-live="polite"
          className="flex w-full flex-col items-center gap-2 md:items-end"
        >
          {politeToasts.map((toast) => (
            <ToastItem
              key={toast.id}
              toast={toast}
              onRemove={removeToast}
              regionRef={regionRef}
              regionReturnFocusRef={regionReturnFocusRef}
            />
          ))}
        </div>
        {activePersistentToasts.length >= 2 && (
          <Button
            variant="outline"
            size="sm"
            shape="round"
            onClick={dismissAllPersistent}
            className="pointer-events-auto shadow-raised"
          >
            Dismiss all ({activePersistentToasts.length})
          </Button>
        )}
        <div
          aria-live="assertive"
          className="flex w-full flex-col items-center gap-2 md:items-end"
        >
          {assertiveToasts.map((toast) => (
            <ToastItem
              key={toast.id}
              toast={toast}
              onRemove={removeToast}
              regionRef={regionRef}
              regionReturnFocusRef={regionReturnFocusRef}
            />
          ))}
        </div>
      </section>
    </ToastContext.Provider>
  );
};

/**
 * Single accessible notification banner.
 * @param props Component properties.
 * @param props.toast The toast message object to render.
 * @param props.onRemove Callback to dismiss the toast.
 * @param props.regionRef Reference to the enclosing notifications landmark.
 * @param props.regionReturnFocusRef Shared ref to the last focused element outside the notifications landmark.
 * @returns React functional component rendering a single toast.
 */
const ToastItem = (props: {
  toast: ToastMessage;
  onRemove: (id: string) => void;
  regionRef: React.RefObject<HTMLElement | null>;
  regionReturnFocusRef: React.RefObject<Element | null>;
}) => {
  const { toast, onRemove, regionRef, regionReturnFocusRef } = props;
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  // Toasts never take focus, so whatever had it when this one appeared is where a keyboard user was.
  const returnFocusRef = useRef<Element | null>(
    typeof document === 'undefined' ? null : document.activeElement
  );

  const itemRef = useRef<HTMLDivElement>(null);
  /** Closes the toast; if focus was inside it, hands focus back instead of dropping it on the page. */
  const dismiss = () => {
    const initial = returnFocusRef.current;
    const candidate =
      initial instanceof HTMLElement &&
      initial.isConnected &&
      !regionRef.current?.contains(initial)
        ? initial
        : regionReturnFocusRef.current;
    if (
      itemRef.current?.contains(document.activeElement) &&
      candidate instanceof HTMLElement &&
      candidate.isConnected
    ) {
      candidate.focus();
    }
    onRemove(toast.id);
  };

  useEffect(() => {
    if (toast.persistent || Boolean(toast.action) || toast.closing || isHovered || isFocused) {
      return;
    }

    const timer = setTimeout(() => {
      onRemove(toast.id);
    }, toast.duration || 5000);

    return () => clearTimeout(timer);
  }, [toast, onRemove, isHovered, isFocused]);

  const colors = getNotificationColors(toast.type);
  const isAlert = toast.type === 'error' || toast.type === 'warning';
  const isPersistentAlert = Boolean(toast.persistent) && isAlert;

  return (
    <div
      role={isAlert ? 'alert' : 'status'}
      ref={itemRef}
      tabIndex={0}
      data-closed={toast.closing || undefined}
      inert={toast.closing || undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) {
          setIsFocused(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          dismiss();
          event.stopPropagation();
        }
      }}
      className={mergeClasses(
        'pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border p-4 shadow-overlay data-closed:pointer-events-none motion-safe:animate-slide-in motion-safe:data-closed:animate-slide-out',
        colors
      )}
    >
      {React.createElement(getNotificationIcon(toast.type), {
        className: 'size-5 shrink-0',
        'aria-hidden': true,
      })}
      <p className="flex-1 text-sm font-medium">{toast.message}</p>
      {toast.action && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            toast.action?.onClick();
            dismiss();
          }}
        >
          {toast.action.label}
        </Button>
      )}
      {isPersistentAlert ? (
        <Button variant="outline" size="sm" onClick={dismiss} className="shrink-0">
          Dismiss
        </Button>
      ) : (
        <Button
          variant="ghost"
          iconOnly
          size="sm"
          onClick={dismiss}
          aria-label="Close notification"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
};
