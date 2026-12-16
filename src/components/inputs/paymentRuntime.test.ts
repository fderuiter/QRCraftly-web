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

import { describe, expect, it } from 'vitest';
import { UNSUPPORTED_SCHEME_PREFIX } from '@/packages/core/security';
import { CryptoNetwork, type PaymentData } from '@/packages/qr-payload/core';
import { paymentInputRuntime } from './paymentRuntime';

const payment = (overrides: Partial<PaymentData>): PaymentData => ({
  network: CryptoNetwork.CUSTOM,
  address: '',
  amount: '',
  label: '',
  ...overrides,
});

describe('paymentInputRuntime.validate', () => {
  it('rejects dangerous and non-allowlisted OS-handler schemes', () => {
    expect(paymentInputRuntime.validate(payment({ address: 'javascript:alert(1)' }))).toBe(
      'URI_INJECTION_VIOLATION',
    );
    expect(paymentInputRuntime.validate(payment({ address: 'smb://files.example.invalid/share' }))).toBe(
      `${UNSUPPORTED_SCHEME_PREFIX}smb`,
    );
    expect(
      paymentInputRuntime.validate(payment({ address: 'ms-word:ofe|u|https://evil.example/doc.docx' })),
    ).toBe(`${UNSUPPORTED_SCHEME_PREFIX}ms-word`);
  });

  it('accepts raw addresses, EPC SEPA payloads, and allowlisted payment URIs', () => {
    expect(
      paymentInputRuntime.validate(payment({ address: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa' })),
    ).toBeNull();
    expect(paymentInputRuntime.validate(payment({ address: 'lightning:lnbc10u1p0test' }))).toBeNull();
    expect(
      paymentInputRuntime.validate(payment({ address: 'payto://iban/DE75512108001245126199' })),
    ).toBeNull();
    expect(
      paymentInputRuntime.validate({
        network: CryptoNetwork.EPC_SEPA,
        address: 'DE89370400440532013000',
        iban: 'DE89370400440532013000',
        name: 'Jane Doe',
        amount: '10.00',
        label: 'Invoice: 123',
      }),
    ).toBeNull();
  });
});
