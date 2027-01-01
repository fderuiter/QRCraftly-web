/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import { QRTypePage } from '@/components/QRTypePage';
import { LazyPaymentInput } from '@/components/inputs/LazyPaymentInput';
import { paymentInputRuntime } from '@/components/inputs/paymentRuntime';
import { QRType } from '@/packages/core/types';
import { copy } from '@/data/copy/payment-qr-code';

/**
 * Payment QR Code Page Component
 */
export default function Page() {
  return (
    <QRTypePage
      type={QRType.PAYMENT}
      inputComponent={LazyPaymentInput}
      inputRuntime={paymentInputRuntime}
      title="Payment QR Code"
      toolId="payment-qr-code"
      copy={copy}
    />
  );
}
