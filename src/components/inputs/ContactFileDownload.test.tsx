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

import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VCardData } from '@/packages/qr-payload';
import { ContactFileDownload } from './ContactFileDownload';

const triggerFileDownload = vi.hoisted(() => vi.fn());
const prepareContactFileSpy = vi.hoisted(() => vi.fn());

vi.mock('@/utils/downloadManager', () => ({
  triggerFileDownload,
}));

vi.mock('@/packages/qr-payload/vcard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/qr-payload/vcard')>();
  return {
    ...actual,
    prepareContactFile: (...args: Parameters<typeof actual.prepareContactFile>) => {
      prepareContactFileSpy(...args);
      return actual.prepareContactFile(...args);
    },
  };
});

const blankContact = (overrides: Partial<VCardData> = {}): VCardData => ({
  version: '3.0',
  firstName: '',
  lastName: '',
  organization: '',
  title: '',
  phone: '',
  email: '',
  website: '',
  street: '',
  city: '',
  state: '',
  zip: '',
  country: '',
  ...overrides,
});

describe('ContactFileDownload', () => {
  beforeEach(() => {
    triggerFileDownload.mockReset();
    prepareContactFileSpy.mockReset();
  });

  it('defers vCard export helpers on empty mount and loads them on download click', async () => {
    render(<ContactFileDownload contact={blankContact()} importPending={false} />);

    expect(prepareContactFileSpy).not.toHaveBeenCalled();
    expect(triggerFileDownload).not.toHaveBeenCalled();
    expect(screen.queryByText(/Preview vCard/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download contact file (.vcf)' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Enter a first name, last name, or organization/i);
    expect(prepareContactFileSpy).toHaveBeenCalledTimes(1);
    expect(triggerFileDownload).not.toHaveBeenCalled();
  });

  it('loads preview lazily when contact fields are populated and triggers download on click', async () => {
    render(<ContactFileDownload contact={blankContact({ firstName: 'Jane', lastName: 'Doe' })} importPending={false} />);

    expect(await screen.findByText('Preview vCard 3.0')).toBeInTheDocument();
    expect(prepareContactFileSpy).toHaveBeenCalled();
    expect(triggerFileDownload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Download contact file (.vcf)' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Contact file download started.');
    expect(triggerFileDownload).toHaveBeenCalledTimes(1);
    const [bytes, filename, mime] = triggerFileDownload.mock.calls[0];
    expect(new TextDecoder().decode(bytes)).toContain('FN:Jane Doe');
    expect(filename).toBe('Jane Doe.vcf');
    expect(mime).toBe('text/vcard;charset=utf-8');
  });
});
