/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import { useState, useCallback, useEffect, useRef } from 'react';
import { utf8ToBase64 } from '@/packages/core/encoding';
import {
  FALLBACK_SVG,
  SVG_NAMESPACE,
  parseValidSvgRoot,
  sanitizeSvg,
  validateImageUpload,
} from '@/packages/core/security';
import {
  isLowTierDevice,
  isOffThreadSupported,
  processImageOffThread,
  processImageOnMainThread
} from '../utils/imageResizeHelper';

interface UseImageUploadReturn {
  error: string | null;
  handleFile: (file: File, onSuccess: (dataUrl: string) => void) => void;
  handleUpload: (e: React.ChangeEvent<HTMLInputElement>, onSuccess: (dataUrl: string) => void) => void;
  setError: (error: string | null) => void;
}

/** Shown when an uploaded SVG cannot be drawn as an image. */
export const UNDRAWABLE_SVG_MESSAGE = "This SVG can't be drawn. Check that it is a complete SVG file with an xmlns attribute, or upload a PNG instead.";

/**
 * Whether sanitised SVG markup can be drawn as an image: browsers only draw a well-formed,
 * unprefixed `<svg>` document in the SVG namespace (#1257, #2000).
 * @param svg - Sanitised SVG markup.
 */
const isDrawableSvg = (svg: string): boolean => {
  const root = parseValidSvgRoot(svg);
  return root !== null && root.localName === 'svg' && root.namespaceURI === SVG_NAMESPACE;
};

/**
 * Hook to handle image uploading and validation.
 * Used for logo and border logo uploads to keep components DRY.
 */
export function useImageUpload(): UseImageUploadReturn {
  const [error, setError] = useState<string | null>(null);
  /** The latest upload's id: a decode that finishes after a newer pick, or after unmount, is dropped (#1587). */
  const latestUploadRef = useRef(0);

  useEffect(() => () => {
    latestUploadRef.current += 1;
  }, []);

  const handleFile = useCallback((file: File, onSuccess: (dataUrl: string) => void) => {
    const id = ++latestUploadRef.current;
    const isCurrent = () => id === latestUploadRef.current;
    const succeed = (dataUrl: string) => {
      if (isCurrent()) onSuccess(dataUrl);
    };
    const fail = (message: string) => {
      if (isCurrent()) setError(message);
    };
    setError(null);

    const validationError = validateImageUpload(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const rawSvg = event.target?.result;
        if (typeof rawSvg !== 'string') {
          fail(UNDRAWABLE_SVG_MESSAGE);
          return;
        }
        const sanitizedSvg = sanitizeSvg(rawSvg);
        if (
          !sanitizedSvg ||
          sanitizedSvg === FALLBACK_SVG ||
          parseValidSvgRoot(rawSvg) === null ||
          !isDrawableSvg(sanitizedSvg)
        ) {
          // Keep the current logo rather than cutting a hole for an image that never draws.
          fail(UNDRAWABLE_SVG_MESSAGE);
          return;
        }
        const base64 = utf8ToBase64(sanitizedSvg);
        const dataUrl = `data:image/svg+xml;base64,${base64}`;
        succeed(dataUrl);
      };
      reader.onerror = () => {
        fail('Could not read the SVG file. Try uploading it again.');
      };
      reader.readAsText(file);
    } else {
      const isLow = isLowTierDevice();
      const maxDim = isLow ? 600 : 1200;

      const proceedWithMainThread = () => {
        processImageOnMainThread(file, maxDim)
          .then(succeed)
          .catch((err) => {
            fail(err?.message || 'Error processing image');
          });
      };

      if (isOffThreadSupported()) {
        processImageOffThread(file, maxDim)
          .then(succeed)
          .catch((err) => {
            if (!isCurrent()) return;
            console.warn('Off-thread image processing failed, falling back to main-thread canvas:', err);
            proceedWithMainThread();
          });
      } else {
        proceedWithMainThread();
      }
    }
  }, []);

  const handleUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>, onSuccess: (dataUrl: string) => void) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFile(file, onSuccess);
      e.target.value = '';
    } else {
      latestUploadRef.current += 1;
      setError(null);
    }
  }, [handleFile]);

  return { error, handleFile, handleUpload, setError };
}
