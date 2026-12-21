/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QRErrorCorrectionLevel } from '@/packages/core/types';
import { loadQrEncoder } from '@/packages/qr-matrix/encoder';
import { axe } from '../../tests/utils/axe';
import { QRSizeCalculator, COMMON_WIDTHS_CM, SAMPLE_CONTENT, SAMPLE_METRICS } from './QRSizeCalculator';

/**
 * Reads the recommended width once the real encoder has measured the content.
 * @returns The width text, such as "10 cm (4 in)".
 */
async function recommendedWidth(): Promise<string> {
  return (await screen.findByTestId('recommended-width')).textContent ?? '';
}

/**
 * Parses the centimetres out of a width such as "10.3 cm (4.1 in)".
 * @param text - The width text.
 * @returns The centimetres.
 */
function centimetres(text: string): number {
  return Number.parseFloat(text);
}

describe('QRSizeCalculator', () => {
  it('matches loadQrEncoder().create() for SAMPLE_CONTENT across all error correction levels', async () => {
    const encoder = await loadQrEncoder();
    for (const level of [
      QRErrorCorrectionLevel.L,
      QRErrorCorrectionLevel.M,
      QRErrorCorrectionLevel.Q,
      QRErrorCorrectionLevel.H,
    ]) {
      const symbol = encoder.create(SAMPLE_CONTENT, { errorCorrectionLevel: level });
      expect(SAMPLE_METRICS[level]).toEqual({
        version: symbol.version,
        moduleCount: symbol.modules.size,
      });
    }
  });

  it('measures the sample link synchronously from precomputed metrics and gives a width with inches', () => {
    render(<QRSizeCalculator />);
    expect(screen.getByTestId('recommended-width').textContent).toMatch(/^\d+(\.\d)? cm \(\d+(\.\d)? in\)$/);
    expect(screen.getByText(/version \d+ code, \d+ squares across/)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(COMMON_WIDTHS_CM.length + 1);
  });

  it('asks for a wider code when the content is longer', async () => {
    render(<QRSizeCalculator />);
    const short = centimetres(await recommendedWidth());
    fireEvent.change(screen.getByLabelText('What the code will hold'), {
      target: { value: `https://example.com/${'long-path-segment/'.repeat(12)}` },
    });
    const long = centimetres(await recommendedWidth());
    expect(long).toBeGreaterThan(short);
  });

  it('asks for a wider code when people stand further away', async () => {
    render(<QRSizeCalculator />);
    const near = centimetres(await recommendedWidth());
    fireEvent.change(screen.getByLabelText('Scan distance'), { target: { value: '500' } });
    expect(centimetres(await recommendedWidth())).toBeGreaterThan(near);
  });

  it('asks for content when the box is empty', async () => {
    render(<QRSizeCalculator />);
    await recommendedWidth();
    fireEvent.change(screen.getByLabelText('What the code will hold'), { target: { value: '' } });
    expect(screen.getByText(/Type or paste what the code will hold/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says when the content is too long for one code', async () => {
    render(<QRSizeCalculator />);
    await recommendedWidth();
    fireEvent.change(screen.getByLabelText('What the code will hold'), { target: { value: 'x'.repeat(4000) } });
    expect(await screen.findByText(/more than one QR code can hold/)).toBeInTheDocument();
  });

  it('wraps the print guidance table in a keyboard-focusable scrollable region with no accessibility violations', async () => {
    const { container } = render(<QRSizeCalculator />);
    await recommendedWidth();
    const region = screen.getByRole('region', { name: 'How far this code scans at common sizes' });
    expect(region).toHaveAttribute('tabindex', '0');
    region.focus();
    expect(region).toHaveFocus();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('switches to reverse sizing mode and computes maximum scan distance or warns when too small', async () => {
    const { container } = render(<QRSizeCalculator />);
    await recommendedWidth();

    fireEvent.click(screen.getByRole('radio', { name: 'From available width' }));
    const maxDistance = await screen.findByTestId('max-scan-distance');
    expect(maxDistance).toHaveTextContent(/\d+ cm \(\d+\.\d ft\)|\d+\.\d m \(\d+\.\d ft\)/);

    // Synchronized exact numeric width input updates slider and output.
    const exactWidth = screen.getByTestId('exact-width-input');
    fireEvent.change(exactWidth, { target: { value: '20' } });
    expect(screen.getByLabelText('Available width')).toHaveValue('20');
    expect(screen.getByTestId('max-scan-distance')).toHaveTextContent(/m \(\d+\.\d ft\)/);

    // Very small width triggers the too-small warning for dense content.
    fireEvent.change(screen.getByLabelText('What the code will hold'), {
      target: { value: `https://example.com/${'segment/'.repeat(25)}` },
    });
    fireEvent.change(exactWidth, { target: { value: '1' } });
    expect(await screen.findByTestId('max-scan-distance')).toHaveTextContent('Too small to print reliably');
    expect(screen.getByTestId('reverse-too-small')).toHaveTextContent(/Increase the width to at least/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('synchronizes the exact numeric distance input with the slider and switches between metric and imperial units', async () => {
    render(<QRSizeCalculator />);
    await recommendedWidth();

    const exactDistance = screen.getByTestId('exact-distance-input');
    fireEvent.change(exactDistance, { target: { value: '250' } });
    expect(screen.getByLabelText('Scan distance')).toHaveValue('250');

    // Toggle to imperial units: recommended width leads with inches and distance input switches to feet.
    fireEvent.click(screen.getByRole('radio', { name: 'Imperial (in / ft)' }));
    expect(screen.getByTestId('recommended-width')).toHaveTextContent(/^\d+(\.\d)? in \(\d+(\.\d)? cm\)$/);
    expect(screen.getByLabelText('Exact distance (ft)')).toBeInTheDocument();
  });

  it('passes content and error correction level to onOpenInGenerator without touching storage or URL', async () => {
    const onOpenInGenerator = vi.fn();
    render(<QRSizeCalculator onOpenInGenerator={onOpenInGenerator} />);
    await recommendedWidth();

    fireEvent.change(screen.getByLabelText('What the code will hold'), {
      target: { value: 'https://qrcraftly.com/sized-handoff' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'High (H)' }));
    fireEvent.click(await screen.findByRole('button', { name: /Open in generator/i }));

    expect(onOpenInGenerator).toHaveBeenCalledTimes(1);
    expect(onOpenInGenerator).toHaveBeenCalledWith('https://qrcraftly.com/sized-handoff', QRErrorCorrectionLevel.H);
  });
});
