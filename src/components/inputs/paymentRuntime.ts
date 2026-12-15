import { QRType } from '@/packages/core/types';
import { isDangerousUrl } from '@/packages/core/security';
import { CryptoNetwork, type PaymentData } from '@/packages/qr-payload/core';
import { PaymentContract, paymentRefusal } from '@/packages/qr-payload/payment';
import type { InputRuntime } from './inputRuntimes';

/** Refuses a script or data link as the address, then anything the payment rules refuse. */
const validatePayment = (payment: PaymentData): string | null => {
  const address =
    payment.network === CryptoNetwork.EPC_SEPA
      ? payment.iban !== undefined
        ? payment.iban
        : payment.address || ''
      : payment.address || '';
  if (address && isDangerousUrl(address)) return 'URI_INJECTION_VIOLATION';
  return paymentRefusal(payment);
};

/** Payload contract and form validator for the Payment generator. */
export const paymentInputRuntime: InputRuntime<typeof QRType.PAYMENT> = {
  type: QRType.PAYMENT,
  contract: PaymentContract,
  validate: validatePayment,
};
