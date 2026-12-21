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
import { useRef } from 'react';
import { Camera, Upload } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { LockOnBrackets } from '@/components/transfer/LockOnBrackets';
import type { useFileDrop } from '@/hooks/useFileDrop';
import type { ScanCorners } from '@/packages/optical-scanner/client';

/**
 * The preview's passive drop target in video mode, before a video is chosen.
 * @returns The drop zone empty state.
 */
function VideoDropTarget({ drop }: { drop: ReturnType<typeof useFileDrop> }) {
  const { isDragging, dropProps } = drop;
  return (
    <div {...dropProps} className="size-full" data-testid="viewport-dropzone">
      <EmptyState
        level={3}
        className={`size-full transition-colors ${isDragging ? 'border-accent bg-accent-soft' : 'border-line-strong'}`}
        illustration={<Upload className={`size-6 text-accent ${isDragging ? 'motion-safe:animate-pulse' : ''}`} />}
        title="Drop a recorded video"
        body="Choose a video in step 1, or drop one here to scan its QR frames."
      />
    </div>
  );
}

/**
 * Camera mode before the camera starts: a passive viewfinder inside corner brackets.
 * @returns The empty state.
 */
function CameraOffState() {
  return (
    <div className="relative size-full" data-testid="camera-empty-state">
      <EmptyState
        level={3}
        className="size-full"
        illustration={<Camera className="size-6" />}
        title="Camera is off"
        body="Press Start camera in step 1, then point it at the animated QR on the sending screen."
      />
      {/* Viewfinder corners. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-6">
        <div className="absolute top-0 left-0 size-8 rounded-tl-lg border-t-4 border-l-4 border-accent" />
        <div className="absolute top-0 right-0 size-8 rounded-tr-lg border-t-4 border-r-4 border-accent" />
        <div className="absolute bottom-0 left-0 size-8 rounded-bl-lg border-b-4 border-l-4 border-accent" />
        <div className="absolute right-0 bottom-0 size-8 rounded-br-lg border-r-4 border-b-4 border-accent" />
      </div>
    </div>
  );
}

/**
 * The guide drawn over the video while scanning.
 * @returns The target overlay.
 */
function ScanTarget() {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className="relative size-64 rounded-3xl border-2 border-dashed border-camera-guide/80 bg-transparent shadow-spotlight">
        <div className="absolute top-0 left-0 size-6 -translate-1 rounded-tl-lg border-t-4 border-l-4 border-camera-bracket" />
        <div className="absolute top-0 right-0 size-6 translate-x-1 -translate-y-1 rounded-tr-lg border-t-4 border-r-4 border-camera-bracket" />
        <div className="absolute bottom-0 left-0 size-6 -translate-x-1 translate-y-1 rounded-bl-lg border-b-4 border-l-4 border-camera-bracket" />
        <div className="absolute right-0 bottom-0 size-6 translate-1 rounded-br-lg border-r-4 border-b-4 border-camera-bracket" />
      </div>
    </div>
  );
}

export interface ReceiveViewportProps {
  receiverMode: 'camera' | 'file';
  scanning: boolean;
  /** A file or bundle is complete: the box grows to fit its view. */
  complete: boolean;
  /** The completion view, or null while nothing is finished. */
  completion: React.ReactNode;
  videoFile: File | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Corners of the code the camera read a moment ago, for the lock-on brackets. */
  lockOn: ScanCorners | null;
  drop: ReturnType<typeof useFileDrop>;
}

/**
 * The receive page's viewport: a finished transfer, the video with its lock-on brackets while
 * scanning, the video drop target, or the camera that is off.
 * @returns The viewport box.
 */
export function ReceiveViewport({ receiverMode, scanning, complete, completion, videoFile, videoRef, lockOn, drop }: ReceiveViewportProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const live = scanning || (receiverMode === 'file' && videoFile);
  return (
    <div ref={viewportRef} className={`relative w-full overflow-hidden rounded-2xl ${!live && !complete ? '' : 'border border-line-subtle bg-camera-surface'} ${complete ? '' : 'aspect-square'}`}>
      {completion ?? (live ? (
        <>
          <video
            ref={videoRef}
            className="size-full object-cover"
            playsInline
            muted
            loop
          />
          <LockOnBrackets containerRef={viewportRef} videoRef={videoRef} active={scanning} corners={lockOn} />
        </>
      ) : receiverMode === 'file' ? (
        <VideoDropTarget drop={drop} />
      ) : (
        <CameraOffState />
      ))}

      {/* Target Frame Overlay */}
      {scanning && <ScanTarget />}
    </div>
  );
}
