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

import { SocialFormat } from '@/packages/core/types';

/**
 * Standard high-resolution dimensions for each social media format.
 * Width × Height in pixels (portrait-first for Story/Portrait).
 */
export const SOCIAL_DIMENSIONS: Record<SocialFormat, { width: number; height: number }> = {
  [SocialFormat.SQUARE_1_1]: { width: 1080, height: 1080 },
  [SocialFormat.PORTRAIT_4_5]: { width: 1080, height: 1350 },
  [SocialFormat.STORY_9_16]: { width: 1080, height: 1920 },
};
