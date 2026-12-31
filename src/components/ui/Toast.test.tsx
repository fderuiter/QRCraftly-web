import { render, screen, act, fireEvent, within } from '@testing-library/react';
import { ToastProvider, useToast } from './Toast';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { axe } from '../../../tests/utils/axe';

const TestComponent = () => {
  const { addToast } = useToast();
  return (
    <button onClick={() => addToast({ type: 'success', message: 'Test message' })}>
      Show Toast
    </button>
  );
};

describe('Toast Timing and Interactive Controls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should dismiss automatically after default 5000ms if no user interaction', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    // Trigger toast
    fireEvent.click(screen.getByText('Show Toast'));
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Advance time by 4999ms - should still be there
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Advance 1ms more -> 5000ms total - should be removed
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should pause dismissal when hovered and resume when unhovered', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]');
    expect(toastElement).toBeInTheDocument();

    // Hover after 2000ms
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.mouseEnter(toastElement!);

    // Advance by 10000ms while hovered - toast should still exist
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Unhover
    fireEvent.mouseLeave(toastElement!);

    // Since it resets to a full 5000ms, it should stay for 4999ms more
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // After 5000ms it should be gone
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should pause dismissal when focused and resume when unfocused', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]');
    expect(toastElement).toBeInTheDocument();

    // Focus after 2000ms
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.focus(toastElement!);

    // Advance by 10000ms while focused - toast should still exist
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Blur
    fireEvent.blur(toastElement!);

    // Since it resets to a full 5000ms, it should stay for 4999ms more
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // After 5000ms it should be gone
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should not resume dismissal if hover leaves but focus is still active', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]');

    // Both hover and focus
    fireEvent.mouseEnter(toastElement!);
    fireEvent.focus(toastElement!);

    // Leave hover
    fireEvent.mouseLeave(toastElement!);

    // Advance 10000ms - still there because focused
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Leave focus
    fireEvent.blur(toastElement!);

    // Now it should start the full 5000ms countdown
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should immediately dismiss when close button is clicked even while paused', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]');
    expect(toastElement).toBeInTheDocument();

    // Hover to pause
    fireEvent.mouseEnter(toastElement!);

    // Click close button
    const closeBtn = screen.getByLabelText('Close notification');
    fireEvent.click(closeBtn);

    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should support focusing elements inside the toast and blur properly', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]');
    const closeBtn = screen.getByLabelText('Close notification');

    // Focus the close button (internal element)
    fireEvent.focus(closeBtn);

    // This bubbles up to the container's onFocus, setting isFocused to true.
    // Advance timers - should not dismiss
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Blur the close button to another element inside the toast (e.g. the toast container itself)
    fireEvent.blur(closeBtn, { relatedTarget: toastElement });

    // This should NOT set isFocused to false because relatedTarget is inside the toast container.
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    // Now blur to body (outside the toast)
    fireEvent.blur(toastElement!, { relatedTarget: document.body });

    // Now it should reset the timer to a full 5000ms
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Test message')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
  });

  it('should dismiss toast when pressing Escape key on focused notification', () => {
    const documentEscapeHandler = vi.fn();
    document.addEventListener('keydown', documentEscapeHandler);

    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Show Toast'));
    const toastElement = screen.getByText('Test message').closest('[role="status"]') as HTMLElement;
    expect(toastElement).toBeInTheDocument();

    // Focus toast item using native .focus()
    act(() => {
      toastElement.focus();
    });

    // Press Escape and advance timers for exit slide-out animation
    act(() => {
      fireEvent.keyDown(toastElement, { key: 'Escape' });
      vi.advanceTimersByTime(300);
    });

    // Verify event propagation was stopped
    expect(documentEscapeHandler).not.toHaveBeenCalled();

    expect(screen.queryByText('Test message')).not.toBeInTheDocument();

    document.removeEventListener('keydown', documentEscapeHandler);
  });

  it('hands focus back to where it was when a focused toast is closed', () => {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );
    const trigger = screen.getByText('Show Toast');
    act(() => {
      trigger.focus();
    });
    fireEvent.click(trigger);
    const toastElement = screen.getByText('Test message').closest('[role="status"]') as HTMLElement;
    act(() => {
      toastElement.focus();
    });
    act(() => {
      fireEvent.keyDown(toastElement, { key: 'Escape' });
      vi.advanceTimersByTime(300);
    });
    expect(document.activeElement).toBe(trigger);

    // The close button does the same.
    fireEvent.click(trigger);
    act(() => {
      screen.getByRole('button', { name: 'Close notification' }).focus();
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close notification' }));
      vi.advanceTimersByTime(300);
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('leaves focus alone when a toast closes while focus is elsewhere', () => {
    render(
      <ToastProvider>
        <TestComponent />
        <input aria-label="Other field" />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('Show Toast'));
    const other = screen.getByLabelText('Other field');
    act(() => {
      other.focus();
    });
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Test message')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(other);
  });
});

describe('Persistent Live Regions and Actionable Notifications (WCAG 2.2 SC 4.1.3 & SC 2.2.1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const MultiToastTrigger = () => {
    const { addToast } = useToast();
    return (
      <div>
        <button onClick={() => addToast({ type: 'info', message: 'Info notice' })}>
          Trigger Info
        </button>
        <button onClick={() => addToast({ type: 'success', message: 'Success notice' })}>
          Trigger Success
        </button>
        <button onClick={() => addToast({ type: 'warning', message: 'Warning alert' })}>
          Trigger Warning
        </button>
        <button onClick={() => addToast({ type: 'error', message: 'Error alert' })}>
          Trigger Error
        </button>
        <button
          onClick={() =>
            addToast({
              type: 'info',
              message: 'Actionable notice',
              action: { label: 'Perform Action', onClick: vi.fn() },
            })
          }
        >
          Trigger Action
        </button>
      </div>
    );
  };

  it('maintains both polite and assertive live region containers in the DOM when empty', () => {
    const { container } = render(
      <ToastProvider>
        <div>Content</div>
      </ToastProvider>
    );

    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');

    expect(politeRegion).toBeInTheDocument();
    expect(assertiveRegion).toBeInTheDocument();
    expect(politeRegion).toBeEmptyDOMElement();
    expect(assertiveRegion).toBeEmptyDOMElement();
  });

  it('routes info and success toasts to the polite live container (W3C ARIA22) without stealing focus', () => {
    const { container } = render(
      <ToastProvider>
        <MultiToastTrigger />
      </ToastProvider>
    );

    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');
    const infoBtn = screen.getByText('Trigger Info');

    infoBtn.focus();
    fireEvent.click(infoBtn);

    // Focus remains on trigger element
    expect(document.activeElement).toBe(infoBtn);

    // Toast is in polite live region, not in assertive
    expect(within(politeRegion as HTMLElement).getByText('Info notice')).toBeInTheDocument();
    expect(within(assertiveRegion as HTMLElement).queryByText('Info notice')).not.toBeInTheDocument();

    const successBtn = screen.getByText('Trigger Success');
    fireEvent.click(successBtn);

    expect(within(politeRegion as HTMLElement).getByText('Success notice')).toBeInTheDocument();
    expect(within(assertiveRegion as HTMLElement).queryByText('Success notice')).not.toBeInTheDocument();
  });

  it('routes warning and error toasts to the assertive live container (W3C ARIA19) without stealing focus', () => {
    const { container } = render(
      <ToastProvider>
        <MultiToastTrigger />
      </ToastProvider>
    );

    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');
    const warningBtn = screen.getByText('Trigger Warning');

    warningBtn.focus();
    fireEvent.click(warningBtn);

    // Focus remains on trigger element
    expect(document.activeElement).toBe(warningBtn);

    // Toast is in assertive live region, not in polite
    expect(within(assertiveRegion as HTMLElement).getByText('Warning alert')).toBeInTheDocument();
    expect(within(politeRegion as HTMLElement).queryByText('Warning alert')).not.toBeInTheDocument();

    const errorBtn = screen.getByText('Trigger Error');
    fireEvent.click(errorBtn);

    expect(within(assertiveRegion as HTMLElement).getByText('Error alert')).toBeInTheDocument();
    expect(within(politeRegion as HTMLElement).queryByText('Error alert')).not.toBeInTheDocument();
  });

  it('marks actionable toasts as persistent so they never automatically dismiss on a timer', () => {
    render(
      <ToastProvider>
        <MultiToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Trigger Action'));
    expect(screen.getByText('Actionable notice')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Perform Action' })).toBeInTheDocument();

    // Advance time far beyond 5000ms or 8000ms
    act(() => {
      vi.advanceTimersByTime(30000);
    });

    // Toast must remain visible
    expect(screen.getByText('Actionable notice')).toBeInTheDocument();
  });

  it('allows dismissing persistent actionable toasts via the close button or Escape key', () => {
    const actionSpy = vi.fn();
    const ActionComponent = () => {
      const { addToast } = useToast();
      return (
        <button
          onClick={() =>
            addToast({
              type: 'info',
              message: 'Action Item',
              action: { label: 'Click Me', onClick: actionSpy },
            })
          }
        >
          Open Toast
        </button>
      );
    };

    render(
      <ToastProvider>
        <ActionComponent />
      </ToastProvider>
    );

    const trigger = screen.getByText('Open Toast');
    trigger.focus();
    act(() => {
      fireEvent.click(trigger);
    });

    const toastElement = screen.getByText('Action Item').closest('[role="status"]') as HTMLElement;
    expect(toastElement).toBeInTheDocument();

    // Focus close button and press Escape
    const closeBtn = screen.getByRole('button', { name: 'Close notification' });
    act(() => {
      closeBtn.focus();
    });

    act(() => {
      fireEvent.keyDown(closeBtn, { key: 'Escape' });
      vi.advanceTimersByTime(300);
    });

    expect(screen.queryByText('Action Item')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);

    // Open again and click action button
    act(() => {
      fireEvent.click(trigger);
    });
    const actionBtn = screen.getByRole('button', { name: 'Click Me' });
    act(() => {
      fireEvent.click(actionBtn);
    });

    expect(actionSpy).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.queryByText('Action Item')).not.toBeInTheDocument();
  });

  it('keeps error and warning toasts mounted past 30000ms without hover or focus even when duration is set', () => {
    const TimedAlertTrigger = () => {
      const { addToast } = useToast();
      return (
        <div>
          <button onClick={() => addToast({ type: 'error', message: 'Style file is invalid', duration: 6000 })}>
            Trigger Timed Error
          </button>
          <button onClick={() => addToast({ type: 'warning', message: 'Low contrast warning', duration: 4000 })}>
            Trigger Timed Warning
          </button>
        </div>
      );
    };

    render(
      <ToastProvider>
        <TimedAlertTrigger />
      </ToastProvider>
    );

    const errorBtn = screen.getByText('Trigger Timed Error');
    const warningBtn = screen.getByText('Trigger Timed Warning');

    errorBtn.focus();
    fireEvent.click(errorBtn);
    expect(document.activeElement).toBe(errorBtn);

    warningBtn.focus();
    fireEvent.click(warningBtn);
    expect(document.activeElement).toBe(warningBtn);

    act(() => {
      vi.advanceTimersByTime(30000);
    });

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(2);
    expect(screen.getByText('Style file is invalid')).toBeInTheDocument();
    expect(screen.getByText('Low contrast warning')).toBeInTheDocument();

    // Each persistent alert displays a clear Dismiss button
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(2);
  });

  it('dismisses persistent error and warning toasts via Dismiss button or Escape and restores focus', () => {
    render(
      <ToastProvider>
        <MultiToastTrigger />
      </ToastProvider>
    );

    const errorTrigger = screen.getByText('Trigger Error');
    errorTrigger.focus();
    fireEvent.click(errorTrigger);
    expect(document.activeElement).toBe(errorTrigger);

    // Dismiss via explicit Dismiss button
    const dismissBtn = screen.getByRole('button', { name: 'Dismiss' });
    act(() => {
      dismissBtn.focus();
    });
    fireEvent.click(dismissBtn);
    expect(screen.queryByText('Error alert')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(errorTrigger);

    // Trigger warning and dismiss via Escape
    const warningTrigger = screen.getByText('Trigger Warning');
    warningTrigger.focus();
    fireEvent.click(warningTrigger);
    const warningAlert = screen.getByRole('alert');
    act(() => {
      warningAlert.focus();
    });
    fireEvent.keyDown(warningAlert, { key: 'Escape' });
    expect(screen.queryByText('Warning alert')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(warningTrigger);
  });

  it('allows explicit persistent: false opt-out for error and warning toasts', () => {
    const EphemeralAlertTrigger = () => {
      const { addToast } = useToast();
      return (
        <div>
          <button
            onClick={() =>
              addToast({ type: 'error', message: 'Transient error', duration: 4000, persistent: false })
            }
          >
            Trigger Ephemeral Error
          </button>
          <button
            onClick={() =>
              addToast({ type: 'warning', message: 'Transient warning', persistent: false })
            }
          >
            Trigger Ephemeral Warning
          </button>
        </div>
      );
    };

    render(
      <ToastProvider>
        <EphemeralAlertTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Trigger Ephemeral Error'));
    fireEvent.click(screen.getByText('Trigger Ephemeral Warning'));
    expect(screen.getByText('Transient error')).toBeInTheDocument();
    expect(screen.getByText('Transient warning')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Transient error')).not.toBeInTheDocument();
    expect(screen.getByText('Transient warning')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Transient warning')).not.toBeInTheDocument();
  });

  it('deduplicates active error and warning toasts with the same type and message', () => {
    const DuplicateTrigger = () => {
      const { addToast } = useToast();
      return (
        <div>
          <button onClick={() => addToast({ type: 'error', message: 'That file is not valid JSON.' })}>
            Duplicate Error
          </button>
          <button onClick={() => addToast({ type: 'warning', message: 'That file is not valid JSON.' })}>
            Same Message Warning
          </button>
        </div>
      );
    };

    render(
      <ToastProvider>
        <DuplicateTrigger />
      </ToastProvider>
    );

    const errBtn = screen.getByText('Duplicate Error');
    fireEvent.click(errBtn);
    fireEvent.click(errBtn);
    fireEvent.click(errBtn);

    expect(screen.getAllByText('That file is not valid JSON.')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /dismiss all/i })).not.toBeInTheDocument();

    // A warning with the same text is a distinct type, so both are shown
    const warnBtn = screen.getByText('Same Message Warning');
    fireEvent.click(warnBtn);
    fireEvent.click(warnBtn);
    expect(screen.getAllByText('That file is not valid JSON.')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Dismiss all (2)' })).toBeInTheDocument();

    // After dismissing one, re-triggering the same error adds it back
    const [firstDismiss] = screen.getAllByRole('button', { name: 'Dismiss' });
    fireEvent.click(firstDismiss);
    expect(screen.getAllByText('That file is not valid JSON.')).toHaveLength(1);

    fireEvent.click(errBtn);
    expect(screen.getAllByText('That file is not valid JSON.')).toHaveLength(2);
  });

  it('renders Dismiss all inside the Notifications landmark for >= 2 persistent toasts, clears all persistent alerts, and restores focus', () => {
    const MultipleErrors = () => {
      const { addToast } = useToast();
      return (
        <div>
          <button onClick={() => addToast({ type: 'error', message: 'That file is not valid JSON.' })}>
            Error One
          </button>
          <button
            onClick={() =>
              addToast({
                type: 'error',
                message: 'Export blocked. Shorten the content or lower error correction.',
              })
            }
          >
            Error Two
          </button>
          <button onClick={() => addToast({ type: 'success', message: 'Saved style' })}>
            Polite Success
          </button>
        </div>
      );
    };

    render(
      <ToastProvider>
        <MultipleErrors />
      </ToastProvider>
    );

    const notificationsLandmark = screen.getByRole('region', { name: 'Notifications' });
    expect(notificationsLandmark).toBeInTheDocument();

    const errOneBtn = screen.getByText('Error One');
    const errTwoBtn = screen.getByText('Error Two');
    const successBtn = screen.getByText('Polite Success');

    // Only 1 persistent toast: Dismiss all is not shown
    fireEvent.click(errOneBtn);
    expect(within(notificationsLandmark).queryByRole('button', { name: /dismiss all/i })).not.toBeInTheDocument();

    // Add a non-persistent polite toast: still only 1 persistent toast
    fireEvent.click(successBtn);
    expect(within(notificationsLandmark).queryByRole('button', { name: /dismiss all/i })).not.toBeInTheDocument();

    // Focus trigger and add second persistent error
    errTwoBtn.focus();
    fireEvent.click(errTwoBtn);

    const dismissAllBtn = within(notificationsLandmark).getByRole('button', { name: 'Dismiss all (2)' });
    expect(dismissAllBtn).toBeInTheDocument();

    // Activate Dismiss all from inside the notifications landmark
    act(() => {
      dismissAllBtn.focus();
    });
    fireEvent.click(dismissAllBtn);

    // All persistent alerts are cleared, polite toast remains, and focus returns to errTwoBtn
    expect(screen.queryByText('That file is not valid JSON.')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Export blocked. Shorten the content or lower error correction.')
    ).not.toBeInTheDocument();
    expect(screen.getByText('Saved style')).toBeInTheDocument();
    expect(within(notificationsLandmark).queryByRole('button', { name: /dismiss all/i })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(errTwoBtn);
  });

  it('has no axe accessibility violations with stacked persistent error alerts and Dismiss all', async () => {
    vi.useRealTimers();
    const MultipleErrors = () => {
      const { addToast } = useToast();
      return (
        <div>
          <button onClick={() => addToast({ type: 'error', message: 'That file is not valid JSON.' })}>
            Error One
          </button>
          <button
            onClick={() =>
              addToast({
                type: 'warning',
                message: 'Contrast is too low for reliable scanning.',
              })
            }
          >
            Warning Two
          </button>
        </div>
      );
    };

    const { container } = render(
      <ToastProvider>
        <MultipleErrors />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Error One'));
    fireEvent.click(screen.getByText('Warning Two'));
    expect(screen.getByRole('button', { name: 'Dismiss all (2)' })).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });
});
