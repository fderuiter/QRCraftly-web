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

import { type QRConfig, QRType } from '@/packages/core/types';
import {
  isDangerousUrl,
  REGEX_STRICT_CONTROL_CHARS,
  REGEX_PRESERVE_FORMAT_CONTROL_CHARS,
  REGEX_BIDI_CONTROL_CHARS,
} from '@/packages/core/security';
import { CONTAINMENT_PROFILES } from './containment';

/**
 * Lightweight prefix classifier for protocols with stricter containment rules (`wifi:`, `tel:`,
 * `sms:`, `smsto:`). Keeps universal validation decoupled from the full scanner protocol parser.
 */
export function detectStrictContainmentType(raw: string): QRType | null {
  const lower = raw.trim().toLowerCase();
  if (lower.startsWith('wifi:')) return QRType.WIFI;
  if (lower.startsWith('tel:')) return QRType.PHONE;
  if (lower.startsWith('sms:') || lower.startsWith('smsto:')) return QRType.SMS;
  return null;
}

/**
 * Runs universal containment checks on a raw QR payload string (control characters,
 * hidden bidi controls for sensitive types, and dangerous URI schemes) without importing
 * any type-specific generator contract.
 *
 * @param raw - The raw payload string to validate.
 * @param type - Optional explicit QRType. If omitted, protocol identification is used.
 * @returns An array of universal violation codes/messages.
 */
export function validatePayloadBase(raw: string, type?: QRType): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const violations: string[] = [];
  const effectiveType = type || detectStrictContainmentType(raw) || QRType.TEXT;

  // Use stateless non-global regex to prevent lastIndex state leakage across validation calls
  const hiddenChars =
    effectiveType === QRType.WIFI ? CONTAINMENT_PROFILES.STRICT_NO_CONTROL : CONTAINMENT_PROFILES.TEXT_NO_CONTROL;
  if (hiddenChars.test(raw)) {
    violations.push('Payload contains invalid control or zero-width characters');
  }

  // Text-direction controls are refused where real text never needs them (#1160).
  if (
    (effectiveType === QRType.WIFI || effectiveType === QRType.PHONE || effectiveType === QRType.SMS) &&
    CONTAINMENT_PROFILES.BIDI_CONTROL.test(raw)
  ) {
    violations.push('Payload contains hidden text-direction characters');
  }

  // Every type, not only link types: a Text, Phone or Wi-Fi payload that opens with a script or
  // data scheme is refused too. The check is the starts-with-after-normalisation rule, so prose
  // that merely mentions "javascript:" mid-sentence still passes.
  if (isDangerousUrl(raw)) {
    violations.push('URI_INJECTION_VIOLATION');
  }

  return violations;
}

/**
 * Runs universal containment validation on a QR configuration (border/template/frame text
 * sinks plus universal payload checks) without pulling the 13-generator registry.
 *
 * @param config - The QR code generation configuration profile.
 * @returns An array of universal security or structure violations.
 */
export function validateConfigBase(config: QRConfig): string[] {
  const violations: string[] = [];

  // 1. Mandatory validation step for rendering sinks (borders, templates)
  const checkTextSink = (str: string | undefined, field: string) => {
    if (str && CONTAINMENT_PROFILES.TEXT_NO_CONTROL.test(str)) {
      violations.push(`${field} contains invalid control or zero-width characters`);
    } else if (str && CONTAINMENT_PROFILES.BIDI_CONTROL.test(str)) {
      violations.push(`${field} contains hidden text-direction characters`);
    }
  };

  checkTextSink(config.borderText, 'Border Text');
  checkTextSink(config.templateHeadline, 'Template Headline');
  checkTextSink(config.templateSubtext, 'Template Subtext');
  checkTextSink(config.frameText, 'Frame Text');

  // 2. Universal payload containment checks (control chars, bidi, dangerous URI schemes)
  if (config.value) {
    violations.push(...validatePayloadBase(config.value, config.type));
  }

  return Array.from(new Set(violations));
}

/**
 * Sanitizes all text-based fields inside a QR configuration by stripping control characters.
 * Design text loses every control character; the payload keeps tabs and line breaks.
 *
 * @param config - The original QR configuration object.
 * @returns A sanitized clone of the QR configuration.
 */
export function sanitizeConfig(config: QRConfig): QRConfig {
  const clean = { ...config };
  const stripText = (text: string) => text.replace(REGEX_STRICT_CONTROL_CHARS, '').replace(REGEX_BIDI_CONTROL_CHARS, '');
  if (clean.borderText) clean.borderText = stripText(clean.borderText);
  if (clean.templateHeadline) clean.templateHeadline = stripText(clean.templateHeadline);
  if (clean.templateSubtext) clean.templateSubtext = stripText(clean.templateSubtext);
  if (clean.frameText) clean.frameText = stripText(clean.frameText);
  if (clean.value) {
    const type = clean.type || detectStrictContainmentType(clean.value);
    // Tabs and line breaks are content for every type (a multi-line Text code, #1269), matching
    // what validatePayload accepts; every other C0 and C1 control is removed.
    clean.value = clean.value.replace(REGEX_PRESERVE_FORMAT_CONTROL_CHARS, '');
    if (type === QRType.WIFI || type === QRType.PHONE || type === QRType.SMS) {
      clean.value = clean.value.replace(REGEX_BIDI_CONTROL_CHARS, '');
    }
  }
  return clean;
}
