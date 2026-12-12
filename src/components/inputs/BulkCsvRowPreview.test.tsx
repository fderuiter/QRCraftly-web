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

import { render, screen, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { BulkCsvRowPreview } from './BulkCsvRowPreview';
import type { CsvRow } from '@/packages/bulk-csv';

const rows: CsvRow[] = [
  { URL: 'https://example.com/1', Name: 'first', Note: 'a' },
  { URL: 'https://example.com/2', Name: 'second', Note: 'b' },
  { URL: 'https://example.com/3', Name: 'third', Note: 'c' },
  { URL: 'https://example.com/4', Name: 'fourth', Note: 'd' },
];
const rowNumbers = [2, 3, 5, 6];

describe('BulkCsvRowPreview', () => {
  it('shows the first three data rows under a caption, with the row numbers', () => {
    render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="Name" />);

    const table = screen.getByRole('table');
    expect(within(table).getByRole('caption')).toHaveTextContent('First 3 rows');
    const bodyRows = within(table).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(3);
    expect(within(bodyRows[0]).getByRole('rowheader')).toHaveTextContent('2');
    expect(within(bodyRows[1]).getByRole('rowheader')).toHaveTextContent('3');
    expect(within(bodyRows[2]).getByRole('rowheader')).toHaveTextContent('5');
    expect(screen.queryByText('fourth')).not.toBeInTheDocument();
  });

  it('shows the content and file name values, and labels each column header with its role', () => {
    render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="Name" />);

    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['Row', 'URLContent', 'NameFile name']);
    expect(screen.getByText('https://example.com/1')).toBeInTheDocument();
    expect(screen.getByText('second')).toBeInTheDocument();
    expect(screen.queryByText('Note')).not.toBeInTheDocument();
  });

  it('highlights only the content column with semantic tokens', () => {
    render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="Name" />);

    const [, contentHeader, fileHeader] = screen.getAllByRole('columnheader');
    expect(contentHeader).toHaveClass('bg-accent-soft', 'text-accent-strong');
    expect(fileHeader).not.toHaveClass('bg-accent-soft');

    const contentCell = screen.getByText('https://example.com/1').closest('td');
    const fileCell = screen.getByText('first').closest('td');
    expect(contentCell).toHaveClass('bg-accent-soft');
    expect(fileCell).not.toHaveClass('bg-accent-soft');
  });

  it('truncates long values with an ellipsis class and keeps the full text in a tooltip', () => {
    const long = 'https://example.com/' + 'x'.repeat(200);
    render(<BulkCsvRowPreview rows={[{ URL: long, Name: 'n' }]} rowNumbers={[2]} payloadColumn="URL" filenameColumn="Name" />);

    const cell = screen.getByTitle(long);
    expect(cell).toHaveClass('truncate', 'max-w-xs');
    expect(cell).toHaveTextContent(long);
  });

  it('marks blank values instead of showing an empty cell', () => {
    render(<BulkCsvRowPreview rows={[{ URL: '  ', Name: 'n' }]} rowNumbers={[2]} payloadColumn="URL" filenameColumn="Name" />);
    expect(screen.getByText('blank')).toBeInTheDocument();
  });

  it('shows a column chosen for both roles once, under the content role', () => {
    render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="URL" />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  });

  it('follows the column mapping when it changes', () => {
    const { rerender } = render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="Name" />);
    expect(screen.getByText('first')).toBeInTheDocument();

    rerender(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="Note" filenameColumn="URL" />);
    const headers = screen.getAllByRole('columnheader');
    expect(headers[1]).toHaveClass('bg-accent-soft');
    expect(headers[1]).toHaveTextContent('NoteContent');
    expect(screen.getByText('a')).toBeInTheDocument();
    expect(screen.queryByText('first')).not.toBeInTheDocument();
  });

  it('renders nothing without a content column or rows', () => {
    const { container, rerender } = render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="" filenameColumn="Name" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<BulkCsvRowPreview rows={[]} rowNumbers={[]} payloadColumn="URL" filenameColumn="Name" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows mapped contact columns and file name in contact mode', () => {
    const contactRows: CsvRow[] = [
      { FName: 'Alice', LName: 'Smith', Phone: '555-1234', Email: 'alice@example.com', Org: 'Acme', FileId: 'badge-1' },
    ];
    const contactMapping = {
      firstName: 'FName',
      lastName: 'LName',
      phone: 'Phone',
      email: 'Email',
      organization: 'Org',
    };

    render(
      <BulkCsvRowPreview
        rows={contactRows}
        rowNumbers={[1]}
        contentType="vcard"
        contactMapping={contactMapping}
        filenameColumn="FileId"
      />
    );

    const headers = screen.getAllByRole('columnheader');
    expect(headers[1]).toHaveTextContent('FNameFirst Name');
    expect(headers[2]).toHaveTextContent('LNameLast Name');
    expect(headers[3]).toHaveTextContent('OrgOrganization');
    expect(headers[4]).toHaveTextContent('PhonePhone');
    expect(headers[5]).toHaveTextContent('EmailEmail');
    expect(headers[6]).toHaveTextContent('FileIdFile name');

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Smith')).toBeInTheDocument();
    expect(screen.getByText('badge-1')).toBeInTheDocument();
  });

  it('shows all eleven mapped contact roles including website and postal address fields with no accessibility violations', async () => {
    const fullContactRows: CsvRow[] = [
      {
        FName: 'Jane',
        LName: 'Doe',
        Org: 'Acme',
        Role: 'Architect',
        Phone: '+1-555-0100',
        Email: 'jane@example.com',
        Web: 'https://example.com',
        Street: '100 Market St',
        City: 'San Francisco',
        Zip: '94105',
        Country: 'United States',
        FileId: 'jane-card',
      },
    ];
    const fullMapping = {
      firstName: 'FName',
      lastName: 'LName',
      organization: 'Org',
      title: 'Role',
      phone: 'Phone',
      email: 'Email',
      website: 'Web',
      street: 'Street',
      city: 'City',
      zip: 'Zip',
      country: 'Country',
    };

    const { container } = render(
      <BulkCsvRowPreview
        rows={fullContactRows}
        rowNumbers={[2]}
        contentType="vcard"
        contactMapping={fullMapping}
        filenameColumn="FileId"
      />
    );

    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual([
      'Row',
      'FNameFirst Name',
      'LNameLast Name',
      'OrgOrganization',
      'RoleJob Title',
      'PhonePhone',
      'EmailEmail',
      'WebWebsite',
      'StreetStreet',
      'CityCity',
      'ZipPostal Code',
      'CountryCountry',
      'FileIdFile name',
    ]);
    expect(screen.getByText('https://example.com')).toBeInTheDocument();
    expect(screen.getByText('100 Market St')).toBeInTheDocument();
    expect(screen.getByText('94105')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('exposes the preview table wrapper as a keyboard-focusable scrollable region with no accessibility violations', async () => {
    const { container } = render(<BulkCsvRowPreview rows={rows} rowNumbers={rowNumbers} payloadColumn="URL" filenameColumn="Name" />);
    const region = screen.getByRole('region', { name: 'CSV row preview' });
    expect(region).toHaveAttribute('tabindex', '0');
    region.focus();
    expect(region).toHaveFocus();
    expect(await axe(container)).toHaveNoViolations();
  });
});
