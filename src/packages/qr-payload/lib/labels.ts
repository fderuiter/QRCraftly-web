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

import { QRType } from '@/packages/core/types';
import { QR_GENERATORS } from './registry';
import { PAYLOAD_DESCRIBERS } from './typeLabels';

export { getQrTypeLabel } from './typeLabels';

function describePayload<K extends QRType>(type: K, value: string): string {
  const data = QR_GENERATORS[type].hydrate(value);
  if (!data) return value;
  return PAYLOAD_DESCRIBERS[type](data);
}

/** A short plain-text description of a payload, such as the network name of a Wi-Fi code. */
export function getQrTypeDescription(type: QRType, value: string): string {
  if (!value) return '';
  if (!Object.prototype.hasOwnProperty.call(QR_GENERATORS, type)) return value;
  try {
    return describePayload(type, value);
  } catch {
    return value;
  }
}
