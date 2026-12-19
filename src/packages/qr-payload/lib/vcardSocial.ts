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

import { SocialPlatform, type VCardData } from './types';
import { isDangerousUrl } from '@/packages/core/security';

/** Host and profile-URL rules for a social network. */
interface SocialNetworkSpec {
  /** The network's name, as shown in the form. */
  name: string;
  /** Hosts a pasted profile link may use, after `www.`, `m.` or `mobile.` is removed. */
  hosts: readonly string[];
  /** The profile link for a bare handle. */
  profileUrl: (handle: string) => string;
}

/** A social network a contact card can link to. */
interface SocialNetwork extends SocialNetworkSpec {
  /** The VCardData field that holds the handle or link. */
  field: VCardSocialField;
  /** The `TYPE=` value on the card's `URL` line. */
  type: string;
}

/** The social profile fields of a contact card, in form order. */
export const VCARD_SOCIAL_FIELDS = ['x', 'linkedin', 'instagram', 'facebook', 'github'] as const satisfies readonly (keyof VCardData)[];

export type VCardSocialField = (typeof VCARD_SOCIAL_FIELDS)[number];

/** The networks, keyed by field (#1470). */
export const VCARD_SOCIAL_NETWORKS: Readonly<Record<VCardSocialField, SocialNetwork>> = {
  x: { field: 'x', name: 'X', type: 'x', hosts: ['x.com', 'twitter.com'], profileUrl: (h) => `https://x.com/${h}` },
  linkedin: {
    field: 'linkedin',
    name: 'LinkedIn',
    type: 'linkedin',
    hosts: ['linkedin.com'],
    profileUrl: (h) => `https://linkedin.com/in/${h}`,
  },
  instagram: {
    field: 'instagram',
    name: 'Instagram',
    type: 'instagram',
    hosts: ['instagram.com'],
    profileUrl: (h) => `https://instagram.com/${h}`,
  },
  facebook: {
    field: 'facebook',
    name: 'Facebook',
    type: 'facebook',
    hosts: ['facebook.com', 'fb.com'],
    profileUrl: (h) => `https://facebook.com/${h}`,
  },
  github: { field: 'github', name: 'GitHub', type: 'github', hosts: ['github.com'], profileUrl: (h) => `https://github.com/${h}` },
};

/** Host and profile-URL rules for all Social QR platforms. */
const SOCIAL_PLATFORM_NETWORKS: Readonly<Record<SocialPlatform, SocialNetworkSpec>> = {
  [SocialPlatform.INSTAGRAM]: VCARD_SOCIAL_NETWORKS.instagram,
  [SocialPlatform.TWITTER]: VCARD_SOCIAL_NETWORKS.x,
  [SocialPlatform.TIKTOK]: {
    name: 'TikTok',
    hosts: ['tiktok.com'],
    profileUrl: (h) => `https://tiktok.com/@${h}`,
  },
  [SocialPlatform.LINKEDIN]: VCARD_SOCIAL_NETWORKS.linkedin,
  [SocialPlatform.YOUTUBE]: {
    name: 'YouTube',
    hosts: ['youtube.com', 'youtu.be'],
    profileUrl: (h) => `https://youtube.com/@${h}`,
  },
  [SocialPlatform.FACEBOOK]: VCARD_SOCIAL_NETWORKS.facebook,
  [SocialPlatform.WHATSAPP]: {
    name: 'WhatsApp',
    hosts: ['wa.me'],
    profileUrl: (digits) => `https://wa.me/${digits}`,
  },
  [SocialPlatform.GITHUB]: VCARD_SOCIAL_NETWORKS.github,
  [SocialPlatform.THREADS]: {
    name: 'Threads',
    hosts: ['threads.net', 'threads.com'],
    profileUrl: (h) => `https://threads.net/@${h}`,
  },
  [SocialPlatform.BLUESKY]: {
    name: 'Bluesky',
    hosts: ['bsky.app'],
    profileUrl: (h) => `https://bsky.app/profile/${h}`,
  },
  [SocialPlatform.TELEGRAM]: {
    name: 'Telegram',
    hosts: ['t.me', 'telegram.me'],
    profileUrl: (h) => `https://t.me/${h}`,
  },
};

/**
 * A bare handle: what the networks allow in a user name, without the leading `@`. It needs a
 * letter or digit, because a link parser turns a path of only dots (`.`, `..`) into another path.
 */
const HANDLE_PATTERN = /^(?=[^A-Za-z0-9]*[A-Za-z0-9])[A-Za-z0-9._-]{1,100}$/;

/** Characters accepted in a typed or pasted WhatsApp phone number before stripping non-digits. */
const WHATSAPP_PHONE_PATTERN = /^[0-9+\s().-]+$/;

/** A host without `www.`, `m.` or `mobile.`. */
const bareHost = (host: string): string => host.toLowerCase().replace(/^(www|m|mobile)\./, '');

/** A scheme at the start of a value, such as `https:`. */
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

/** The result of reading a social profile field. */
export type SocialProfileResult = { url: string; error?: undefined } | { url?: undefined; error: string };

/**
 * Resolves a WhatsApp phone number or `wa.me` link to a canonical `https://wa.me/<digits>` URL.
 * @param network - The WhatsApp network spec.
 * @param typed - The trimmed, non-empty input value.
 * @returns The canonical `wa.me` link or an error sentence.
 */
const resolveWhatsAppUrl = (network: SocialNetworkSpec, typed: string): SocialProfileResult => {
  const isLink = SCHEME_PATTERN.test(typed) || typed.includes('/') || network.hosts.includes(bareHost(typed));
  if (!isLink) {
    if (!WHATSAPP_PHONE_PATTERN.test(typed)) {
      return { error: 'Enter a WhatsApp phone number, or paste your wa.me link.' };
    }
    const digits = typed.replace(/\D/g, '');
    if (!digits) {
      return { error: 'Enter a WhatsApp phone number, or paste your wa.me link.' };
    }
    return { url: network.profileUrl(digits) };
  }

  let link: URL;
  try {
    link = new URL(SCHEME_PATTERN.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { error: 'Enter a WhatsApp phone number, or paste your wa.me link.' };
  }
  const host = bareHost(link.hostname);
  if ((link.protocol !== 'https:' && link.protocol !== 'http:') || !network.hosts.includes(host)) {
    return { error: `This link is not on ${network.hosts[0]}. Enter your WhatsApp phone number or wa.me link.` };
  }
  if (/[;,\\]/.test(link.href) || link.username || link.password) {
    return { error: 'Enter a WhatsApp phone number, or paste your wa.me link.' };
  }
  const rawPath = link.pathname.replace(/^\/+|\/+$/g, '');
  if (!rawPath) {
    return { error: 'Add your WhatsApp phone number to the link.' };
  }
  if (!WHATSAPP_PHONE_PATTERN.test(rawPath)) {
    return { error: 'Enter a WhatsApp phone number, or paste your wa.me link.' };
  }
  const digits = rawPath.replace(/\D/g, '');
  if (!digits) {
    return { error: 'Add your WhatsApp phone number to the link.' };
  }
  return { url: network.profileUrl(digits) };
};

/**
 * Shared host-validation and URL-normalization resolver for a social network spec.
 * @param network - The network's host and profile-URL rules.
 * @param value - The typed handle or link.
 * @returns The profile link, an error sentence, or `null` when the value is blank.
 */
const resolveNetworkProfileUrl = (network: SocialNetworkSpec, value: string | undefined): SocialProfileResult | null => {
  const typed = (value || '').trim();
  if (!typed) return null;
  if (isDangerousUrl(typed)) return { error: 'Unsafe URL scheme or malicious protocol detected.' };

  if (network === SOCIAL_PLATFORM_NETWORKS[SocialPlatform.WHATSAPP]) {
    return resolveWhatsAppUrl(network, typed);
  }

  // `github.com` on its own is a link with no user name, not the user name "github.com".
  const isLink = SCHEME_PATTERN.test(typed) || typed.includes('/') || network.hosts.includes(bareHost(typed));
  if (!isLink) {
    const handle = typed.replace(/^@/, '');
    if (!HANDLE_PATTERN.test(handle)) {
      return { error: `Enter a ${network.name} user name, or paste your profile link.` };
    }
    return { url: network.profileUrl(handle) };
  }

  let link: URL;
  try {
    link = new URL(SCHEME_PATTERN.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { error: `Enter a ${network.name} user name, or paste your profile link.` };
  }
  const host = bareHost(link.hostname);
  if ((link.protocol !== 'https:' && link.protocol !== 'http:') || !network.hosts.includes(host)) {
    return { error: `This link is not on ${network.hosts[0]}. Enter your ${network.name} user name or profile link.` };
  }
  if (link.pathname.length <= 1) {
    return { error: `Add your ${network.name} user name to the link.` };
  }
  link.protocol = 'https:';
  link.hash = '';
  // `;` and `,` separate vCard values, and a profile link never needs them.
  if (/[;,\\]/.test(link.href) || link.username || link.password) {
    return { error: `Enter a ${network.name} user name, or paste your profile link.` };
  }
  return { url: link.href };
};

/**
 * Turns what was typed in a Social QR form into a validated HTTPS profile link for any supported
 * platform. Handles bare handles, pasted profile URLs (including LinkedIn company paths and
 * YouTube video/channel URLs), and formatted WhatsApp numbers or `wa.me` links.
 * @param platform - The social platform.
 * @param value - The typed handle, phone number, or link.
 * @returns The profile link, an error sentence, or `null` when blank or the platform is unknown.
 */
export const resolveSocialProfileUrl = (
  platform: SocialPlatform,
  value: string | undefined,
): SocialProfileResult | null => {
  if (!Object.prototype.hasOwnProperty.call(SOCIAL_PLATFORM_NETWORKS, platform)) return null;
  return resolveNetworkProfileUrl(SOCIAL_PLATFORM_NETWORKS[platform], value);
};

/**
 * Finds the social platform that owns a URL hostname, after stripping `www.`, `m.` or `mobile.`.
 * @param hostname - The URL hostname.
 * @returns The matching SocialPlatform, or `null`.
 */
export const socialPlatformForHost = (hostname: string): SocialPlatform | null => {
  const host = bareHost(hostname);
  for (const platform of Object.values(SocialPlatform)) {
    if (SOCIAL_PLATFORM_NETWORKS[platform].hosts.includes(host)) {
      return platform;
    }
  }
  return null;
};

/**
 * Turns what was typed in a social profile field into the profile link the card carries. A
 * handle (`jane`, `@jane`) becomes the network's profile link; a full link is kept only on that
 * network's own host, upgraded to `https`. The result is stable: reading its own output gives it back.
 * @param field - The social field.
 * @param value - The typed handle or link.
 * @returns The profile link, an error sentence, or `null` when the field is blank.
 */
export const socialProfileUrl = (field: VCardSocialField, value: string | undefined): SocialProfileResult | null =>
  resolveNetworkProfileUrl(VCARD_SOCIAL_NETWORKS[field], value);

/**
 * The network a card's `URL;TYPE=…` line belongs to.
 * @param params - The property parameters, such as `;TYPE=linkedin`.
 * @returns The social field, or `null` for a plain website link.
 */
export const socialFieldForParams = (params: string): VCardSocialField | null => {
  const types = (/(?:^|;)TYPE=([^;:]+)/i.exec(params)?.[1] || '').toLowerCase().split(',');
  return VCARD_SOCIAL_FIELDS.find((field) => types.includes(VCARD_SOCIAL_NETWORKS[field].type) || types.includes('x-' + VCARD_SOCIAL_NETWORKS[field].type)) ?? null;
};
