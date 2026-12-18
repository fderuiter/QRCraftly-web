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

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from '../../tests/utils/axe';
import { GeneratorModeSwitcher } from './GeneratorModeSwitcher';

describe('GeneratorModeSwitcher', () => {
  it('renders Single QR and Bulk CSV links with proper hrefs', () => {
    render(<GeneratorModeSwitcher currentMode="bulk" />);
    const nav = screen.getByRole('navigation', { name: 'Generator mode' });
    const singleLink = screen.getByRole('link', { name: /Single QR/ });
    const bulkLink = screen.getByRole('link', { name: /Bulk CSV/ });

    expect(nav).toBeInTheDocument();
    expect(singleLink).toHaveAttribute('href', '/');
    expect(bulkLink).toHaveAttribute('href', '/bulk-csv-qr-code');
  });

  it('marks Bulk CSV with aria-current="page" when currentMode is bulk', () => {
    render(<GeneratorModeSwitcher currentMode="bulk" />);
    const singleLink = screen.getByRole('link', { name: /Single QR/ });
    const bulkLink = screen.getByRole('link', { name: /Bulk CSV/ });

    expect(bulkLink).toHaveAttribute('aria-current', 'page');
    expect(singleLink).not.toHaveAttribute('aria-current');
  });

  it('marks Single QR with aria-current="page" when currentMode is single', () => {
    render(<GeneratorModeSwitcher currentMode="single" />);
    const singleLink = screen.getByRole('link', { name: /Single QR/ });
    const bulkLink = screen.getByRole('link', { name: /Bulk CSV/ });

    expect(singleLink).toHaveAttribute('aria-current', 'page');
    expect(bulkLink).not.toHaveAttribute('aria-current');
  });

  it('maintains 44px minimum touch targets on both links', () => {
    render(<GeneratorModeSwitcher currentMode="bulk" />);
    screen.getAllByRole('link').forEach((link) => {
      expect(link.className).toContain('min-h-11');
    });
  });

  it('has no axe accessibility violations', async () => {
    const { container } = render(<GeneratorModeSwitcher currentMode="bulk" />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
