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

// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from '../../../../tests/utils/axe';
import { ReceiveTelemetry } from './ReceiveTelemetry';

describe('ReceiveTelemetry', () => {
  it('announces compilation status politely and hides the decorative Cpu icon from assistive tech', async () => {
    const { container } = render(
      <ReceiveTelemetry
        compilationStatus="Verifying file integrity…"
        bcurProgress={null}
        bcurDone={false}
        announced={null}
        complete={false}
        fountainStats={null}
      />,
    );

    const status = screen.getByTestId('compilation-status');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('Verifying file integrity…');

    const icon = status.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps compilation-status and bcur-progress live regions mounted on initial load and updates text in place', async () => {
    const { container, rerender } = render(
      <ReceiveTelemetry
        compilationStatus={null}
        bcurProgress={null}
        bcurDone={false}
        announced={null}
        complete={false}
        fountainStats={null}
      />,
    );

    const compilationNode = screen.getByTestId('compilation-status');
    const bcurNode = screen.getByTestId('bcur-progress');
    expect(compilationNode).toHaveAttribute('role', 'status');
    expect(compilationNode).toHaveAttribute('aria-live', 'polite');
    expect(compilationNode).toBeEmptyDOMElement();
    expect(bcurNode).toHaveAttribute('role', 'status');
    expect(bcurNode).toHaveAttribute('aria-live', 'polite');
    expect(bcurNode).toBeEmptyDOMElement();

    rerender(
      <ReceiveTelemetry
        compilationStatus="Verifying checksum…"
        bcurProgress={{ received: 3, total: 8 }}
        bcurDone={false}
        announced={null}
        complete={false}
        fountainStats={null}
      />,
    );

    expect(screen.getByTestId('compilation-status')).toBe(compilationNode);
    expect(compilationNode).toHaveTextContent('Verifying checksum…');
    expect(screen.getByTestId('bcur-progress')).toBe(bcurNode);
    expect(bcurNode).toHaveTextContent('Reading a wallet-style (BC-UR) stream: 3 of 8 parts seen.');
    expect(await axe(container)).toHaveNoViolations();
  });
});
