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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { paintTransferFrame } from './paintTransferFrame';

function makeTrackedCanvas() {
  let width = 0;
  let height = 0;
  let widthWrites = 0;
  let heightWrites = 0;

  const ctx = {
    fillStyle: '',
    fillRect: vi.fn(),
    setTransform: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
  };

  const canvas = {
    get width() {
      return width;
    },
    set width(value: number) {
      widthWrites += 1;
      width = value;
    },
    get height() {
      return height;
    },
    set height(value: number) {
      heightWrites += 1;
      height = value;
    },
    getContext: vi.fn(() => ctx),
  };

  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    ctx,
    counts: () => ({ widthWrites, heightWrites, width, height }),
  };
}

const sampleFrame = {
  size: 21,
  data: Uint8Array.from({ length: 21 * 21 }, (_, i) => (i % 2 === 0 ? 1 : 0)),
};

describe('paintTransferFrame', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes canvas dimensions on initial paint, skips writes on steady-state frames, and resizes on DPR change', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    const { canvas, ctx, counts } = makeTrackedCanvas();

    // Initial paint allocates the backing store at 512 * DPR.
    paintTransferFrame(canvas, sampleFrame);
    expect(counts()).toEqual({ widthWrites: 1, heightWrites: 1, width: 1024, height: 1024 });
    expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.scale).not.toHaveBeenCalled();
    expect(ctx.restore).not.toHaveBeenCalled();

    // Steady-state frames at the same DPR must not rewrite canvas.width or canvas.height.
    for (let i = 0; i < 10; i++) {
      paintTransferFrame(canvas, sampleFrame);
    }
    expect(counts()).toEqual({ widthWrites: 1, heightWrites: 1, width: 1024, height: 1024 });
    expect(ctx.setTransform).toHaveBeenCalledTimes(11);

    // DPR change triggers one resize and updates the transform.
    vi.stubGlobal('window', { devicePixelRatio: 3 });
    paintTransferFrame(canvas, sampleFrame);
    expect(counts()).toEqual({ widthWrites: 2, heightWrites: 2, width: 1536, height: 1536 });
    expect(ctx.setTransform).toHaveBeenLastCalledWith(3, 0, 0, 3, 0, 0);

    // Subsequent frames at the new DPR perform zero dimension writes.
    paintTransferFrame(canvas, sampleFrame);
    expect(counts()).toEqual({ widthWrites: 2, heightWrites: 2, width: 1536, height: 1536 });
  });

  it('defaults pixelRatio to 1 when devicePixelRatio is 0', () => {
    vi.stubGlobal('window', { devicePixelRatio: 0 });
    const { canvas, ctx, counts } = makeTrackedCanvas();

    paintTransferFrame(canvas, sampleFrame);
    expect(counts()).toEqual({ widthWrites: 1, heightWrites: 1, width: 512, height: 512 });
    expect(ctx.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0);
  });
});
