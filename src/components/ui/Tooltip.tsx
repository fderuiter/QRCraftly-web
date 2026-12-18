import {
  cloneElement,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const VIEWPORT_PADDING = 8;

type TooltipSide = 'top' | 'bottom';

/** Properties a tooltip trigger must accept. */
interface TriggerProps {
  'aria-describedby'?: string;
  'aria-expanded'?: boolean | 'true' | 'false';
}

/** Properties for {@link Tooltip}. */
interface TooltipProps {
  /** Short text shown on hover and keyboard focus. */
  content: string;
  /** The control it describes: one focusable element (usually a `Button` or link). */
  children: ReactElement<TriggerProps>;
  /** Side of the trigger the bubble appears on (default `top`). */
  side?: TooltipSide;
  /** Closes and suppresses the tooltip while true. */
  disabled?: boolean;
}

interface TooltipPosition {
  left: number;
  top: number;
  side: TooltipSide;
  maxWidth: number;
}

/* Padding (not margin) bridges trigger and bubble, so the pointer can move onto the bubble. */
const SIDE_CLASSES = {
  top: 'pb-2',
  bottom: 'pt-2',
} as const;

/**
 * Whether an element shows keyboard focus (pointer clicks do not open the tooltip).
 * @param target - The focused element.
 * @returns True for keyboard focus, or when the browser cannot tell.
 */
function isKeyboardFocus(target: EventTarget): boolean {
  if (!(target instanceof Element)) return false;
  try {
    return target.matches(':focus-visible');
  } catch {
    return true;
  }
}

/**
 * Measures the visible viewport bounds without counting desktop vertical scrollbars.
 * @returns Viewport origin and dimensions in CSS pixels.
 */
function getViewportRect() {
  const docEl = document.documentElement;
  const clientWidth = docEl.clientWidth || window.innerWidth;
  const clientHeight = docEl.clientHeight || window.innerHeight;
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      left: vv.offsetLeft,
      top: vv.offsetTop,
      width: Math.min(clientWidth, vv.width),
      height: Math.min(clientHeight, vv.height),
    };
  }
  return {
    left: 0,
    top: 0,
    width: clientWidth,
    height: clientHeight,
  };
}

/**
 * Resolves the portal container for an open tooltip: the active modal presentation root when
 * inside a dialog (so ancestor `overflow-hidden` never clips and modal sibling `aria-hidden`
 * never hides the bubble), or `document.body` otherwise.
 * @param trigger - The trigger wrapper element.
 * @returns The DOM container to portal into, or null during SSR.
 */
function getPortalTarget(trigger: HTMLElement | null): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const dialog = trigger?.closest('[role="dialog"]');
  const modalPresentation = dialog?.closest('[role="presentation"]');
  if (modalPresentation instanceof HTMLElement) return modalPresentation;
  if (dialog instanceof HTMLElement) return dialog;
  return document.body;
}

/**
 * Checks whether a pointer target is inside a given container element.
 * @param target - The related event target.
 * @param container - The container element to check against.
 * @returns True when target is contained within container.
 */
function isInsideElement(target: EventTarget | null, container: HTMLElement | null): boolean {
  return target instanceof Node && container !== null && container.contains(target);
}

/**
 * Computes viewport-clamped fixed coordinates and resolved side for a tooltip bubble.
 * @param triggerRect - Trigger bounding box.
 * @param bubbleRect - Tooltip outer wrapper bounding box (including hover-bridge padding).
 * @param preferredSide - Caller-requested placement side.
 * @returns Clamped fixed coordinates, resolved side, and maximum bubble width.
 */
function computeTooltipPosition(
  triggerRect: DOMRect,
  bubbleRect: DOMRect,
  preferredSide: TooltipSide
): TooltipPosition {
  const viewport = getViewportRect();
  const maxWidth = Math.max(0, viewport.width - VIEWPORT_PADDING * 2);
  const bubbleWidth = Math.min(bubbleRect.width, maxWidth);
  const bubbleHeight = bubbleRect.height;

  const spaceAbove = triggerRect.top - viewport.top - VIEWPORT_PADDING;
  const spaceBelow = viewport.top + viewport.height - triggerRect.bottom - VIEWPORT_PADDING;

  let resolvedSide: TooltipSide = preferredSide;
  if (preferredSide === 'top' && bubbleHeight > spaceAbove && spaceBelow > spaceAbove) {
    resolvedSide = 'bottom';
  } else if (preferredSide === 'bottom' && bubbleHeight > spaceBelow && spaceAbove > spaceBelow) {
    resolvedSide = 'top';
  }

  const minLeft = viewport.left + VIEWPORT_PADDING;
  const maxLeft = Math.max(minLeft, viewport.left + viewport.width - VIEWPORT_PADDING - bubbleWidth);
  const idealLeft = triggerRect.left + triggerRect.width / 2 - bubbleWidth / 2;
  const left = Math.min(Math.max(idealLeft, minLeft), maxLeft);

  const rawTop = resolvedSide === 'top' ? triggerRect.top - bubbleHeight : triggerRect.bottom;
  const minTop = viewport.top + VIEWPORT_PADDING;
  const maxTop = Math.max(minTop, viewport.top + viewport.height - VIEWPORT_PADDING - bubbleHeight);
  const top = Math.min(Math.max(rawTop, minTop), maxTop);

  return { left, top, side: resolvedSide, maxWidth };
}

/**
 * Text bubble for a control, shown while the pointer hovers it or it has keyboard focus,
 * and dismissed with Escape (WCAG 1.4.13: hoverable, persistent and dismissible). While shown,
 * the text is linked to the trigger with `aria-describedby`; the trigger still needs its own
 * accessible name (`aria-label` on icon-only buttons). Use it instead of the native `title` attribute, which keyboard and
 * touch users never see.
 * @param props - Tooltip properties.
 * @returns The trigger wrapped with its tooltip.
 */
export function Tooltip({ content, children, side = 'top', disabled = false }: TooltipProps) {
  const id = `tooltip-${useId()}`;
  const triggerRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  const triggerExpanded =
    children.props['aria-expanded'] === true || children.props['aria-expanded'] === 'true';
  const suppressed = disabled || triggerExpanded;
  const [prevSuppressed, setPrevSuppressed] = useState(suppressed);
  if (suppressed !== prevSuppressed) {
    setPrevSuppressed(suppressed);
    if (suppressed) setOpen(false);
  }
  const isOpen = open && !suppressed;

  const show = () => {
    if (suppressed) return;
    setPortalTarget(getPortalTarget(triggerRef.current));
    setOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey, { capture: true });
    return () => document.removeEventListener('keydown', onKey, { capture: true });
  }, [isOpen]);

  useIsomorphicLayoutEffect(() => {
    if (!isOpen) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      const triggerEl = triggerRef.current;
      const bubbleEl = bubbleRef.current;
      if (!triggerEl || !bubbleEl) return;

      const next = computeTooltipPosition(
        triggerEl.getBoundingClientRect(),
        bubbleEl.getBoundingClientRect(),
        side
      );
      setPosition((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.side === next.side &&
        prev.maxWidth === next.maxWidth
          ? prev
          : next
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, { capture: true, passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updatePosition);
    vv?.addEventListener('scroll', updatePosition);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, { capture: true });
      vv?.removeEventListener('resize', updatePosition);
      vv?.removeEventListener('scroll', updatePosition);
    };
  }, [isOpen, side, content, portalTarget]);

  const handleTriggerPointerLeave = (event: PointerEvent<HTMLSpanElement>) => {
    if (isInsideElement(event.relatedTarget, bubbleRef.current)) return;
    setOpen(false);
  };

  const handleBubblePointerLeave = (event: PointerEvent<HTMLSpanElement>) => {
    if (isInsideElement(event.relatedTarget, triggerRef.current)) return;
    setOpen(false);
  };

  // The bubble exists only while shown, so it adds nothing to the server-rendered page.
  const describedBy = [children.props['aria-describedby'], isOpen ? id : undefined].filter(Boolean).join(' ') || undefined;
  const activeSide = position?.side ?? side;

  return (
    <span
      ref={triggerRef}
      className="relative inline-flex shrink-0"
      onPointerEnter={show}
      onPointerLeave={handleTriggerPointerLeave}
      onFocus={(event) => {
        if (isKeyboardFocus(event.target)) show();
      }}
      onBlur={() => setOpen(false)}
    >
      {cloneElement(children, { 'aria-describedby': describedBy })}
      {isOpen &&
        portalTarget &&
        createPortal(
          <span
            ref={bubbleRef}
            id={id}
            role="tooltip"
            className={`fixed z-50 max-w-[calc(100vw-1rem)] ${SIDE_CLASSES[activeSide]}`}
            style={{
              left: position ? `${position.left}px` : '0px',
              top: position ? `${position.top}px` : '0px',
              maxWidth: position ? `${position.maxWidth}px` : undefined,
              visibility: position ? 'visible' : 'hidden',
            }}
            onPointerEnter={show}
            onPointerLeave={handleBubblePointerLeave}
          >
            <span className="block rounded-md bg-fg px-2 py-1 text-xs font-medium wrap-break-word text-surface shadow-overlay motion-safe:animate-rise-in">
              {content}
            </span>
          </span>,
          portalTarget
        )}
    </span>
  );
}
