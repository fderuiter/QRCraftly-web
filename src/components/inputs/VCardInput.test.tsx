/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

import { useState } from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { VCardInput } from './VCardInput';
import type { VCardData } from '@/packages/qr-payload';

const blankCard = (overrides: Partial<VCardData> = {}): VCardData => ({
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
  x: '',
  linkedin: '',
  instagram: '',
  facebook: '',
  github: '',
  ...overrides,
});

const NOT_ON_GITHUB = /not on github\.com/i;

/** Holds the card in state, the way the form does, so typed values reach the field. */
const StatefulVCardInput = ({ initial }: { initial: VCardData }) => {
  const [data, setData] = useState(initial);
  return <VCardInput data={data} onChange={(updates) => setData((prev) => ({ ...prev, ...updates }))} />;
};

describe('VCardInput social profile fields (#1470)', () => {
  it('shows an optional text field for each social network in vCard 3.0', () => {
    render(<VCardInput data={blankCard()} onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: /^X\b/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^LinkedIn\b/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^Instagram\b/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^Facebook\b/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^GitHub\b/ })).toBeInTheDocument();
  });

  it('reports a typed handle through onChange for its own field', () => {
    const onChange = vi.fn();
    render(<VCardInput data={blankCard()} onChange={onChange} />);
    fireEvent.change(screen.getByRole('textbox', { name: /^GitHub\b/ }), { target: { value: '@jane' } });
    expect(onChange).toHaveBeenLastCalledWith({ github: '@jane' });
  });

  it('does not show a profile link error while the user is still typing', () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    const github = screen.getByRole('textbox', { name: /^GitHub\b/ });
    fireEvent.change(github, { target: { value: 'https://example.com/jane' } });
    expect(screen.queryByText(NOT_ON_GITHUB)).not.toBeInTheDocument();
    expect(github).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows the profile link error after the field loses focus', () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    const github = screen.getByRole('textbox', { name: /^GitHub\b/ });
    fireEvent.change(github, { target: { value: 'https://example.com/jane' } });
    fireEvent.blur(github);
    expect(screen.getByText(NOT_ON_GITHUB)).toBeInTheDocument();
    expect(github).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows no error on blur for a valid handle or a blank field', () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    const github = screen.getByRole('textbox', { name: /^GitHub\b/ });
    const linkedin = screen.getByRole('textbox', { name: /^LinkedIn\b/ });
    fireEvent.change(github, { target: { value: '@jane' } });
    fireEvent.blur(github);
    fireEvent.blur(linkedin);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a dangerous-scheme error for an X field only after blur', () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    const x = screen.getByRole('textbox', { name: /^X\b/ });
    fireEvent.change(x, { target: { value: 'javascript:alert(1)' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.blur(x);
    expect(screen.getByRole('alert')).toHaveTextContent(/unsafe url scheme/i);
  });

  it('leaves the social fields out in MECard mode and says why', () => {
    render(<VCardInput data={blankCard({ version: 'mecard' })} onChange={vi.fn()} />);
    expect(screen.queryByRole('textbox', { name: /^X\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^LinkedIn\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Instagram\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Facebook\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^GitHub\b/ })).not.toBeInTheDocument();
    expect(screen.getByText(/vCard formats only/i)).toBeInTheDocument();
  });

  it('renders profile photo input and expectation hint in vCard 3.0 mode, and hides it in MECard mode', () => {
    const { rerender } = render(<VCardInput data={blankCard({ version: '3.0' })} onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: /Profile Photo URL/i })).toBeInTheDocument();
    expect(screen.getByText(/Some phones don't load linked photos/i)).toBeInTheDocument();

    rerender(<VCardInput data={blankCard({ version: 'mecard' })} onChange={vi.fn()} />);
    expect(screen.queryByRole('textbox', { name: /Profile Photo URL/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Some phones don't load linked photos/i)).not.toBeInTheDocument();
  });

  it('passes the axe check in vCard 3.0 with blank and filled social fields', async () => {
    const blank = render(<VCardInput data={blankCard()} onChange={vi.fn()} />);
    expect((await axe(blank.container)).violations).toEqual([]);
    blank.unmount();

    const filled = render(
      <VCardInput data={blankCard({ x: 'jane', github: 'https://example.com/jane' })} onChange={vi.fn()} />,
    );
    expect((await axe(filled.container)).violations).toEqual([]);
  });

  it('passes the axe check in MECard mode', async () => {
    const { container } = render(<VCardInput data={blankCard({ version: 'mecard' })} onChange={vi.fn()} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

const CARD = ['BEGIN:VCARD', 'VERSION:3.0', 'N:Doe;Jane;;;', 'EMAIL:jane@example.com', 'TEL:+1 555 0100', 'END:VCARD', ''].join('\r\n');
const vcf = (text: string, name = 'jane.vcf') => new File([text], name, { type: 'text/vcard' });

/** A .vcf file whose text() waits until the test settles it (#1705). */
const pendingVcf = (text: string, name: string) => {
  let settle!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    settle = resolve;
  });
  const file = vcf(text, name);
  const read = vi.fn(() => pending);
  file.text = read;
  return { file, read, settle: () => settle(text) };
};

describe('VCardInput contact file import (#1558)', () => {
  it('fills the form from a chosen .vcf file, keeps the card format and clears social profiles the file lacks', async () => {
    const onChange = vi.fn();
    render(<VCardInput data={blankCard({ version: '4.0', github: 'old-handle' })} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Contact card file (.vcf)'), { target: { files: [vcf(CARD)] } });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const update = onChange.mock.calls[0][0];
    expect(update).toMatchObject({ firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: '+1 555 0100', github: '' });
    expect(update).not.toHaveProperty('version');
    expect(screen.getByRole('status')).toHaveTextContent('Filled in from jane.vcf.');
  });

  it('fills the form from a dropped file', async () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    fireEvent.drop(screen.getByTestId('vcard-drop-zone'), { dataTransfer: { files: [vcf(CARD)], types: ['Files'] } });
    await waitFor(() => expect(screen.getByRole('textbox', { name: /First Name/ })).toHaveValue('Jane'));
    expect(screen.getByRole('textbox', { name: /Email/ })).toHaveValue('jane@example.com');
  });

  it('opens the file picker from a real button', () => {
    render(<VCardInput data={blankCard()} onChange={vi.fn()} />);
    const input = screen.getByLabelText<HTMLInputElement>('Contact card file (.vcf)');
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Choose a .vcf file' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute('tabindex', '-1');
  });

  it.each([
    ['a file that is not a contact card', vcf('just some notes', 'notes.txt'), /not a contact card/],
    ['a card with no details', vcf('BEGIN:VCARD\nVERSION:3.0\nEND:VCARD'), /no name, phone, email or address/],
    ['a file over 1 MB', vcf('x'.repeat(1024 * 1024 + 1), 'huge.vcf'), /larger than 1 MB/],
  ])('shows an alert and changes nothing for %s', async (_name, file, message) => {
    const onChange = vi.fn();
    render(<VCardInput data={blankCard()} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Contact card file (.vcf)'), { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clears the alert after a good file', async () => {
    render(<StatefulVCardInput initial={blankCard()} />);
    const input = screen.getByLabelText('Contact card file (.vcf)');
    fireEvent.change(input, { target: { files: [vcf('nope', 'nope.vcf')] } });
    await screen.findByRole('alert');
    fireEvent.change(input, { target: { files: [vcf(CARD)] } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('passes the axe check with an import error showing', async () => {
    const { container } = render(<VCardInput data={blankCard()} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Contact card file (.vcf)'), { target: { files: [vcf('nope', 'nope.vcf')] } });
    await screen.findByRole('alert');
    expect(await axe(container)).toHaveNoViolations();
  });
  it('drops a pending contact file when the person types in the form first (#1705)', async () => {
    const onChange = vi.fn();
    render(<VCardInput data={blankCard()} onChange={onChange} />);
    const pending = pendingVcf(CARD, 'jane.vcf');

    fireEvent.change(screen.getByLabelText('Contact card file (.vcf)'), { target: { files: [pending.file] } });
    await waitFor(() => expect(pending.read).toHaveBeenCalled());
    fireEvent.change(screen.getByRole('textbox', { name: /First Name/i }), { target: { value: 'Typed' } });

    pending.settle();
    for (let i = 0; i < 5; i++) {
      await act(async () => {});
    }

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ firstName: 'Typed' });
    expect(onChange.mock.calls.some(([updates]) => updates.firstName === 'Jane')).toBe(false);
  });
});

describe('VCardInput address state/province field', () => {
  it('renders a text input field for state or province with correct attributes', () => {
    render(<VCardInput data={blankCard()} onChange={vi.fn()} />);
    const stateInput = screen.getByLabelText(/State or Province/i);
    expect(stateInput).toBeInTheDocument();
    expect(stateInput).toHaveAttribute('id', 'vcard-state');
    expect(stateInput).toHaveAttribute('name', 'state');
    expect(stateInput).toHaveAttribute('autocomplete', 'address-level1');
    expect(stateInput).toHaveAttribute('maxlength', '100');
  });

  it('updates state field when user types into the input', () => {
    const onChange = vi.fn();
    render(<VCardInput data={blankCard()} onChange={onChange} />);
    const stateInput = screen.getByLabelText(/State or Province/i);
    fireEvent.change(stateInput, { target: { value: 'California' } });
    expect(onChange).toHaveBeenCalledWith({ state: 'California' });
  });

  it('shows an error when state contains dangerous control or zero-width characters', () => {
    render(<VCardInput data={blankCard({ state: 'CA\u0000' })} onChange={vi.fn()} />);
    const stateInput = screen.getByLabelText(/State or Province/i);
    expect(stateInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Contains invalid control or zero-width characters.')).toBeInTheDocument();
  });

  it('populates state when importing a contact file containing a region', async () => {
    const onChange = vi.fn();
    const vcfWithState = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Smith;Jane;;;',
      'FN:Jane Smith',
      'ADR:;;100 Market St;San Francisco;CA;94105;USA',
      'END:VCARD',
    ].join('\r\n');

    render(<VCardInput data={blankCard()} onChange={onChange} />);
    const input = screen.getByLabelText('Contact card file (.vcf)');
    fireEvent.change(input, {
      target: {
        files: [new File([vcfWithState], 'jane.vcf', { type: 'text/vcard' })],
      },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        street: '100 Market St',
        city: 'San Francisco',
        state: 'CA',
        zip: '94105',
        country: 'USA',
      })
    );
  });
});

describe('VCardInput typed phone fields and note', () => {
  it('renders Work Phone, Home Phone, Fax, and Note inputs with expected attributes', () => {
    render(<VCardInput data={blankCard()} onChange={vi.fn()} />);

    const workPhone = screen.getByLabelText('Work Phone');
    const homePhone = screen.getByLabelText('Home Phone');
    const fax = screen.getByLabelText('Fax');
    const note = screen.getByLabelText('Note');

    expect(workPhone).toHaveAttribute('type', 'tel');
    expect(workPhone).toHaveAttribute('maxlength', '20');
    expect(homePhone).toHaveAttribute('type', 'tel');
    expect(homePhone).toHaveAttribute('maxlength', '20');
    expect(fax).toHaveAttribute('type', 'tel');
    expect(fax).toHaveAttribute('maxlength', '20');
    expect(note.tagName).toBe('TEXTAREA');
    expect(note).toHaveAttribute('maxlength', '500');
    expect(screen.getByText('0 / 500')).toBeInTheDocument();
  });

  it('shows inline control-character errors on typed phones and note while allowing multi-line notes', () => {
    const { rerender } = render(
      <VCardInput
        data={blankCard({ workPhone: '+1\u0000', note: 'Line 1\nLine 2' })}
        onChange={vi.fn()}
      />
    );
    expect(screen.getByLabelText('Work Phone')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Note')).toHaveAttribute('aria-invalid', 'false');

    rerender(<VCardInput data={blankCard({ note: 'Hidden\u200Bchar' })} onChange={vi.fn()} />);
    expect(screen.getByLabelText('Note')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Contains invalid control or zero-width characters.')).toBeInTheDocument();
  });

  it('shows a muted helper line explaining MECard omits phone type labels only in MECard mode', () => {
    const { rerender } = render(<VCardInput data={blankCard({ version: '3.0' })} onChange={vi.fn()} />);
    expect(screen.queryByText(/MECard omits phone type labels/i)).not.toBeInTheDocument();

    rerender(<VCardInput data={blankCard({ version: 'mecard' })} onChange={vi.fn()} />);
    expect(screen.getByText(/MECard omits phone type labels/i)).toBeInTheDocument();
  });

  it('clears prior workPhone, homePhone, fax, and note values when importing a new .vcf file', async () => {
    const onChange = vi.fn();
    render(
      <VCardInput
        data={blankCard({
          workPhone: '+1-555-1111',
          homePhone: '+1-555-2222',
          fax: '+1-555-3333',
          note: 'Old note',
        })}
        onChange={onChange}
      />
    );
    fireEvent.change(screen.getByLabelText('Contact card file (.vcf)'), { target: { files: [vcf(CARD)] } });
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0]).toMatchObject({
      phone: '+1 555 0100',
      workPhone: '',
      homePhone: '',
      fax: '',
      note: '',
    });
  });
});
