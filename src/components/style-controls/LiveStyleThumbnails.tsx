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

import React, { useEffect, useMemo } from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { type QRConfig, type QRModules, SocialFormat, TemplateStyle } from '@/packages/core/types';
import { PATTERNS, PRESET_COLORS, buildPresetColorPatch } from '../../constants';
import { getSamplePayload } from '@/packages/qr-payload/core';
import { buildMatrix, loadQrEncoder, type MatrixSource } from '@/packages/qr-matrix';
import { useOptionalQRStoreSelector } from '../../context/QRContext';
import { useDebounce } from '../../hooks/useDebounce';
import { type StyleChoice } from '../../utils/styleGallery';

interface LiveStyleThumbnailsProps {
  /** The current committed QR code appearance configuration. */
  config: QRConfig;
  /** Receives batched thumbnail SVG data URLs keyed by tile id (`pattern:<id>` or `color:<label>`). */
  onThumbnails: (updates: Record<string, string>) => void;
}

// Thumbnails kept in memory, newest last. The key holds the QR content, so it never leaves this module.
const THUMBNAIL_CACHE_LIMIT = 80;
const thumbnailCache = new Map<string, string>();

const choiceOf = (config: QRConfig, patch: Partial<QRConfig>): StyleChoice => ({
  style: patch.style ?? config.style,
  fgColor: patch.fgColor ?? config.fgColor,
  bgColor: patch.bgColor ?? config.bgColor,
  eyeColor: patch.eyeColor ?? config.eyeColor,
  eyeFrameColor: patch.eyeFrameColor ?? config.eyeFrameColor ?? patch.eyeColor ?? config.eyeColor,
  eyeBallColor: patch.eyeBallColor ?? config.eyeBallColor ?? patch.eyeColor ?? config.eyeColor,
  isCustomEyeColor: 'isCustomEyeColor' in patch ? patch.isCustomEyeColor : config.isCustomEyeColor,
  gradientType: 'gradientType' in patch ? patch.gradientType : config.gradientType,
  gradientColorStops: 'gradientColorStops' in patch ? patch.gradientColorStops : config.gradientColorStops,
});

/** The config a thumbnail is drawn from, and the key its picture is cached under. */
function thumbnailFor(config: QRConfig, choice: StyleChoice): { thumbConfig: QRConfig; cacheId: string } {
  const value = config.value.trim() ? config.value : getSamplePayload(config.type);
  const thumbConfig: QRConfig = {
    ...config,
    ...choice,
    value,
    logoUrl: null,
    borderLogoUrl: null,
    mosaicImageUrl: null,
    backgroundImageUrl: null,
    isBorderEnabled: false,
    isMazeEnabled: false,
    socialFormat: SocialFormat.SQUARE_1_1,
    templateStyle: TemplateStyle.NONE,
    animationValues: undefined,
    isAnimating: false,
  };
  // Eye shapes and gradients are drawn on thumbnails, so changes need new cache entries.
  const cacheId = JSON.stringify([
    thumbConfig.type,
    value,
    thumbConfig.errorCorrectionLevel,
    choice,
    config.eyeFrameShape ?? null,
    config.eyeBallShape ?? null,
  ]);
  return { thumbConfig, cacheId };
}

function getCachedThumbnail(config: QRConfig, choice: StyleChoice): string | undefined {
  return thumbnailCache.get(thumbnailFor(config, choice).cacheId);
}

function getSchedulerYield(): (() => Promise<void>) | null {
  const root: object = globalThis;
  if (!('scheduler' in root)) return null;
  const scheduler: unknown = root.scheduler;
  if (typeof scheduler !== 'object' || scheduler === null || !('yield' in scheduler)) return null;
  const yieldFn: unknown = scheduler.yield;
  if (typeof yieldFn !== 'function') return null;
  return () => Promise.resolve(yieldFn.call(scheduler)).then(() => undefined);
}

const yieldToMain = (): Promise<void> => {
  const yieldFn = getSchedulerYield();
  if (yieldFn) {
    return yieldFn();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};

/**
 * Renders a small picture of the person's own QR code in a candidate look, as an SVG data
 * URL. It runs on this device and nothing is sent or stored. The logo, border, template and
 * maze are left out so every tile compares just the pattern and colours.
 */
async function renderThumbnail(config: QRConfig, choice: StyleChoice, modules?: QRModules): Promise<string> {
  const { thumbConfig, cacheId } = thumbnailFor(config, choice);
  const cached = thumbnailCache.get(cacheId);
  if (cached) return cached;
  const { generateQRSvg } = await import('@/packages/qr-export');
  const svg = await generateQRSvg(thumbConfig, modules ? { modules } : undefined);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  thumbnailCache.set(cacheId, url);
  if (thumbnailCache.size > THUMBNAIL_CACHE_LIMIT) {
    const oldest = thumbnailCache.keys().next();
    if (!oldest.done) thumbnailCache.delete(oldest.value);
  }
  return url;
}

/**
 * Lazy-loaded live QR thumbnail generator for the unified Pattern & Colors controls.
 * Subscribes directly to the QR store's live `value` and `type` so thumbnails reflect
 * current QR content and density even while `StyleControls` is memoized against content edits.
 * @param props - Component properties.
 * @param props.config - Current committed appearance configuration.
 * @param props.onThumbnails - Callback receiving batched SVG thumbnail data URLs.
 * @returns The scan outlook legend for live QR thumbnails.
 */
const LiveStyleThumbnails: React.FC<LiveStyleThumbnailsProps> = ({ config, onThumbnails }) => {
  // StyleControls skips `value` and `type` in React.memo to keep typing fast while thumbnails are off.
  // Subscribing here keeps live thumbnails synchronized with current QR content and density.
  const storeValue = useOptionalQRStoreSelector((s) => s.config.value);
  const storeType = useOptionalQRStoreSelector((s) => s.config.type);

  const liveConfig = useMemo<QRConfig>(
    () => ({
      ...config,
      value: storeValue ?? config.value,
      type: storeType ?? config.type,
    }),
    [config, storeValue, storeType]
  );

  // Thumbnails follow the QR content and look, after a short pause so typing stays smooth.
  const settled = useDebounce(liveConfig, 250);

  useEffect(() => {
    let cancelled = false;
    const tiles = [
      ...PATTERNS.map((p) => ({ id: `pattern:${p.id}`, choice: choiceOf(settled, { style: p.id }) })),
      ...PRESET_COLORS.map((c) => ({
        id: `color:${c.label}`,
        choice: choiceOf(settled, buildPresetColorPatch(c, settled)),
      })),
    ];

    void (async () => {
      // 1. Synchronously check in-memory cache before triggering render tasks
      const batchBuffer: Record<string, string> = {};
      const uncachedTiles: typeof tiles = [];

      for (const tile of tiles) {
        const cachedUrl = getCachedThumbnail(settled, tile.choice);
        if (cachedUrl) {
          batchBuffer[tile.id] = cachedUrl;
        } else {
          uncachedTiles.push(tile);
        }
      }

      // If any cached tiles exist, flush them in a single dispatch immediately
      if (Object.keys(batchBuffer).length > 0) {
        onThumbnails(batchBuffer);
      }

      if (uncachedTiles.length === 0 || cancelled) return;

      // 2. Precompute the QR matrix once per settled batch for all uncached preset tiles
      let modules: QRModules | undefined;
      try {
        const encoder = await loadQrEncoder();
        if (cancelled) return;
        const baseSource: MatrixSource = {
          type: settled.type,
          value: settled.value.trim() ? settled.value : getSamplePayload(settled.type),
          errorCorrectionLevel: settled.errorCorrectionLevel,
        };
        modules = buildMatrix(baseSource, encoder);
      } catch {
        return;
      }

      // 3. Process uncached tiles with cooperative frame scheduling (8ms max main-thread slice)
      let frameStart = performance.now();
      const MAX_FRAME_SLICE_MS = 8;

      for (let i = 0; i < uncachedTiles.length; i++) {
        if (cancelled) return;

        // Yield execution to main thread if processing slice per frame exceeds 8ms
        if (i > 0 && performance.now() - frameStart >= MAX_FRAME_SLICE_MS) {
          await yieldToMain();
          if (cancelled) return;
          frameStart = performance.now();
        }

        const tile = uncachedTiles[i];
        try {
          const url = await renderThumbnail(settled, tile.choice, modules);
          if (cancelled) return;
          batchBuffer[tile.id] = url;
        } catch {
          // A tile that cannot be drawn stays empty; the controls still work.
        }
      }

      // 4. Flush accumulated thumbnail updates in a single final dispatch
      if (!cancelled) {
        onThumbnails(batchBuffer);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settled, onThumbnails]);

  return (
    <p className="text-xs text-fg-muted">
      <CircleCheck className="mr-1 inline size-3 text-success" aria-hidden="true" />
      expected to scan, <TriangleAlert className="mx-1 inline size-3 text-warning" aria-hidden="true" />
      test before printing. An estimate from contrast and pattern; the scan check on the preview decides. Hover a tile to preview it.
    </p>
  );
};

export default LiveStyleThumbnails;
