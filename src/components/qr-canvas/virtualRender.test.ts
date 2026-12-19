/**
 * @vitest-environment jsdom
 */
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

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { QRModules } from '@/packages/core/types';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { drawQRInternal } from '@/packages/qr-matrix';
import { scheduleVirtualRender, type RenderedInfo, type VirtualRenderInput } from './virtualRender';

// The module-level drawing is not under test here; the copy only has to exist and be handed on.
vi.mock('@/packages/qr-matrix', () => ({ drawQRInternal: vi.fn() }));

/** The 2D context the off-screen copy draws into; only the calls the copy makes are modelled. */
interface FakeContext {
  clearRect: Mock;
  drawImage: Mock;
  fillRect: Mock;
  getImageData: Mock;
}

/** A capture result the test resolves or rejects by hand. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets the pending promise callbacks of the copy run. */
async function flushPromises(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

const MODULE_COUNT = 21;

const modules: QRModules = {
  size: MODULE_COUNT,
  get: () => false,
};

let context: FakeContext;
let requestIdle: unknown;
let offscreenInstances: FakeOffscreenCanvas[];

/** Stands in for OffscreenCanvas so the copy gets a predictable 2D context in jsdom. */
class FakeOffscreenCanvas {
  private _width: number;
  private _height: number;
  widthWrites = 0;
  heightWrites = 0;

  constructor(width: number, height: number) {
    this._width = width;
    this._height = height;
    offscreenInstances.push(this);
  }

  get width(): number {
    return this._width;
  }

  set width(value: number) {
    this.widthWrites += 1;
    this._width = value;
  }

  get height(): number {
    return this._height;
  }

  set height(value: number) {
    this.heightWrites += 1;
    this._height = value;
  }

  getContext(): FakeContext {
    return context;
  }
}

function makeInput(
  onRendered: (info: RenderedInfo) => void,
  overrides: Partial<VirtualRenderInput> = {}
): VirtualRenderInput {
  return {
    modules,
    config: DEFAULT_CONFIG,
    logoImg: null,
    borderLogoImg: null,
    mazeData: null,
    onRendered,
    ...overrides,
  };
}

function makeSourceCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(drawQRInternal).mockClear();
  offscreenInstances = [];
  context = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    getImageData: vi.fn(),
  };
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  // Without requestIdleCallback the schedule falls back to a 50 ms timeout, which fake timers control.
  requestIdle = Reflect.get(window, 'requestIdleCallback');
  Reflect.deleteProperty(window, 'requestIdleCallback');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (requestIdle !== undefined) Reflect.set(window, 'requestIdleCallback', requestIdle);
  vi.restoreAllMocks();
});

describe('scheduleVirtualRender (#1708)', () => {
  it('does not capture or report when cancelled before the scheduled run', async () => {
    const createImageBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();

    const scheduled = scheduleVirtualRender(makeInput(onRendered));
    scheduled.cancel();
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(createImageBitmap).not.toHaveBeenCalled();
    expect(onRendered).not.toHaveBeenCalled();
  });

  it('closes the bitmap and reports nothing when cancelled while the capture is pending', async () => {
    const capture = deferred<{ close: Mock }>();
    const createImageBitmap = vi.fn(() => capture.promise);
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();

    const scheduled = scheduleVirtualRender(makeInput(onRendered));
    await vi.advanceTimersByTimeAsync(50);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);

    scheduled.cancel();
    const bitmap = { close: vi.fn() };
    capture.resolve(bitmap);
    await flushPromises();

    expect(onRendered).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('reports the bitmap once and leaves it open when not cancelled', async () => {
    const capture = deferred<{ close: Mock }>();
    vi.stubGlobal('createImageBitmap', vi.fn(() => capture.promise));
    const onRendered = vi.fn();

    scheduleVirtualRender(makeInput(onRendered));
    await vi.advanceTimersByTimeAsync(50);
    const bitmap = { close: vi.fn() };
    capture.resolve(bitmap);
    await flushPromises();

    expect(onRendered).toHaveBeenCalledTimes(1);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageBitmap: bitmap });
    expect(bitmap.close).not.toHaveBeenCalled();
  });

  it('reports nothing, and reads no pixels back, when cancelled and the capture then rejects', async () => {
    const capture = deferred<{ close: Mock }>();
    vi.stubGlobal('createImageBitmap', vi.fn(() => capture.promise));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onRendered = vi.fn();

    const scheduled = scheduleVirtualRender(makeInput(onRendered));
    await vi.advanceTimersByTimeAsync(50);
    scheduled.cancel();
    capture.reject(new Error('capture failed'));
    await flushPromises();

    expect(onRendered).not.toHaveBeenCalled();
    expect(context.getImageData).not.toHaveBeenCalled();
  });

  it('reports the pixels as ImageData when createImageBitmap is unavailable', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const imageData = { width: 512, height: 512, data: new Uint8ClampedArray(4) };
    context.getImageData.mockReturnValue(imageData);
    const onRendered = vi.fn();

    scheduleVirtualRender(makeInput(onRendered));
    await vi.advanceTimersByTimeAsync(50);

    expect(onRendered).toHaveBeenCalledTimes(1);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageData: imageData });
  });
});

describe('scheduleVirtualRender flat-mode direct capture and pooling', () => {
  it('skips drawQRInternal and captures sourceCanvas downscaled to virtualSize in flat mode', async () => {
    const capture = deferred<{ close: Mock }>();
    const createImageBitmap = vi.fn(() => capture.promise);
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);

    expect(drawQRInternal).not.toHaveBeenCalled();
    expect(offscreenInstances).toHaveLength(0);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(createImageBitmap).toHaveBeenCalledWith(sourceCanvas, {
      resizeWidth: 512,
      resizeHeight: 512,
    });

    const bitmap = { close: vi.fn() };
    capture.resolve(bitmap);
    await flushPromises();

    expect(onRendered).toHaveBeenCalledTimes(1);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageBitmap: bitmap });
    expect(bitmap.close).not.toHaveBeenCalled();
  });

  it('clamps virtualSize between 512 and 1024 based on module count', async () => {
    const createImageBitmap = vi.fn(() => Promise.resolve({ close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(3072, 3072);

    const mediumModules: QRModules = { size: 65, get: () => false };
    scheduleVirtualRender(makeInput(onRendered, { modules: mediumModules, sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(createImageBitmap).toHaveBeenLastCalledWith(sourceCanvas, {
      resizeWidth: 730,
      resizeHeight: 730,
    });

    const denseModules: QRModules = { size: 120, get: () => false };
    scheduleVirtualRender(makeInput(onRendered, { modules: denseModules, sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(createImageBitmap).toHaveBeenLastCalledWith(sourceCanvas, {
      resizeWidth: 1024,
      resizeHeight: 1024,
    });
  });

  it('closes the bitmap and never invokes onRendered when flat-mode capture is cancelled mid-flight', async () => {
    const capture = deferred<{ close: Mock }>();
    vi.stubGlobal('createImageBitmap', vi.fn(() => capture.promise));
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    const scheduled = scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);
    scheduled.cancel();

    const bitmap = { close: vi.fn() };
    capture.resolve(bitmap);
    await flushPromises();

    expect(onRendered).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(context.drawImage).not.toHaveBeenCalled();
  });

  it('does not fall back or call onRendered when flat-mode capture is cancelled before rejecting', async () => {
    const capture = deferred<{ close: Mock }>();
    vi.stubGlobal('createImageBitmap', vi.fn(() => capture.promise));
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    const scheduled = scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);
    scheduled.cancel();

    capture.reject(new Error('resize unsupported'));
    await flushPromises();

    expect(context.drawImage).not.toHaveBeenCalled();
    expect(context.getImageData).not.toHaveBeenCalled();
    expect(onRendered).not.toHaveBeenCalled();
  });

  it('reports moduleCount without capturing when sourceCanvas has zero dimensions', async () => {
    const createImageBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(0, 0);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);

    expect(createImageBitmap).not.toHaveBeenCalled();
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(drawQRInternal).not.toHaveBeenCalled();
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT });
  });

  it('falls back to pooled canvas drawImage and ImageData when createImageBitmap is missing, preserving transparency', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const transparentPixels = new Uint8ClampedArray(512 * 512 * 4); // alpha = 0 (transparent)
    const imageData = { width: 512, height: 512, data: transparentPixels };
    context.getImageData.mockReturnValue(imageData);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);

    expect(drawQRInternal).not.toHaveBeenCalled();
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(context.drawImage).toHaveBeenCalledWith(sourceCanvas, 0, 0, 512, 512);
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageData: imageData });
    expect(imageData.data[3]).toBe(0);
  });

  it('falls back to pooled canvas when createImageBitmap throws on resize options and returns ImageData if bitmap creation still fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const createImageBitmap = vi.fn(() => {
      throw new TypeError('resizeWidth not supported');
    });
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const transparentPixels = new Uint8ClampedArray(512 * 512 * 4);
    const imageData = { width: 512, height: 512, data: transparentPixels };
    context.getImageData.mockReturnValue(imageData);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);

    expect(drawQRInternal).not.toHaveBeenCalled();
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(context.drawImage).toHaveBeenCalledWith(sourceCanvas, 0, 0, 512, 512);
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageData: imageData });
    expect(imageData.data[3]).toBe(0);
  });

  it('falls back to pooled canvas and un-optioned createImageBitmap when only resize options are rejected', async () => {
    const fallbackBitmap = { close: vi.fn() };
    const createImageBitmap = vi.fn((_source: unknown, options?: ImageBitmapOptions) => {
      if (options && 'resizeWidth' in options) {
        return Promise.reject(new TypeError('resizeWidth unsupported'));
      }
      return Promise.resolve(fallbackBitmap);
    });
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();
    const sourceCanvas = makeSourceCanvas(2048, 2048);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(drawQRInternal).not.toHaveBeenCalled();
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(context.drawImage).toHaveBeenCalledWith(sourceCanvas, 0, 0, 512, 512);
    expect(createImageBitmap).toHaveBeenCalledTimes(2);
    expect(createImageBitmap.mock.calls[1]).toHaveLength(1);
    expect(onRendered).toHaveBeenCalledWith({ moduleCount: MODULE_COUNT, virtualImageBitmap: fallbackBitmap });
  });

  it('reuses a single pooled OffscreenCanvas in template mode and only resizes when virtualSize changes', async () => {
    class IsolatedOffscreenCanvas extends FakeOffscreenCanvas {}
    vi.stubGlobal('OffscreenCanvas', IsolatedOffscreenCanvas);
    const createImageBitmap = vi.fn(() => Promise.resolve({ close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const onRendered = vi.fn();

    // Two renders at the same virtualSize (512)
    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas: null }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas: null }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(drawQRInternal).toHaveBeenCalledTimes(2);
    expect(offscreenInstances).toHaveLength(1);
    expect(offscreenInstances[0].width).toBe(512);
    expect(offscreenInstances[0].height).toBe(512);
    expect(offscreenInstances[0].widthWrites).toBe(0);
    expect(offscreenInstances[0].heightWrites).toBe(0);

    // Third render at a larger virtualSize (730) resizes the pooled canvas without reallocating
    const largerModules: QRModules = { size: 65, get: () => false };
    scheduleVirtualRender(makeInput(onRendered, { modules: largerModules, sourceCanvas: null }));
    await vi.advanceTimersByTimeAsync(50);
    await flushPromises();

    expect(offscreenInstances).toHaveLength(1);
    expect(offscreenInstances[0].width).toBe(730);
    expect(offscreenInstances[0].height).toBe(730);
    expect(offscreenInstances[0].widthWrites).toBe(1);
    expect(offscreenInstances[0].heightWrites).toBe(1);
  });

  it('pools an HTMLCanvasElement when OffscreenCanvas is unavailable', async () => {
    vi.stubGlobal('OffscreenCanvas', undefined);
    vi.stubGlobal('createImageBitmap', undefined);
    const imageData = { width: 512, height: 512, data: new Uint8ClampedArray(4) };
    context.getImageData.mockReturnValue(imageData);

    const createdCanvases: HTMLCanvasElement[] = [];
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName === 'canvas' && el instanceof HTMLCanvasElement) {
        el.getContext = vi.fn(() => context) as unknown as HTMLCanvasElement['getContext'];
        createdCanvases.push(el);
      }
      return el;
    });

    const onRendered = vi.fn();
    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas: null }));
    await vi.advanceTimersByTimeAsync(50);

    scheduleVirtualRender(makeInput(onRendered, { sourceCanvas: null }));
    await vi.advanceTimersByTimeAsync(50);

    expect(createdCanvases).toHaveLength(1);
    expect(createdCanvases[0].width).toBe(512);
    expect(createdCanvases[0].height).toBe(512);
    expect(onRendered).toHaveBeenCalledTimes(2);
  });
});
