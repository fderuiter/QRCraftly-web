import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { useRef } from 'react';
import { useFocusTrap } from './useFocusTrap';

function Trap({ active }: { active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, active);
  return (
    <div ref={ref}>
      <button type="button">Inside</button>
    </div>
  );
}

describe('useFocusTrap', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  function setup() {
    let nextFrameId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextFrameId++;
      frames.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      frames.delete(id);
    });
    const opener = document.createElement('button');
    opener.textContent = 'Opener';
    const other = document.createElement('button');
    other.textContent = 'Other';
    document.body.append(opener, other);
    opener.focus();
    const flush = () =>
      act(() => {
        const pending = Array.from(frames.values());
        frames.clear();
        pending.forEach((cb) => cb(0));
      });
    const flushNext = () =>
      act(() => {
        const first = frames.entries().next();
        if (!first.done) {
          const [id, cb] = first.value;
          frames.delete(id);
          cb(0);
        }
      });
    return { opener, other, flush, flushNext };
  }

  it('returns focus to the element focused before it opened', () => {
    const { opener, flush } = setup();
    const { rerender } = render(<Trap active />);
    flush();
    expect(document.activeElement?.textContent).toBe('Inside');
    rerender(<Trap active={false} />);
    flush();
    expect(document.activeElement).toBe(opener);
  });

  it('does not take focus back from an element focused on purpose after closing', () => {
    const { other, flush } = setup();
    const { rerender } = render(<Trap active />);
    flush();
    rerender(<Trap active={false} />);
    // Another component moves focus before the next frame (as the site menu does with its button).
    other.focus();
    flush();
    expect(document.activeElement).toBe(other);
  });

  it('bypasses hidden interactive elements when focusing the first element upon opening', () => {
    const { flush } = setup();
    function TrapWithHiddenFirst({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" hidden>Hidden 1</button>
          <div hidden>
            <button type="button">Hidden inside container</button>
          </div>
          <button type="button" style={{ display: 'none' }}>Hidden 3</button>
          <button type="button">First Visible</button>
          <button type="button">Second Visible</button>
        </div>
      );
    }

    render(<TrapWithHiddenFirst active />);
    flush();
    expect(document.activeElement?.textContent).toBe('First Visible');
  });

  it('excludes elements with hidden attribute from Tab traversal sequence', () => {
    const { flush } = setup();
    function TrapHidden({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <div hidden>
            <button type="button" data-testid="b-hidden-sub">Hidden Sub</button>
          </div>
          <button type="button" hidden data-testid="b-hidden-direct">Hidden Direct</button>
          <button type="button" data-testid="b2">Button 2</button>
        </div>
      );
    }

    const { getByTestId } = render(<TrapHidden active />);
    flush();
    const b1 = getByTestId('b1');
    const b2 = getByTestId('b2');

    expect(document.activeElement).toBe(b1);

    // Tab forward
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b2);

    // Tab wraps around
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b1);

    // Shift+Tab backward wraps around
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b2);
  });

  it('excludes elements inside inert containers from Tab traversal sequence', () => {
    const { flush } = setup();
    function TrapInert({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <div inert>
            <button type="button" data-testid="b-inert">Inert Button</button>
          </div>
          <button type="button" data-testid="b2">Button 2</button>
        </div>
      );
    }

    const { getByTestId } = render(<TrapInert active />);
    flush();
    const b1 = getByTestId('b1');
    const b2 = getByTestId('b2');

    expect(document.activeElement).toBe(b1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b2);
  });

  it('excludes elements with aria-hidden="true" from Tab traversal sequence', () => {
    const { flush } = setup();
    function TrapAriaHidden({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <div aria-hidden="true">
            <button type="button" data-testid="b-aria-hidden-child">Aria Hidden Child</button>
          </div>
          <button type="button" aria-hidden="true" data-testid="b-aria-hidden-self">Aria Hidden Self</button>
          <button type="button" data-testid="b2">Button 2</button>
        </div>
      );
    }

    const { getByTestId } = render(<TrapAriaHidden active />);
    flush();
    const b1 = getByTestId('b1');
    const b2 = getByTestId('b2');

    expect(document.activeElement).toBe(b1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b2);
  });

  it('excludes elements hidden via CSS display or visibility rules', () => {
    const { flush } = setup();
    function TrapCssHidden({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <div style={{ display: 'none' }}>
            <button type="button" data-testid="b-display-none">Display None Child</button>
          </div>
          <div style={{ visibility: 'hidden' }}>
            <button type="button" data-testid="b-visibility-hidden">Visibility Hidden Child</button>
          </div>
          <button type="button" data-testid="b2">Button 2</button>
        </div>
      );
    }

    const { getByTestId } = render(<TrapCssHidden active />);
    flush();
    const b1 = getByTestId('b1');
    const b2 = getByTestId('b2');

    expect(document.activeElement).toBe(b1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(b2);
  });

  it('dynamically updates traversal sequence immediately when collapsible content toggles', () => {
    const { flush } = setup();
    function TrapCollapsible({ active, isOpen }: { active: boolean; isOpen: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="toggle-btn">Toggle</button>
          <div hidden={!isOpen} data-testid="panel">
            <input data-testid="panel-input" placeholder="Panel input" />
            <button type="button" data-testid="panel-action">Panel action</button>
          </div>
          <button type="button" data-testid="submit-btn">Submit</button>
        </div>
      );
    }

    // 1. Initially collapsed
    const { getByTestId, rerender } = render(<TrapCollapsible active isOpen={false} />);
    flush();
    const toggleBtn = getByTestId('toggle-btn');
    const submitBtn = getByTestId('submit-btn');

    expect(document.activeElement).toBe(toggleBtn);

    // Tab jumps directly from toggle button to submit button (bypassing collapsed content)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(submitBtn);

    // 2. Expand accordion/disclosure
    rerender(<TrapCollapsible active isOpen={true} />);
    flush();
    const panelInput = getByTestId('panel-input');
    const panelAction = getByTestId('panel-action');

    // Move focus back to toggle button
    toggleBtn.focus();
    expect(document.activeElement).toBe(toggleBtn);

    // Tab now immediately enters revealed disclosure panel
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(panelInput);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(panelAction);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(submitBtn);

    // 3. Collapse accordion again
    rerender(<TrapCollapsible active isOpen={false} />);
    flush();

    toggleBtn.focus();
    expect(document.activeElement).toBe(toggleBtn);

    // Tab skips panel controls again
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(submitBtn);
  });

  it('re-routes focus to the next visible focusable element if current focus was inside a collapsed section', () => {
    const { flush } = setup();
    function TrapCollapsing({ active, isOpen }: { active: boolean; isOpen: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="header-btn">Header</button>
          <div hidden={!isOpen}>
            <button type="button" data-testid="inner-btn">Inner</button>
          </div>
          <button type="button" data-testid="footer-btn">Footer</button>
        </div>
      );
    }

    const { getByTestId, rerender } = render(<TrapCollapsing active isOpen={true} />);
    flush();
    const innerBtn = getByTestId('inner-btn');
    const footerBtn = getByTestId('footer-btn');

    innerBtn.focus();
    expect(document.activeElement).toBe(innerBtn);

    // Section collapses while innerBtn had focus
    rerender(<TrapCollapsing active isOpen={false} />);
    flush();

    // Tab presses while focus is on now-hidden inner element
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    flush();
    expect(document.activeElement).toBe(footerBtn);
  });

  it('restores focus to fallbackFocusTarget ref when the initiating element is detached', () => {
    const { opener, other, flush } = setup();
    const fallbackRef = { current: other };

    function TrapWithFallback({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active, fallbackRef);
      return (
        <div ref={ref}>
          <button type="button">Inside</button>
        </div>
      );
    }

    const { rerender } = render(<TrapWithFallback active />);
    flush();
    expect(document.activeElement?.textContent).toBe('Inside');

    // Detach the initiating trigger before closing
    opener.remove();
    rerender(<TrapWithFallback active={false} />);
    flush();

    expect(document.activeElement).toBe(other);
  });

  it('restores focus to fallbackFocusTarget resolver when the initiating element is detached', () => {
    const { opener, other, flush } = setup();

    function TrapWithResolver({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active, () => other);
      return (
        <div ref={ref}>
          <button type="button">Inside</button>
        </div>
      );
    }

    const { rerender } = render(<TrapWithResolver active />);
    flush();

    opener.remove();
    rerender(<TrapWithResolver active={false} />);
    flush();

    expect(document.activeElement).toBe(other);
  });

  it('keeps restoring focus to connected initiating element even when fallbackFocusTarget is provided', () => {
    const { opener, other, flush } = setup();

    function TrapWithFallback({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active, () => other);
      return (
        <div ref={ref}>
          <button type="button">Inside</button>
        </div>
      );
    }

    const { rerender } = render(<TrapWithFallback active />);
    flush();

    rerender(<TrapWithFallback active={false} />);
    flush();

    expect(document.activeElement).toBe(opener);
  });

  it('does not steal focus when another element outside the trap was already focused before closing', () => {
    const { opener, other, flush } = setup();
    const fallback = document.createElement('button');
    fallback.textContent = 'Fallback';
    document.body.append(fallback);

    function TrapWithFallback({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active, () => fallback);
      return (
        <div ref={ref}>
          <button type="button">Inside</button>
        </div>
      );
    }

    const { rerender } = render(<TrapWithFallback active />);
    flush();

    opener.remove();
    other.focus();
    rerender(<TrapWithFallback active={false} />);
    flush();

    expect(document.activeElement).toBe(other);
  });

  it('cancels superseded Tab rAF retries so earlier Tab presses do not overwrite later focus', () => {
    const { flush, flushNext } = setup();

    function TrapAccordion({ active, isOpen }: { active: boolean; isOpen: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="close-btn">Close</button>
          <button type="button" data-testid="accordion-trigger">Advanced Settings</button>
          <div hidden={!isOpen}>
            <button type="button" data-testid="opt1">Option 1</button>
          </div>
          <button type="button" data-testid="submit-btn">Submit</button>
        </div>
      );
    }

    const { getByTestId, rerender } = render(<TrapAccordion active isOpen={false} />);
    flush();

    const closeBtn = getByTestId('close-btn');
    const accordionTrigger = getByTestId('accordion-trigger');
    const submitBtn = getByTestId('submit-btn');

    expect(document.activeElement).toBe(closeBtn);

    // Rapid Tab sequence within a single frame before earlier rAF retries fire
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(accordionTrigger);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(submitBtn);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(closeBtn);

    // Expand accordion, focus trigger, and Tab into revealed Option 1
    rerender(<TrapAccordion active isOpen={true} />);
    const opt1 = getByTestId('opt1');
    accordionTrigger.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(opt1);

    // Flushing the next frame must NOT revert focus back to accordionTrigger
    flushNext();
    expect(document.activeElement).toBe(opt1);
  });

  it('cancels pending Tab rAF retries when another element receives focus before the frame fires', () => {
    const { flush } = setup();

    function TrapThreeButtons({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <button type="button" data-testid="b2">Button 2</button>
          <button type="button" data-testid="b3">Button 3</button>
        </div>
      );
    }

    const { getByTestId } = render(<TrapThreeButtons active />);
    flush();

    const b2 = getByTestId('b2');
    const b3 = getByTestId('b3');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(b2);

    // Explicit focus move (such as clicking another control) cancels the pending Tab retry
    b3.focus();
    flush();
    expect(document.activeElement).toBe(b3);
  });

  it('cancels pending Tab rAF retries on cleanup so closing does not pull focus back inside', () => {
    const { other, flush } = setup();

    function TrapTwoButtons({ active }: { active: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useFocusTrap(ref, active);
      return (
        <div ref={ref}>
          <button type="button" data-testid="b1">Button 1</button>
          <button type="button" data-testid="b2">Button 2</button>
        </div>
      );
    }

    const { rerender } = render(<TrapTwoButtons active />);
    flush();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    rerender(<TrapTwoButtons active={false} />);
    other.focus();
    flush();

    expect(document.activeElement).toBe(other);
  });
});
