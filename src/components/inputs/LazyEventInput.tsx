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

import type { EventData } from '@/packages/qr-payload';
import { createLazyInput, createSkeletonPlaceholder } from './createLazyInput';

const Placeholder = createSkeletonPlaceholder([
  'h-10 w-full rounded-lg',
  'h-10 w-full rounded-lg',
  'h-6 w-32 rounded-lg',
  'h-10 w-full rounded-lg',
  'h-10 w-full rounded-lg',
]);

interface LazyEventInputProps {
  data: EventData;
  onChange: (updates: Partial<EventData>) => void;
}

/**
 * Registry entry for the Event type. Code-splits the EventInput component
 * so every other page keeps its JavaScript budget.
 */
export const LazyEventInput = createLazyInput<LazyEventInputProps>(
  () => import('./EventInput').then((module) => ({ default: module.EventInput })),
  Placeholder,
  'LazyEventInput'
);
