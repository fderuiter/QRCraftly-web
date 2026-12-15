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

import { CryptoNetwork } from './types';
import { UPI_NAME_MAX_LENGTH } from './upi';

/**
 * Capability and field metadata descriptor for a payment network.
 * Shared as the single source of truth between `PaymentInput` and `constructPaymentString` / `hydratePaymentData`.
 */
export interface PaymentNetworkCapability {
  /** Whether the network is a cryptocurrency with built-in address checksum validation. */
  isCrypto: boolean;
  /** Whether the network stores its primary account identifier in `data.iban` instead of `data.address`. */
  usesIban: boolean;
  /** Label for the primary address / account / handle input. */
  addressLabel: string;
  /** Placeholder for the primary address / account / handle input. */
  addressPlaceholder: string;
  /** Maximum length for the primary address / account / handle input. */
  addressMaxLength: number;
  /** Whether the network supports an amount parameter. */
  supportsAmount: boolean;
  /** Label for the amount input when supported. */
  amountLabel?: string;
  /** Whether the network serializes `data.label` into its payload. */
  supportsLabel: boolean;
  /** Label for the note/label input when supported. */
  labelFieldLabel?: string;
  /** Placeholder for the note/label input when supported. */
  labelPlaceholder?: string;
  /** Maximum length for the note/label input when supported. */
  labelMaxLength?: number;
  /** Whether the network supports a beneficiary/payee name field. */
  supportsName: boolean;
  /** Whether the beneficiary/payee name is required to construct a payload. */
  nameRequired?: boolean;
  /** Label for the beneficiary/payee name input when supported. */
  nameLabel?: string;
  /** Maximum length for the beneficiary/payee name input when supported. */
  nameMaxLength?: number;
  /** Whether the network supports a BIC / SWIFT code (SEPA). */
  supportsBic: boolean;
  /** Whether the network supports an EPC SEPA Purpose code (line 9, AT-44). */
  supportsPurpose: boolean;
  /** Whether the network supports an EPC SEPA Remittance Reference (line 10, AT-05). */
  supportsRemittanceReference: boolean;
  /** Whether the network supports a Venmo `txn` (`pay` / `charge`) selector. */
  supportsVenmoTxn: boolean;
}

const DEFAULT_CRYPTO_CAPABILITY: Omit<PaymentNetworkCapability, 'supportsLabel'> = {
  isCrypto: true,
  usesIban: false,
  addressLabel: 'Receiver Address',
  addressPlaceholder: 'Wallet Address',
  addressMaxLength: 128,
  supportsAmount: true,
  amountLabel: 'Amount',
  labelFieldLabel: 'Label / Note',
  labelPlaceholder: 'e.g. Donation',
  labelMaxLength: 200,
  supportsName: false,
  supportsBic: false,
  supportsPurpose: false,
  supportsRemittanceReference: false,
  supportsVenmoTxn: false,
};

/**
 * Single-source-of-truth capability map for all supported payment networks.
 */
export const PAYMENT_NETWORK_CAPABILITIES: Readonly<Record<CryptoNetwork, PaymentNetworkCapability>> = {
  [CryptoNetwork.BITCOIN]: {
    ...DEFAULT_CRYPTO_CAPABILITY,
    supportsLabel: true,
  },
  [CryptoNetwork.ETHEREUM]: {
    ...DEFAULT_CRYPTO_CAPABILITY,
    supportsLabel: false,
  },
  [CryptoNetwork.SOLANA]: {
    ...DEFAULT_CRYPTO_CAPABILITY,
    supportsLabel: true,
  },
  [CryptoNetwork.LITECOIN]: {
    ...DEFAULT_CRYPTO_CAPABILITY,
    supportsLabel: true,
  },
  [CryptoNetwork.EPC_SEPA]: {
    isCrypto: false,
    usesIban: true,
    addressLabel: 'IBAN',
    addressPlaceholder: 'e.g. DE89370400440532013000',
    // An IBAN has at most 34 characters; allow the spaces of its printed four-character groups.
    addressMaxLength: 42,
    supportsAmount: true,
    amountLabel: 'Amount (EUR)',
    supportsLabel: true,
    labelFieldLabel: 'Remittance Information / Note',
    labelPlaceholder: 'e.g. Invoice 123',
    labelMaxLength: 140,
    supportsName: true,
    nameRequired: true,
    nameLabel: 'Beneficiary Name',
    nameMaxLength: 70,
    supportsBic: true,
    supportsPurpose: true,
    supportsRemittanceReference: true,
    supportsVenmoTxn: false,
  },
  [CryptoNetwork.UPI]: {
    isCrypto: false,
    usesIban: false,
    addressLabel: 'UPI ID',
    addressPlaceholder: 'e.g. jane@okaxis',
    addressMaxLength: 128,
    supportsAmount: true,
    amountLabel: 'Amount (INR)',
    supportsLabel: true,
    labelFieldLabel: 'Label / Note',
    labelPlaceholder: 'e.g. Donation',
    labelMaxLength: 200,
    supportsName: true,
    nameRequired: true,
    nameLabel: 'Payee Name',
    nameMaxLength: UPI_NAME_MAX_LENGTH,
    supportsBic: false,
    supportsPurpose: false,
    supportsRemittanceReference: false,
    supportsVenmoTxn: false,
  },
  [CryptoNetwork.PAYPAL]: {
    isCrypto: false,
    usesIban: false,
    addressLabel: 'PayPal Handle / Username',
    addressPlaceholder: 'e.g. username or paypal.me/username',
    addressMaxLength: 128,
    supportsAmount: true,
    amountLabel: 'Amount',
    supportsLabel: false,
    supportsName: false,
    supportsBic: false,
    supportsPurpose: false,
    supportsRemittanceReference: false,
    supportsVenmoTxn: false,
  },
  [CryptoNetwork.VENMO]: {
    isCrypto: false,
    usesIban: false,
    addressLabel: 'Venmo Username',
    addressPlaceholder: 'e.g. @username',
    addressMaxLength: 128,
    supportsAmount: true,
    amountLabel: 'Amount',
    supportsLabel: true,
    labelFieldLabel: 'Label / Note',
    labelPlaceholder: 'e.g. Donation',
    labelMaxLength: 200,
    supportsName: false,
    supportsBic: false,
    supportsPurpose: false,
    supportsRemittanceReference: false,
    supportsVenmoTxn: true,
  },
  [CryptoNetwork.CASH_APP]: {
    isCrypto: false,
    usesIban: false,
    addressLabel: 'Cashtag / Handle',
    addressPlaceholder: 'e.g. $username',
    addressMaxLength: 128,
    supportsAmount: true,
    amountLabel: 'Amount',
    supportsLabel: false,
    supportsName: false,
    supportsBic: false,
    supportsPurpose: false,
    supportsRemittanceReference: false,
    supportsVenmoTxn: false,
  },
  [CryptoNetwork.CUSTOM]: {
    isCrypto: false,
    usesIban: false,
    addressLabel: 'Receiver Address / URI',
    addressPlaceholder: 'Raw Payment Address or URI',
    addressMaxLength: 128,
    supportsAmount: false,
    supportsLabel: false,
    supportsName: false,
    supportsBic: false,
    supportsPurpose: false,
    supportsRemittanceReference: false,
    supportsVenmoTxn: false,
  },
};
