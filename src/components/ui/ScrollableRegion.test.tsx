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
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { ScrollableRegion } from './ScrollableRegion';

describe('ScrollableRegion', () => {
  it('renders a keyboard-focusable region with aria-label and passes axe', async () => {
    const { container } = render(
      <ScrollableRegion aria-label="Skipped rows" className="max-h-40 overflow-y-auto">
        <ul>
          <li>Row 2: Missing URL</li>
        </ul>
      </ScrollableRegion>
    );

    const region = screen.getByRole('region', { name: 'Skipped rows' });
    expect(region).toHaveAttribute('tabindex', '0');
    region.focus();
    expect(region).toHaveFocus();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports aria-labelledby, ref forwarding, and custom class names', async () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <div>
        <h2 id="table-heading">Print guidance</h2>
        <ScrollableRegion ref={ref} aria-labelledby="table-heading" className="overflow-x-auto" data-testid="print-region">
          <p>Table contents</p>
        </ScrollableRegion>
      </div>
    );

    const region = screen.getByRole('region', { name: 'Print guidance' });
    expect(ref.current).toBe(region);
    expect(region).toHaveAttribute('data-testid', 'print-region');
    expect(region).toHaveAttribute('tabindex', '0');
    expect(await axe(container)).toHaveNoViolations();
  });
});
