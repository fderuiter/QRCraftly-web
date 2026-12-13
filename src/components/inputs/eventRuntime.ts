import { QRType } from '@/packages/core/types';
import type { EventData } from '@/packages/qr-payload/core';
import { EventContract, hasChronologicalViolation } from '@/packages/qr-payload/event';
import type { InputRuntime } from './inputRuntimes';

/** Refuses inverted event timestamps where the end time precedes the start time. */
const validateEvent = (event: EventData): string | null => {
  return hasChronologicalViolation(event.startDate, event.endDate) ? 'EVENT_CHRONOLOGICAL_VIOLATION' : null;
};

/** Payload contract and form validator for the Event generator. */
export const eventInputRuntime: InputRuntime<typeof QRType.EVENT> = {
  type: QRType.EVENT,
  contract: EventContract,
  validate: validateEvent,
};
