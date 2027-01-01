import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { ToggleSwitch } from './ToggleSwitch';

describe('ToggleSwitch Component', () => {
  it('renders with semantic role="switch" and correct states', () => {
    const mockOnChange = vi.fn();
    render(
      <ToggleSwitch
        id="test-toggle"
        label="Enable Feature"
        checked={true}
        onChange={mockOnChange}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Feature/i });
    expect(toggle).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAttribute('id', 'test-toggle');
  });

  it('forwards custom HTML and ARIA attributes to the underlying input', () => {
    render(
      <ToggleSwitch
        id="test-toggle"
        label="Enable Feature"
        checked={false}
        onChange={() => {}}
        data-testid="custom-toggle-input"
        aria-describedby="desc-id"
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Feature/i });
    expect(toggle).toHaveAttribute('data-testid', 'custom-toggle-input');
    expect(toggle).toHaveAttribute('aria-describedby', 'desc-id');
  });

  it('toggles the state when clicked', async () => {
    const user = userEvent.setup();
    const mockOnChange = vi.fn();
    render(
      <ToggleSwitch
        id="test-toggle"
        label="Enable Feature"
        checked={false}
        onChange={mockOnChange}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Feature/i });
    await user.click(toggle);
    expect(mockOnChange).toHaveBeenCalledWith(true);
  });

  it('toggles when focused and Spacebar is pressed', async () => {
    const user = userEvent.setup();
    const mockOnChange = vi.fn();
    render(
      <ToggleSwitch
        id="test-toggle"
        label="Enable Feature"
        checked={false}
        onChange={mockOnChange}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Feature/i });
    
    toggle.focus();
    expect(toggle).toHaveFocus();

    await user.keyboard(' ');
    expect(mockOnChange).toHaveBeenCalledWith(true);
  });

  it('applies minimum target sizing classes to the label container', () => {
    render(
      <ToggleSwitch
        id="test-toggle"
        label="Enable Feature"
        checked={false}
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Feature/i });
    const label = toggle.closest('label');
    expect(label).toHaveClass('min-h-6', 'min-w-6');
  });

  it('applies minimum target sizing classes when srLabel is enabled', () => {
    render(
      <ToggleSwitch
        id="test-toggle-sr"
        label="Enable Screen Reader Only Feature"
        srLabel={true}
        checked={false}
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enable Screen Reader Only Feature/i });
    const label = toggle.closest('label');
    expect(label).toHaveClass('min-h-6', 'min-w-6', 'items-center', 'justify-center');
  });

  it('anchors the thumb relative to the track element for vertical centering', () => {
    const { container } = render(
      <ToggleSwitch
        id="test-toggle-relative"
        label="Anchor Feature"
        checked={false}
        onChange={() => {}}
      />
    );

    // The track div sibling of the input must have 'relative' so after:absolute positions relative to it
    const track = container.querySelector('.rounded-full');
    expect(track).toHaveClass('relative');
  });

  it('applies disabled cursor and opacity classes when disabled is true', () => {
    render(
      <ToggleSwitch
        id="test-toggle-disabled"
        label="Disabled Feature"
        checked={false}
        disabled={true}
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Disabled Feature/i });
    const label = toggle.closest('label');
    expect(toggle).toBeDisabled();
    expect(label).toHaveClass('cursor-not-allowed', 'opacity-50');
    expect(label).not.toHaveClass('cursor-pointer');
  });

  it('applies pointer cursor and omits disabled classes when disabled is false', () => {
    render(
      <ToggleSwitch
        id="test-toggle-enabled"
        label="Enabled Feature"
        checked={false}
        disabled={false}
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Enabled Feature/i });
    const label = toggle.closest('label');
    expect(toggle).toBeEnabled();
    expect(label).toHaveClass('cursor-pointer');
    expect(label).not.toHaveClass('cursor-not-allowed', 'opacity-50');
  });

  it('applies disabled cursor and opacity classes when aria-disabled is true', () => {
    const { rerender } = render(
      <ToggleSwitch
        id="test-toggle-aria-disabled"
        label="Aria Disabled Feature"
        checked={false}
        aria-disabled="true"
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Aria Disabled Feature/i });
    const label = toggle.closest('label');
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(label).toHaveClass('cursor-not-allowed', 'opacity-50');
    expect(label).not.toHaveClass('cursor-pointer');

    rerender(
      <ToggleSwitch
        id="test-toggle-aria-disabled"
        label="Aria Disabled Feature"
        checked={false}
        aria-disabled="false"
        onChange={() => {}}
      />
    );

    expect(label).toHaveClass('cursor-pointer');
    expect(label).not.toHaveClass('cursor-not-allowed', 'opacity-50');
  });

  it('preserves target sizing and applies disabled classes when srLabel and disabled are true', () => {
    render(
      <ToggleSwitch
        id="test-toggle-sr-disabled"
        label="Disabled Screen Reader Feature"
        srLabel={true}
        disabled={true}
        checked={false}
        onChange={() => {}}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Disabled Screen Reader Feature/i });
    const label = toggle.closest('label');
    expect(toggle).toBeDisabled();
    expect(label).toHaveClass('min-h-6', 'min-w-6', 'items-center', 'justify-center', 'cursor-not-allowed', 'opacity-50');
    expect(label).not.toHaveClass('cursor-pointer');
  });

  it('suppresses click changes when disabled is true', async () => {
    const user = userEvent.setup();
    const mockOnChange = vi.fn();
    render(
      <ToggleSwitch
        id="test-toggle-disabled-click"
        label="Locked Feature"
        checked={false}
        disabled={true}
        onChange={mockOnChange}
      />
    );

    const toggle = screen.getByRole('switch', { name: /Locked Feature/i });
    await user.click(toggle);
    expect(mockOnChange).not.toHaveBeenCalled();
  });
});
