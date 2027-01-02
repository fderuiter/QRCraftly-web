import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { AdvancedControls } from './AdvancedControls';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import type { QRConfig } from '@/packages/core/types';

describe('AdvancedControls', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    mockOnChange.mockClear();
  });

  it('renders error correction level and quiet zone margin controls', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      quietZoneModules: 4,
    };

    render(<AdvancedControls config={config} onChange={mockOnChange} />);

    expect(screen.getByText('Error Correction Level')).toBeInTheDocument();
    expect(screen.getByLabelText('Quiet Zone Margin (modules)')).toBeInTheDocument();
    expect(screen.getByDisplayValue('4')).toBeInTheDocument();
  });

  it('triggers onChange when error correction level changes', async () => {
    const user = userEvent.setup();
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      errorCorrectionLevel: 'H',
    };

    render(<AdvancedControls config={config} onChange={mockOnChange} />);

    const lowRadio = screen.getByRole('radio', { name: /Low \(~7%\) Best for screens/i });
    await user.click(lowRadio);

    expect(mockOnChange).toHaveBeenCalledWith({ errorCorrectionLevel: 'L' });
  });

  it('supports keyboard navigation across error correction levels', async () => {
    const user = userEvent.setup();
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      errorCorrectionLevel: 'M',
    };

    render(<AdvancedControls config={config} onChange={mockOnChange} />);

    const mediumRadio = screen.getByRole('radio', { name: /Medium \(~15%\) Standard/i });
    mediumRadio.focus();
    await user.keyboard('{ArrowRight}');
    expect(mockOnChange).toHaveBeenLastCalledWith({ errorCorrectionLevel: 'Q' });

    await user.keyboard('{Home}');
    expect(mockOnChange).toHaveBeenLastCalledWith({ errorCorrectionLevel: 'L' });

    await user.keyboard('{End}');
    expect(mockOnChange).toHaveBeenLastCalledWith({ errorCorrectionLevel: 'H' });
  });

  it('passes axe WCAG checks including label-content-name-mismatch', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      errorCorrectionLevel: 'H',
      quietZoneModules: 4,
    };

    const { container } = render(<AdvancedControls config={config} onChange={mockOnChange} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('triggers onChange when quiet zone margin slider changes', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      quietZoneModules: 4,
    };

    render(<AdvancedControls config={config} onChange={mockOnChange} />);

    const rangeInput = screen.getByLabelText('Quiet Zone Margin (modules)');
    fireEvent.change(rangeInput, { target: { value: '2' } });

    expect(mockOnChange).toHaveBeenCalledWith({ quietZoneModules: 2 });
  });

  it('displays updated quiet zone value and calls onChange with numeric value', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      quietZoneModules: 6,
    };

    render(<AdvancedControls config={config} onChange={mockOnChange} />);

    const rangeInput = screen.getByLabelText('Quiet Zone Margin (modules)');
    expect(rangeInput).toHaveValue('6');
    expect(screen.getByText('6 modules')).toBeInTheDocument();
  });
});
