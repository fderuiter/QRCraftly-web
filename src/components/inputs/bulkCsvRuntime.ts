import { QRType } from '@/packages/core/types';
import { BulkCsvContract } from '@/packages/qr-payload/bulkCsv';
import type { InputRuntime } from './inputRuntimes';

/** Payload contract and form validator for the Bulk CSV generator. */
export const bulkCsvInputRuntime: InputRuntime<typeof QRType.BULK_CSV> = {
  type: QRType.BULK_CSV,
  contract: BulkCsvContract,
  validate: () => null,
};
