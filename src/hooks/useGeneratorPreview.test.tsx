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
import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRType, type QRConfig } from '@/packages/core/types';
import { getSamplePayload } from '@/packages/qr-payload';
import { QRProvider, useQRStore } from '@/context/QRContext';
import { useGeneratorPreview } from './useGeneratorPreview';

const checkScannability = vi.hoisted(() => vi.fn());
const scannabilityConfigs = vi.hoisted((): Array<{ value: string }> => []);
const mockState = vi.hoisted(() => ({ status: 'fail' as 'idle' | 'fail' }));
vi.mock('./useScannability', () => ({
  useScannability: (_ref: unknown, config: { value: string }) => {
    scannabilityConfigs.push(config);
    return { status: mockState.status, health: { score: 10, warnings: [], criticalWarnings: ['x'] }, checkScannability, workerRecoveryActive: false };
  },
}));

const canvasRef = { current: null };

function renderPreview(config: Partial<QRConfig>) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QRProvider initialConfig={{ ...DEFAULT_CONFIG, ...config }}>{children}</QRProvider>
  );
  return renderHook(() => ({ preview: useGeneratorPreview(canvasRef), store: useQRStore() }), { wrapper });
}

describe('useGeneratorPreview', () => {
  beforeEach(() => {
    checkScannability.mockReset();
    scannabilityConfigs.length = 0;
    mockState.status = 'fail';
  });

  it('passes a real code and its verdict through', () => {
    const { result } = renderPreview({ type: QRType.URL, value: 'https://example.com' });
    const { preview } = result.current;
    expect(preview.effectiveConfig.value).toBe('https://example.com');
    expect(preview.debouncedConfig.value).toBe('https://example.com');
    expect(preview.verdict).toBe('fail');
    expect(preview.noVerdict).toBe(false);
  });

  it('shows the sample with no verdict for an empty form', () => {
    const { result } = renderPreview({ type: QRType.URL, value: '' });
    const { preview } = result.current;
    expect(preview.isEmpty).toBe(true);
    expect(preview.effectiveConfig.value).toBe(getSamplePayload(QRType.URL));
    expect(preview.verdict).toBe('idle');
    expect(preview.health).toBeUndefined();
  });

  it('draws nothing and shows no verdict while a field is refused (#1279)', () => {
    const { result } = renderPreview({ type: QRType.URL, value: 'https://example.com' });
    act(() => result.current.store.setContentRefused(true));
    const { preview } = result.current;
    expect(preview.refused).toBe(true);
    expect(preview.effectiveConfig.value).toBe('');
    expect(preview.verdict).toBe('idle');
  });

  it('gives the scan check the undebounced config', () => {
    renderPreview({ type: QRType.URL, value: 'https://example.com' });
    expect(scannabilityConfigs.at(-1)?.value).toBe('https://example.com');
  });

  it('records the module count and runs one scan check per render', () => {
    const { result } = renderPreview({ type: QRType.URL, value: 'https://example.com' });
    const image: ImageData = { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: 'srgb' };
    act(() => result.current.preview.onRendered({ moduleCount: 29, virtualImageData: image }));
    expect(result.current.preview.moduleCount).toBe(29);
    expect(checkScannability).toHaveBeenCalledTimes(1);
    expect(checkScannability).toHaveBeenCalledWith(image, undefined, 29);
  });

  it('clears a render failure once the preview draws again', () => {
    const { result } = renderPreview({ type: QRType.URL, value: 'https://example.com' });
    act(() => result.current.preview.onRenderFailed('too-long'));
    expect(result.current.preview.previewFailure).toBe('too-long');
    expect(result.current.preview.verdict).toBe('idle');
    act(() => result.current.preview.onRendered({ moduleCount: 21 }));
    expect(result.current.preview.previewFailure).toBeNull();
    expect(checkScannability).not.toHaveBeenCalled();
  });

  it('skips checkScannability and closes a raced bitmap when the form is empty while updating moduleCount and clearing failures', () => {
    const { result } = renderPreview({ type: QRType.VCARD, value: '' });
    const close = vi.fn();
    const bitmap: ImageBitmap = { width: 512, height: 512, close };

    act(() => result.current.preview.onRenderFailed('failed'));
    expect(result.current.preview.previewFailure).toBe('failed');

    act(() => result.current.preview.onRendered({ moduleCount: 33, virtualImageBitmap: bitmap }));
    expect(result.current.preview.previewFailure).toBeNull();
    expect(result.current.preview.moduleCount).toBe(33);
    expect(checkScannability).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('skips checkScannability and closes a raced bitmap when content is refused while updating moduleCount and clearing failures', () => {
    const { result } = renderPreview({ type: QRType.URL, value: 'https://example.com' });
    const close = vi.fn();
    const bitmap: ImageBitmap = { width: 512, height: 512, close };

    act(() => result.current.store.setContentRefused(true));
    act(() => result.current.preview.onRenderFailed('blocked'));
    expect(result.current.preview.previewFailure).toBe('blocked');

    act(() => result.current.preview.onRendered({ moduleCount: 25, virtualImageBitmap: bitmap }));
    expect(result.current.preview.previewFailure).toBeNull();
    expect(result.current.preview.moduleCount).toBe(25);
    expect(checkScannability).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('runs checkScannability once content is entered into a previously empty form', () => {
    const { result } = renderPreview({ type: QRType.TEXT, value: '' });
    const image: ImageData = { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: 'srgb' };

    act(() => result.current.preview.onRendered({ moduleCount: 21, virtualImageData: image }));
    expect(checkScannability).not.toHaveBeenCalled();

    act(() => result.current.store.updateConfig({ value: 'Hello world' }));
    act(() => result.current.preview.onRendered({ moduleCount: 25, virtualImageData: image }));
    expect(result.current.preview.isEmpty).toBe(false);
    expect(result.current.preview.moduleCount).toBe(25);
    expect(checkScannability).toHaveBeenCalledTimes(1);
    expect(checkScannability).toHaveBeenCalledWith(image, undefined, 25);
  });

  it('short-circuits scannability with a synthetic physical-pass verdict for the untouched default baseline', () => {
    mockState.status = 'idle';
    const { result } = renderPreview({});
    const close = vi.fn();
    const bitmap: ImageBitmap = { width: 512, height: 512, close };

    expect(result.current.preview.isDefaultBaseline).toBe(true);
    expect(result.current.preview.deferScanCheck).toBe(true);
    expect(result.current.preview.noVerdict).toBe(false);
    expect(result.current.preview.verdict).toBe('physical-pass');
    expect(result.current.preview.health).toEqual({ score: 100, warnings: [], criticalWarnings: [] });

    act(() => result.current.preview.onRendered({ moduleCount: 29, virtualImageBitmap: bitmap }));
    expect(result.current.preview.moduleCount).toBe(29);
    expect(checkScannability).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('switches to live scannability verification on the first mutation from default baseline', () => {
    mockState.status = 'idle';
    const { result } = renderPreview({});
    const image: ImageData = { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: 'srgb' };

    expect(result.current.preview.isDefaultBaseline).toBe(true);
    expect(result.current.preview.deferScanCheck).toBe(true);

    mockState.status = 'fail';
    act(() => result.current.store.updateConfig({ value: 'https://example.com' }));
    expect(result.current.preview.isDefaultBaseline).toBe(false);
    expect(result.current.preview.deferScanCheck).toBe(false);
    expect(result.current.preview.verdict).toBe('fail');

    act(() => result.current.preview.onRendered({ moduleCount: 25, virtualImageData: image }));
    expect(checkScannability).toHaveBeenCalledTimes(1);
    expect(checkScannability).toHaveBeenCalledWith(image, undefined, 25);
  });
});
