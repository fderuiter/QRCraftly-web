// Allowed: type-only import of core/types.
import type { QRType } from '@/packages/core/types';
// Breaks the rule: shell component imports the full pledge module.
import { PLEDGE_TAGLINE } from '@/data/pledge';

export const routeType: QRType = 'URL';
export const footer = PLEDGE_TAGLINE;
