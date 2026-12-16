import { QRType } from '@/packages/core/types';
import { CryptoNetwork, type PaymentData } from '@/packages/qr-payload/core';
import { PaymentContract, paymentRefusal, paymentSchemeViolation } from '@/packages/qr-payload/payment';
import type { InputRuntime } from './inputRuntimes';

/** Refuses dangerous or non-allowlisted payment URI schemes, then anything the payment rules refuse. */
const validatePayment = (payment: PaymentData): string | null => {
  const address =
    payment.network === CryptoNetwork.EPC_SEPA
      ? payment.iban !== undefined
        ? payment.iban
        : payment.address || ''
      : payment.address || '';
  const schemeViolation = paymentSchemeViolation(address);
  if (schemeViolation) return schemeViolation;
  return paymentRefusal(payment);
};

/** Payload contract and form validator for the Payment generator. */
export const paymentInputRuntime: InputRuntime<typeof QRType.PAYMENT> = {
  type: QRType.PAYMENT,
  contract: PaymentContract,
  validate: validatePayment,
};
