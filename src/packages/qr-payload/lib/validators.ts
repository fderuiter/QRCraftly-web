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

import type { QRConfig } from '@/packages/core/types';
import { validateConfigBase, sanitizeConfig } from './baseValidation';
import { validatePayload } from './registry';

export { sanitizeConfig };

/**
 * Performs full-scale validation on a complete QR configuration profile.
 *
 * @param config - The QR code generation configuration profile.
 * @returns An array of security or structure violations.
 */
export function validateConfig(config: QRConfig): string[] {
  const violations = validateConfigBase(config);

  if (config.value) {
    const payloadViolations = validatePayload(config.value, config.type);
    violations.push(...payloadViolations);
  }

  return Array.from(new Set(violations));
}
