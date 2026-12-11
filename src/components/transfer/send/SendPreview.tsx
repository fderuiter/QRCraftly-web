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

import type React from 'react';
import { TILE_CANVAS_CHROME_REM } from '@/packages/optical-transfer';

/** Extra 1 rem headroom for single-code transfers so controls and caption sit comfortably above the fold. */
const SINGLE_CANVAS_CHROME_REM = TILE_CANVAS_CHROME_REM + 1;

export interface SendPreviewProps {
  canvasRef: React.Ref<HTMLCanvasElement>;
  /** Hidden until a file is chosen; the canvas stays mounted so the stream can paint on it. */
  hidden: boolean;
  /** True while the stream is actively transmitting or paused; false shows the Ready placeholder. */
  active?: boolean;
  /** A multi-code stream is shown: the canvas may grow taller. */
  tiled: boolean;
  /** The stream plays: a soft band sweeps it where motion is allowed. */
  playing: boolean;
  /** Ready placeholder content (file summary and PairingGuide) shown before transfer playback starts. */
  readyContent?: React.ReactNode;
}

/**
 * The transfer canvas the stream paints on, with a Ready placeholder before playback starts
 * and a responsive viewport budget so the square QR code stays 100% visible above the fold.
 * @returns The preview container.
 */
export function SendPreview({ canvasRef, hidden, active = true, tiled, playing, readyContent }: SendPreviewProps) {
  return (
    <div className={`mb-3 flex flex-col items-center justify-center rounded-2xl border border-line-subtle bg-surface-sunken p-3 sm:p-4 ${hidden ? 'hidden' : ''}`}>
      {!active && readyContent && (
        <div className="w-full space-y-3" data-testid="send-ready-placeholder">
          {readyContent}
        </div>
      )}
      <div
        className={active ? 'relative mx-auto aspect-square w-full overflow-hidden rounded-lg' : 'w-full'}
        style={active ? { maxWidth: `calc(100dvh - ${tiled ? TILE_CANVAS_CHROME_REM : SINGLE_CANVAS_CHROME_REM}rem)` } : undefined}
      >
        <canvas
          ref={canvasRef}
          className={active ? 'size-full rounded-lg bg-surface object-contain shadow-sm' : 'hidden'}
          role="img"
          aria-label="Transfer QR code"
          width={512}
          height={512}
        />
        {/* A soft band sweeps the sending QR while it plays (motion-safe only). */}
        {active && playing && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden">
            <div className="h-1/3 w-full bg-linear-to-b from-transparent via-accent/20 to-transparent motion-safe:animate-scan-sweep" />
          </div>
        )}
      </div>
    </div>
  );
}
