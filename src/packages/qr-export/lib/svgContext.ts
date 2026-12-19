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

import type { SurfaceImageRef } from '@/packages/qr-matrix/canvas';
import { SvgXmlBackend } from './svgXmlBackend';
import { VectorContext } from './vectorContext';

/** An image the SVG context can embed: anything with a `src` URL, such as a loaded logo. */
export type SvgImageRef = SurfaceImageRef;

/**
 * Compatibility facade over {@link VectorContext} backed by {@link SvgXmlBackend}.
 * Produces SVG XML via {@link serialize} without allocating scene buffers.
 */
export class SvgContext extends VectorContext<SvgXmlBackend> {
  constructor(width: number, height: number, title?: string, description?: string) {
    super(width, height, new SvgXmlBackend(width, height, title, description));
  }

  get title(): string | undefined {
    return this._backend.title;
  }

  set title(value: string | undefined) {
    this._backend.title = value;
  }

  get description(): string | undefined {
    return this._backend.description;
  }

  set description(value: string | undefined) {
    this._backend.description = value;
  }

  /** Returns the complete SVG document as a string. */
  serialize(): string {
    return this._backend.serialize();
  }
}
