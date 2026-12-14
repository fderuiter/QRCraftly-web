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

import { type SocialData, SocialPlatform, type QRGeneratorContract } from '../types';
import { QRType } from '@/packages/core/types';
import { CONTAINMENT_PROFILES } from '../containment';
import { parseProtocol } from '../uriParser';
import { parseSocialProfile } from '../socialProfile';
import { validateUrlAndInject } from '@/packages/core/security';
import { resolveSocialProfileUrl, socialPlatformForHost } from '../vcardSocial';

/**
 * Validates a Social form's handle or pasted profile URL for the selected platform.
 *
 * @param data - The social data containing the platform and handle.
 * @returns A plain-language error message if invalid, or `undefined` when blank or valid.
 */
export const socialInputError = (data: SocialData): string | undefined => {
  if (!data || !data.handle.trim()) return undefined;
  return resolveSocialProfileUrl(data.platform, data.handle)?.error;
};

/**
 * Constructs a standard HTTPS social media profile URL from the given data.
 *
 * Uses Universal Links (HTTPS) so modern mobile operating systems automatically
 * route to the installed native app when available, with a web browser fallback.
 *
 * @param data - The social data containing the platform and handle.
 * @returns A full HTTPS profile URL, or an empty string if the handle is blank or invalid.
 */
export const constructSocialString = (data: SocialData): string => {
  if (!data) return '';
  const resolved = resolveSocialProfileUrl(data.platform, data.handle);
  if (!resolved?.url) return '';

  if (data.platform === SocialPlatform.WHATSAPP && data.message && data.message.trim()) {
    return `${resolved.url}?text=${encodeURIComponent(data.message.trim())}`;
  }

  return resolved.url;
};

/**
 * Hydrates SocialData from a raw string.
 */
export const hydrateSocialData = (raw: string): SocialData => {
  const result: SocialData = {
    platform: SocialPlatform.INSTAGRAM,
    handle: '',
  };

  const parsed = parseProtocol(raw);
  const profile = parsed ? parseSocialProfile(parsed) : null;
  if (profile) {
    result.platform = profile.platform;
    result.handle = profile.handle;
    if (profile.message) {
      result.message = profile.message;
    }
  }

  return result;
};

export const SocialContract: QRGeneratorContract<SocialData> = {
  type: QRType.SOCIAL,
  construct: constructSocialString,
  hydrate: hydrateSocialData,
  matches: (raw: string) => {
    if (!raw || typeof raw !== 'string') return false;
    const parsed = parseProtocol(raw.trim());
    return parsed !== null && parseSocialProfile(parsed) !== null;
  },
  validate: (raw: string) => {
    if (!raw) return [];
    const urlViolations = validateUrlAndInject(raw, CONTAINMENT_PROFILES.URL);
    if (urlViolations.length > 0) return urlViolations;

    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return ['URL_STRUCTURE_VIOLATION'];
    }

    const platform = socialPlatformForHost(parsed.hostname);
    if (!platform) {
      return ['This link is not on a supported social platform.'];
    }

    const error = socialInputError({ platform, handle: raw });
    return error ? [error] : [];
  },
};
