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
import { Button } from '@/components/ui/Button';
import { useRestoreFocus } from '@/hooks/useRestoreFocus';
import {
  REDUCED_MOTION_CONFIRM_ABOVE_SAFE_BODY,
  REDUCED_MOTION_CONFIRM_BODY,
  REDUCED_MOTION_CONFIRM_TITLE,
  SAFE_FLASH_MAX_FPS,
} from '@/utils/photosensitivity';

export interface MotionConfirmProps {
  onConfirm: () => void;
  onCancel: () => void;
  /** Current frames per second; above 3 fps shows a one-click option to return to Safe (2 fps). */
  fps?: number;
  /** Restores the Safe (2 fps) preset when the user raised the pace above 3 fps. */
  onUseSafePace?: () => void;
}

/**
 * Under reduced motion, asks once more before the stream flashes (#1148). It opens under the Start
 * button and takes focus, so keyboard users land on the choice.
 * @returns The confirm group.
 */
export function MotionConfirm({ onConfirm, onCancel, fps, onUseSafePace }: MotionConfirmProps) {
  const confirmButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const aboveSafe = fps !== undefined && fps > SAFE_FLASH_MAX_FPS;

  React.useEffect(() => {
    confirmButtonRef.current?.focus();
  }, []);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  useRestoreFocus(confirmButtonRef, !aboveSafe);
  return (
    <div
      role="group"
      aria-labelledby="motion-confirm-title"
      className="mb-3 rounded-xl border border-warning-line bg-warning-soft p-3 text-sm text-warning"
      data-testid="reduced-motion-confirm"
    >
      <p id="motion-confirm-title" className="font-semibold">
        {REDUCED_MOTION_CONFIRM_TITLE}
      </p>
      <p className="mt-1">{aboveSafe ? REDUCED_MOTION_CONFIRM_ABOVE_SAFE_BODY : REDUCED_MOTION_CONFIRM_BODY}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button ref={confirmButtonRef} variant="primary" size="sm" onClick={onConfirm}>
          Start anyway
        </Button>
        {aboveSafe && onUseSafePace && (
          <Button variant="secondary" size="sm" onClick={onUseSafePace}>
            Use Safe (2 fps)
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
