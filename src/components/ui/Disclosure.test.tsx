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

import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { Disclosure } from './Disclosure';

describe('Disclosure', () => {
  it('renders native details/summary collapsed by default and passes axe', async () => {
    const { container } = render(
      <Disclosure summary="On-screen text" className="text-sm text-fg-muted">
        <p>Transcript line one.</p>
      </Disclosure>
    );

    const summary = screen.getByText('On-screen text');
    const details = summary.closest('details');
    expect(details).toBeInTheDocument();
    expect(details).not.toHaveAttribute('open');
    expect(summary.tagName).toBe('SUMMARY');
    expect(screen.getByText('Transcript line one.')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('toggles open state on click and passes axe when expanded', async () => {
    const { container } = render(
      <Disclosure summary="What is this?" summaryClassName="font-semibold text-accent">
        <p>Error correction explanation.</p>
      </Disclosure>
    );

    const summary = screen.getByText('What is this?');
    const details = summary.closest('details');
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('forwards ref and native details attributes such as open', async () => {
    const ref = createRef<HTMLDetailsElement>();
    const { container } = render(
      <Disclosure ref={ref} open summary="Recent scans" data-testid="recent-scans">
        <ul>
          <li>Scan 1</li>
        </ul>
      </Disclosure>
    );

    const details = screen.getByTestId('recent-scans');
    expect(ref.current).toBe(details);
    expect(details).toHaveAttribute('open');
    expect(await axe(container)).toHaveNoViolations();
  });
});
