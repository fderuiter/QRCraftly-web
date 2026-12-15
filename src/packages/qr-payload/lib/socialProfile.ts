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

import { SocialPlatform } from './types';
import { parseHttpsProfilePath, type ParsedProtocol } from './uriParser';

/** A profile URL the Social form can rebuild exactly: a platform and a handle. */
export interface SocialProfile {
  platform: SocialPlatform;
  handle: string;
  message?: string;
}

/** Hosts whose profile URLs the Social form builds, after `www.`, `m.` or `mobile.` is removed. */
const PROFILE_HOSTS: Record<string, SocialPlatform> = {
  'instagram.com': SocialPlatform.INSTAGRAM,
  'x.com': SocialPlatform.TWITTER,
  'twitter.com': SocialPlatform.TWITTER,
  'tiktok.com': SocialPlatform.TIKTOK,
  'linkedin.com': SocialPlatform.LINKEDIN,
  'youtube.com': SocialPlatform.YOUTUBE,
  'facebook.com': SocialPlatform.FACEBOOK,
  'wa.me': SocialPlatform.WHATSAPP,
  'github.com': SocialPlatform.GITHUB,
  'threads.net': SocialPlatform.THREADS,
  'threads.com': SocialPlatform.THREADS,
  'bsky.app': SocialPlatform.BLUESKY,
  't.me': SocialPlatform.TELEGRAM,
  'telegram.me': SocialPlatform.TELEGRAM,
};

/** First path segments that are pages of the site, not someone's handle. */
const RESERVED_SEGMENTS: Partial<Record<SocialPlatform, ReadonlySet<string>>> = {
  [SocialPlatform.INSTAGRAM]: new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'direct']),
  [SocialPlatform.TWITTER]: new Set(['i', 'intent', 'home', 'search', 'hashtag', 'share', 'explore', 'settings', 'messages', 'notifications', 'compose', 'login']),
  [SocialPlatform.FACEBOOK]: new Set(['share', 'sharer', 'sharer.php', 'groups', 'events', 'watch', 'photo.php', 'story.php', 'profile.php', 'pages', 'marketplace', 'gaming', 'login']),
  [SocialPlatform.GITHUB]: new Set(['orgs', 'settings', 'marketplace', 'explore', 'topics', 'sponsors', 'features', 'login', 'about', 'pricing', 'enterprise']),
  [SocialPlatform.TELEGRAM]: new Set(['addstickers', 'addemoji', 'addtheme', 'joinchat', 's', 'share', 'proxy', 'socks', 'iv', 'c', 'login']),
};

const HANDLE_PATTERN = /^[A-Za-z0-9_.-]+$/;

/**
 * Reads a social profile link that the Social form can rebuild without losing anything. Posts,
 * share links, searches, short-link hosts and links with a query or fragment are not profiles,
 * so they return `null` and stay Website codes (#1282).
 *
 * For WhatsApp (`wa.me`), a query is accepted only when its only key is `text` and its
 * decoded value is non-blank, at most 256 characters, and equal to its own `trim()`.
 * @param parsed - The parsed URL; only `https` links can be profiles.
 * @returns The platform and handle, or `null`.
 */
export const parseSocialProfile = (parsed: ParsedProtocol): SocialProfile | null => {
  // The Social form writes https links, so an http one stays a Website code to keep its scheme.
  const profilePath = parseHttpsProfilePath(parsed);
  if (!profilePath) return null;

  const { host, segments } = profilePath;
  const platform = PROFILE_HOSTS[host];
  if (!platform) return null;

  // Non-WhatsApp profile URLs reject query parameters
  if (platform !== SocialPlatform.WHATSAPP && parsed.params.size > 0) return null;

  let handle: string | undefined;
  let message: string | undefined;

  switch (platform) {
    case SocialPlatform.LINKEDIN:
      if (segments.length === 2 && segments[0] === 'in') handle = segments[1];
      break;
    case SocialPlatform.BLUESKY:
      if (segments.length === 2 && segments[0] === 'profile') handle = segments[1];
      break;
    case SocialPlatform.TIKTOK:
    case SocialPlatform.YOUTUBE:
    case SocialPlatform.THREADS:
      if (segments.length === 1 && segments[0].startsWith('@')) handle = segments[0].substring(1);
      break;
    case SocialPlatform.WHATSAPP:
      if (segments.length === 1 && /^\d+$/.test(segments[0])) {
        handle = segments[0];
      }
      if (handle && parsed.params.size > 0) {
        if (parsed.params.size !== 1 || !parsed.params.has('text')) {
          return null;
        }
        const textParam = parsed.params.get('text');
        if (!textParam || textParam !== textParam.trim() || textParam.length > 256) {
          return null;
        }
        message = textParam;
      }
      break;
    default:
      if (segments.length === 1 && !RESERVED_SEGMENTS[platform]?.has(segments[0].toLowerCase())) {
        handle = segments[0];
      }
  }

  if (!handle || !HANDLE_PATTERN.test(handle)) return null;

  return message !== undefined ? { platform, handle, message } : { platform, handle };
};
