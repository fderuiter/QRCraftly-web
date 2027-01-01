import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '../../../tests/utils/axe';
import { describe, it, expect, vi } from 'vitest';
import { Modal } from './Modal';
import { Accordion, AccordionItem } from './Accordion';
import { Button } from './Button';
import { Tooltip } from './Tooltip';

describe('Modal Component Accessibility and Behavior', () => {
  it('should have zero accessibility violations when open', async () => {
    render(
      <Modal isOpen={true} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });

  it('should not render anything when closed', () => {
    render(
      <Modal isOpen={false} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );
    const backdrop = document.body.querySelector('[role="presentation"]');
    expect(backdrop).toBeNull();
  });

  it('should close when Escape key is pressed', async () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );
    
    await userEvent.keyboard('{Escape}');
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('should lock body scroll when open and restore when closed', () => {
    const initialOverflow = document.body.style.overflow;

    const { rerender } = render(
      <Modal isOpen={true} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );

    expect(document.body.style.overflow).toBe('hidden');

    rerender(
      <Modal isOpen={false} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );

    expect(document.body.style.overflow).toBe(initialOverflow);
  });

  it('should trap focus and restore focus on open/close cycles', async () => {
    const trigger = document.createElement('button');
    trigger.id = 'trigger';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const { rerender } = render(
      <Modal isOpen={true} onClose={() => {}} title="Test Modal">
        <button data-testid="button1">Button 1</button>
        <button data-testid="button2">Button 2</button>
      </Modal>
    );

    // Wait for auto-focus to trigger (it has a 50ms timeout)
    await new Promise((resolve) => setTimeout(resolve, 60));

    const closeBtn = document.querySelector('[aria-label="Close modal"]') as HTMLElement;
    const btn1 = document.querySelector('[data-testid="button1"]') as HTMLElement;
    const btn2 = document.querySelector('[data-testid="button2"]') as HTMLElement;

    expect(document.activeElement).toBe(closeBtn);

    await userEvent.tab();
    expect(document.activeElement).toBe(btn1);

    await userEvent.tab();
    expect(document.activeElement).toBe(btn2);

    await userEvent.tab();
    expect(document.activeElement).toBe(closeBtn);

    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(btn2);

    rerender(
      <Modal isOpen={false} onClose={() => {}} title="Test Modal">
        <button data-testid="button1">Button 1</button>
        <button data-testid="button2">Button 2</button>
      </Modal>
    );

    expect(document.activeElement).toBe(trigger);

    document.body.removeChild(trigger);
  });

  it('should bypass hidden controls in collapsed accordion sections and include them when expanded', async () => {
    render(
      <Modal isOpen={true} onClose={() => {}} title="Disclosure Modal">
        <Accordion>
          <AccordionItem title="Advanced Settings">
            <button data-testid="hidden-opt1">Option 1</button>
            <button data-testid="hidden-opt2">Option 2</button>
          </AccordionItem>
        </Accordion>
        <button data-testid="submit-action">Submit</button>
      </Modal>
    );

    await new Promise((resolve) => setTimeout(resolve, 60));

    const closeBtn = document.querySelector('[aria-label="Close modal"]') as HTMLElement;
    const accordionTrigger = document.querySelector('[aria-controls][aria-expanded]') as HTMLElement;
    const submitBtn = document.querySelector('[data-testid="submit-action"]') as HTMLElement;
    const opt1 = document.querySelector('[data-testid="hidden-opt1"]') as HTMLElement;
    const opt2 = document.querySelector('[data-testid="hidden-opt2"]') as HTMLElement;

    expect(document.activeElement).toBe(closeBtn);

    // Tab -> Accordion Trigger
    await userEvent.tab();
    expect(document.activeElement).toBe(accordionTrigger);

    // Tab -> skips collapsed Option 1 and Option 2, lands directly on Submit button
    await userEvent.tab();
    expect(document.activeElement).toBe(submitBtn);

    // Tab -> wraps back to Close button
    await userEvent.tab();
    expect(document.activeElement).toBe(closeBtn);

    // Now click accordion trigger to expand it
    await userEvent.click(accordionTrigger);
    expect(accordionTrigger).toHaveAttribute('aria-expanded', 'true');

    // Tab from accordionTrigger enters the newly revealed controls
    accordionTrigger.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(opt1);

    await userEvent.tab();
    expect(document.activeElement).toBe(opt2);

    await userEvent.tab();
    expect(document.activeElement).toBe(submitBtn);
  });

  it('should dynamically set aria-hidden="true" on sibling elements when open and restore them on close', () => {
    // Create a sibling element in document.body
    const sibling1 = document.createElement('div');
    sibling1.id = 'sibling1';
    document.body.appendChild(sibling1);

    const sibling2 = document.createElement('div');
    sibling2.id = 'sibling2';
    sibling2.setAttribute('aria-hidden', 'false');
    document.body.appendChild(sibling2);

    const { rerender } = render(
      <Modal isOpen={true} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );

    // Verify modal itself (the presentation backdrop) does NOT have aria-hidden set on it by the sibling logic
    const modalBackdrop = document.body.querySelector('[role="presentation"]') as HTMLElement;
    expect(modalBackdrop).not.toHaveAttribute('aria-hidden');

    // Sibling elements must have aria-hidden="true"
    expect(sibling1).toHaveAttribute('aria-hidden', 'true');
    expect(sibling2).toHaveAttribute('aria-hidden', 'true');

    // Close the modal
    rerender(
      <Modal isOpen={false} onClose={() => {}} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );

    // Sibling elements must be restored to their prior state
    expect(sibling1).not.toHaveAttribute('aria-hidden');
    expect(sibling2).toHaveAttribute('aria-hidden', 'false');

    // Clean up
    document.body.removeChild(sibling1);
    document.body.removeChild(sibling2);
  });

  describe('Backdrop and Decoupled Layout Behavior', () => {
    it('should assign role="dialog" and other dialog attributes to the inner card and role="presentation" to the outer backdrop', () => {
      render(
        <Modal isOpen={true} onClose={() => {}} title="Test Modal">
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      // The outer container has the backdrop classes and presentation role
      const outerContainer = document.body.querySelector('[role="presentation"]') as HTMLElement;
      expect(outerContainer).toHaveClass('bg-scrim');
      expect(outerContainer).toHaveAttribute('role', 'presentation');
      expect(outerContainer).not.toHaveAttribute('role', 'dialog');

      // The inner content card has role="dialog", aria-modal="true", and references the title
      const dialogCard = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(dialogCard).toBeInTheDocument();
      expect(dialogCard).toHaveAttribute('aria-modal', 'true');
      const titleId = dialogCard.getAttribute('aria-labelledby') ?? '';
      expect(titleId).toMatch(/^modal-title-/);
      expect(document.getElementById(titleId)).toHaveTextContent('Test Modal');
      expect(dialogCard).toHaveAccessibleName('Test Modal');
    });

    it('gives each open dialog its own title id', () => {
      render(
        <>
          <Modal isOpen={true} onClose={() => {}} title="First">one</Modal>
          <Modal isOpen={true} onClose={() => {}} title="Second">two</Modal>
        </>
      );
      const dialogs = Array.from(document.body.querySelectorAll('[role="dialog"]'));
      expect(dialogs).toHaveLength(2);
      const ids = dialogs.map((d) => d.getAttribute('aria-labelledby'));
      expect(new Set(ids).size).toBe(2);
      expect(dialogs[0]).toHaveAccessibleName('First');
      expect(dialogs[1]).toHaveAccessibleName('Second');
    });

    it('should NOT dismiss when clicking the backdrop if dismissOnBackdropClick is false (default)', async () => {
      const handleClose = vi.fn();
      render(
        <Modal isOpen={true} onClose={handleClose} title="Test Modal">
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      const backdrop = document.body.querySelector('[role="presentation"]') as HTMLElement;
      await userEvent.click(backdrop);
      expect(handleClose).not.toHaveBeenCalled();
    });

    it('should dismiss when clicking the backdrop if dismissOnBackdropClick is true', async () => {
      const handleClose = vi.fn();
      render(
        <Modal isOpen={true} onClose={handleClose} title="Test Modal" dismissOnBackdropClick={true}>
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      const backdrop = document.body.querySelector('[role="presentation"]') as HTMLElement;
      await userEvent.click(backdrop);
      expect(handleClose).toHaveBeenCalledTimes(1);
    });

    it('should NOT dismiss when clicking inside the content card even if dismissOnBackdropClick is true', async () => {
      const handleClose = vi.fn();
      render(
        <Modal isOpen={true} onClose={handleClose} title="Test Modal" dismissOnBackdropClick={true}>
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      const innerContent = document.querySelector('[data-testid="inner-content"]') as HTMLElement;
      await userEvent.click(innerContent);
      expect(handleClose).not.toHaveBeenCalled();
    });

    it('should still dismiss via Escape key regardless of the dismissOnBackdropClick setting', async () => {
      const handleClose = vi.fn();
      const { rerender } = render(
        <Modal isOpen={true} onClose={handleClose} title="Test Modal" dismissOnBackdropClick={false}>
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      await userEvent.keyboard('{Escape}');
      expect(handleClose).toHaveBeenCalledTimes(1);

      handleClose.mockClear();

      rerender(
        <Modal isOpen={true} onClose={handleClose} title="Test Modal" dismissOnBackdropClick={true}>
          <div data-testid="inner-content">Modal Content</div>
        </Modal>
      );

      await userEvent.keyboard('{Escape}');
      expect(handleClose).toHaveBeenCalledTimes(1);
    });
  });

  it('offers a large size that fills the screen on phones, with a custom close label', async () => {
    const { getByRole } = render(
      <Modal isOpen={true} onClose={() => {}} title="Scan a QR code" size="lg" closeLabel="Close scanner">
        <div>Viewfinder</div>
      </Modal>
    );
    const dialog = getByRole('dialog', { name: 'Scan a QR code' });
    expect(dialog).toHaveClass('h-full', 'max-w-3xl');
    expect(getByRole('button', { name: 'Close scanner' })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it('offers a bottom-aligned sheet size with max-h-[85dvh], backdrop dismissal, and zero axe violations', async () => {
    const handleClose = vi.fn();
    render(
      <Modal
        isOpen={true}
        onClose={handleClose}
        title="Download options"
        size="sheet"
        dismissOnBackdropClick
        closeLabel="Close download options"
      >
        <div>Sheet controls</div>
      </Modal>
    );

    const dialog = screen.getByRole('dialog', { name: 'Download options' });
    expect(dialog).toHaveClass('max-h-[85dvh]', 'rounded-t-2xl');
    expect(screen.getByRole('button', { name: 'Close download options' })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();

    const backdrop = document.body.querySelector('[role="presentation"]') as HTMLElement;
    expect(backdrop).toHaveClass('items-end');
    await userEvent.click(backdrop);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('portals tooltips inside the modal presentation root and isolates Escape to close only the tooltip first', async () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="Settings">
        <Tooltip content="Reset all options to defaults">
          <Button iconOnly aria-label="Reset">
            R
          </Button>
        </Tooltip>
      </Modal>
    );

    // Wait for Modal's focus-trap initial focus timer before moving focus to the trigger.
    await new Promise((resolve) => setTimeout(resolve, 60));

    const resetBtn = screen.getByRole('button', { name: 'Reset' });
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => resetBtn.focus());

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Reset all options to defaults');

    // Tooltip is portaled inside the modal presentation root (so aria-hidden never hides it)
    // and outside the overflow-hidden dialog card (so it is never clipped).
    const presentationRoot = document.body.querySelector('[role="presentation"]');
    const dialogCard = screen.getByRole('dialog', { name: 'Settings' });
    expect(presentationRoot?.contains(tooltip)).toBe(true);
    expect(dialogCard.contains(tooltip)).toBe(false);
    expect(tooltip.closest('[aria-hidden="true"]')).toBeNull();
    // Portaled tooltips sit inside the presentation backdrop outside the overflow-hidden dialog;
    // audit full document with axe (excluding the best-practice landmark `region` rule for role="tooltip").
    expect(await axe(document.body, { rules: { region: { enabled: false } } })).toHaveNoViolations();

    // First Escape closes only the tooltip, keeps focus on the trigger, and leaves the modal open.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(handleClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(resetBtn);

    // Second Escape closes the modal.
    await userEvent.keyboard('{Escape}');
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape keydown events that were already prevented by an inner control', () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="Test Modal">
        <div>Modal Content</div>
      </Modal>
    );

    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    escapeEvent.preventDefault();
    document.dispatchEvent(escapeEvent);

    expect(handleClose).not.toHaveBeenCalled();
  });

  it('focuses fallbackFocusTarget when the modal trigger is detached on close', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    const fallback = document.createElement('button');
    fallback.textContent = 'Fallback';
    document.body.append(trigger, fallback);
    trigger.focus();

    const { rerender } = render(
      <Modal isOpen={true} onClose={() => {}} title="Confirm Delete" fallbackFocusTarget={() => fallback}>
        <button type="button">Confirm</button>
      </Modal>
    );

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).not.toBe(trigger);

    trigger.remove();
    rerender(
      <Modal isOpen={false} onClose={() => {}} title="Confirm Delete" fallbackFocusTarget={() => fallback}>
        <button type="button">Confirm</button>
      </Modal>
    );

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).toBe(fallback);

    fallback.remove();
  });

  it('restores focus to a connected trigger even when fallbackFocusTarget is provided', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    const fallback = document.createElement('button');
    fallback.textContent = 'Fallback';
    document.body.append(trigger, fallback);
    trigger.focus();

    const { rerender } = render(
      <Modal isOpen={true} onClose={() => {}} title="Confirm Delete" fallbackFocusTarget={() => fallback}>
        <button type="button">Confirm</button>
      </Modal>
    );

    await new Promise((resolve) => setTimeout(resolve, 60));

    rerender(
      <Modal isOpen={false} onClose={() => {}} title="Confirm Delete" fallbackFocusTarget={() => fallback}>
        <button type="button">Confirm</button>
      </Modal>
    );

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
    fallback.remove();
  });
});
