import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { Tooltip } from './Tooltip';
import { Button } from './Button';

function renderTooltip(
  content = 'Copy image',
  side?: 'top' | 'bottom'
) {
  return render(
    <Tooltip content={content} side={side}>
      <Button iconOnly aria-label="Copy QR code" aria-describedby="hint">
        C
      </Button>
    </Tooltip>
  );
}

function trigger() {
  return screen.getByRole('button', { name: 'Copy QR code' });
}

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

function mockViewport(width: number, height: number) {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(document.documentElement, 'clientHeight', {
    configurable: true,
    value: height,
  });
}

describe('Tooltip', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing extra until shown', () => {
    renderTooltip();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(trigger()).toHaveAttribute('aria-describedby', 'hint');
  });

  it('shows on hover and links the text with aria-describedby', () => {
    renderTooltip();
    fireEvent.pointerEnter(trigger());
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Copy image');
    expect(trigger().getAttribute('aria-describedby')?.split(' ')).toEqual(['hint', tooltip.id]);
    fireEvent.pointerLeave(trigger());
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows on keyboard focus, hides on blur and dismisses with Escape', () => {
    renderTooltip();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => trigger().focus());
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    act(() => trigger().blur());
    act(() => trigger().focus());
    act(() => trigger().blur());
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('has no axe violations while shown', async () => {
    const { container } = renderTooltip();
    fireEvent.pointerEnter(trigger());
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    expect(await axe(tooltip)).toHaveNoViolations();
  });

  it('clamps horizontally inside a 320px viewport for right-edge and left-edge triggers', () => {
    mockViewport(320, 640);
    let triggerRect = makeRect(268, 8, 40, 40);
    const bubbleRect = makeRect(0, 0, 240, 40);

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tooltip') return bubbleRect;
      return triggerRect;
    });

    renderTooltip('Theme: System. Switch to Light theme', 'bottom');
    fireEvent.pointerEnter(trigger());

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.style.left).toBe('72px');
    expect(tooltip.style.top).toBe('48px');
    expect(tooltip.style.maxWidth).toBe('304px');
    expect(tooltip.style.visibility).toBe('visible');

    // Move trigger to left edge and trigger resize to verify left-edge clamping.
    triggerRect = makeRect(4, 8, 40, 40);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(tooltip.style.left).toBe('8px');
  });

  it('flips between top and bottom when the preferred side overflows vertically', () => {
    mockViewport(1280, 800);
    const bubbleRect = makeRect(0, 0, 160, 40);
    let triggerRect = makeRect(400, 10, 40, 40);

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tooltip') return bubbleRect;
      return triggerRect;
    });

    const { rerender } = renderTooltip('Near top edge', 'top');
    fireEvent.pointerEnter(trigger());

    const tooltip = screen.getByRole('tooltip');
    // Preferred top overflows (10 - 8 = 2 < 40), so it flips below the trigger (top = 50).
    expect(tooltip.style.top).toBe('50px');

    // Move trigger near bottom edge and request side="bottom" -> flips above (740 - 40 = 700).
    triggerRect = makeRect(400, 740, 40, 40);
    rerender(
      <Tooltip content="Near bottom edge" side="bottom">
        <Button iconOnly aria-label="Copy QR code" aria-describedby="hint">
          C
        </Button>
      </Tooltip>
    );
    expect(tooltip.style.top).toBe('700px');
  });

  it('updates coordinates on scroll and allows long text to wrap without whitespace-nowrap', () => {
    mockViewport(320, 640);
    const bubbleRect = makeRect(0, 0, 280, 56);
    let triggerRect = makeRect(100, 120, 40, 40);

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tooltip') return bubbleRect;
      return triggerRect;
    });

    renderTooltip('A very long tooltip description that should wrap cleanly onto multiple lines', 'bottom');
    fireEvent.pointerEnter(trigger());

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.innerHTML).not.toContain('whitespace-nowrap');
    expect(tooltip.style.top).toBe('160px');

    triggerRect = makeRect(100, 220, 40, 40);
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(tooltip.style.top).toBe('260px');
  });

  it('stays open while moving the pointer onto the portaled bubble and closes when leaving both', () => {
    renderTooltip();
    fireEvent.pointerEnter(trigger());
    const tooltip = screen.getByRole('tooltip');

    // Moving from trigger into the portaled tooltip bubble keeps it visible.
    fireEvent.pointerLeave(trigger(), { relatedTarget: tooltip });
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.pointerEnter(tooltip);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    // Moving back onto the trigger keeps it visible.
    fireEvent.pointerLeave(tooltip, { relatedTarget: trigger() });
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    // Leaving the bubble to outside closes it.
    fireEvent.pointerLeave(tooltip, { relatedTarget: document.body });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('dismisses Escape in capture phase and stops propagation to document bubble listeners', () => {
    const bubbleListener = vi.fn();
    document.addEventListener('keydown', bubbleListener);

    try {
      renderTooltip();
      fireEvent.pointerEnter(trigger());
      expect(screen.getByRole('tooltip')).toBeInTheDocument();

      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.dispatchEvent(escapeEvent);
      });

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(escapeEvent.defaultPrevented).toBe(true);
      expect(bubbleListener).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', bubbleListener);
    }
  });

  it('closes and stays hidden while its trigger is expanded so Escape reaches the popup', () => {
    const bubbleListener = vi.fn();
    document.addEventListener('keydown', bubbleListener);

    try {
      const { rerender } = render(
        <Tooltip content="Download options">
          <button type="button" aria-label="Download options" aria-expanded={false}>
            Options
          </button>
        </Tooltip>
      );

      const btn = screen.getByRole('button', { name: 'Download options' });
      fireEvent.pointerEnter(btn);
      expect(screen.getByRole('tooltip')).toBeInTheDocument();

      // Opening the trigger's popup immediately closes the tooltip.
      rerender(
        <Tooltip content="Download options">
          <button type="button" aria-label="Download options" aria-expanded={true}>
            Options
          </button>
        </Tooltip>
      );
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      // Hovering while expanded does not re-open the tooltip.
      fireEvent.pointerEnter(btn);
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      // Pressing Escape is not intercepted by the tooltip and reaches the popup listener.
      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.dispatchEvent(escapeEvent);
      });
      expect(escapeEvent.defaultPrevented).toBe(false);
      expect(bubbleListener).toHaveBeenCalledTimes(1);

      // Collapsing the popup does not unexpectedly re-open the tooltip.
      rerender(
        <Tooltip content="Download options">
          <button type="button" aria-label="Download options" aria-expanded={false}>
            Options
          </button>
        </Tooltip>
      );
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', bubbleListener);
    }
  });

  it('closes immediately and stays suppressed while disabled is true', () => {
    const { rerender } = render(
      <Tooltip content="Download options" disabled={false}>
        <Button iconOnly aria-label="Download options">
          O
        </Button>
      </Tooltip>
    );

    const btn = screen.getByRole('button', { name: 'Download options' });
    fireEvent.pointerEnter(btn);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    rerender(
      <Tooltip content="Download options" disabled={true}>
        <Button iconOnly aria-label="Download options">
          O
        </Button>
      </Tooltip>
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Hover and keyboard focus are suppressed while disabled.
    fireEvent.pointerEnter(btn);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => btn.focus());
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Re-enabling does not unexpectedly reopen until hovered again.
    rerender(
      <Tooltip content="Download options" disabled={false}>
        <Button iconOnly aria-label="Download options">
          O
        </Button>
      </Tooltip>
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.pointerEnter(btn);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
  });
});
