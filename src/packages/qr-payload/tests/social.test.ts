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

import { describe, it, expect } from 'vitest';
import { identifyProtocol, socialPlatformForHost, validatePayload } from '../index';
import { constructSocialString, hydrateSocialData, socialInputError } from '../lib/generators/social';
import { SocialPlatform } from '../lib/types';
import { QRType } from '@/packages/core/types';

describe('Social generator', () => {
  it('constructs and hydrates successfully', () => {
    const data = {
      platform: SocialPlatform.TIKTOK,
      handle: 'qrcraftly',
    };
    const str = constructSocialString(data);
    const hydrated = hydrateSocialData(str);
    expect(hydrated).toEqual(data);
  });

  it('hydrates unknown urls or raw strings', () => {
    const result = hydrateSocialData('random');
    expect(result.handle).toBe('');

    const result2 = hydrateSocialData('https://example.com/user');
    expect(result2.handle).toBe('');
  });

  it('hydrates urls with www. prefix', () => {
    const hydrated = hydrateSocialData('https://www.instagram.com/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.INSTAGRAM);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates instagram', () => {
    const hydrated = hydrateSocialData('https://instagram.com/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.INSTAGRAM);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates twitter', () => {
    const hydrated = hydrateSocialData('https://x.com/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.TWITTER);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates linkedin with /in/ prefix', () => {
    const hydrated = hydrateSocialData('https://linkedin.com/in/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.LINKEDIN);
    expect(hydrated.handle).toBe('qrcraftly');

    const hydratedWww = hydrateSocialData('https://www.linkedin.com/in/qrcraftly');
    expect(hydratedWww.platform).toBe(SocialPlatform.LINKEDIN);
    expect(hydratedWww.handle).toBe('qrcraftly');
  });

  it('hydrates youtube with @ handle', () => {
    const hydrated = hydrateSocialData('https://youtube.com/@qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.YOUTUBE);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates facebook', () => {
    const hydrated = hydrateSocialData('https://facebook.com/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.FACEBOOK);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates whatsapp wa.me links with and without message', () => {
    const hydratedNoMsg = hydrateSocialData('https://wa.me/15551234567');
    expect(hydratedNoMsg.platform).toBe(SocialPlatform.WHATSAPP);
    expect(hydratedNoMsg.handle).toBe('15551234567');
    expect(hydratedNoMsg.message).toBeUndefined();

    const hydratedWithMsg = hydrateSocialData('https://wa.me/15551234567?text=Hello%20World%0ANext%20Line');
    expect(hydratedWithMsg.platform).toBe(SocialPlatform.WHATSAPP);
    expect(hydratedWithMsg.handle).toBe('15551234567');
    expect(hydratedWithMsg.message).toBe('Hello World\nNext Line');

    // The Social form builds wa.me links, so a generic whatsapp.com link is not one it can rebuild.
    const hydratedCom = hydrateSocialData('https://whatsapp.com/15551234567');
    expect(hydratedCom.handle).toBe('');
  });

  it('keeps lossy WhatsApp links classified as QRType.URL', () => {
    const lossyInputs = [
      'https://api.whatsapp.com/send?phone=15551234567&text=Hello&utm_source=qr&app_absent=0',
      'https://wa.me/15551234567?utm_source=qr',
      'https://wa.me/15551234567?text=%20Hi%20',
      'https://wa.me/15551234567?text=%20',
      'https://wa.me/15551234567?text=C++',
    ];

    for (const input of lossyInputs) {
      expect(identifyProtocol(input)).toBe(QRType.URL);
      expect(hydrateSocialData(input).handle).toBe('');
    }
  });

  it('round-trips multi-line whatsapp message exact URL', () => {
    const link = 'https://wa.me/15551234567?text=Hello%20World%0ANext%20Line';
    expect(identifyProtocol(link)).toBe(QRType.SOCIAL);
    const hydrated = hydrateSocialData(link);
    expect(hydrated).toEqual({
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
      message: 'Hello World\nNext Line',
    });
    expect(constructSocialString(hydrated)).toBe(link);
  });

  it('constructs whatsapp URLs with encoded pre-filled messages', () => {
    const noMsg = constructSocialString({
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
    });
    expect(noMsg).toBe('https://wa.me/15551234567');

    const emptyMsg = constructSocialString({
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
      message: '   ',
    });
    expect(emptyMsg).toBe('https://wa.me/15551234567');

    const withMsg = constructSocialString({
      platform: SocialPlatform.WHATSAPP,
      handle: '15551234567',
      message: 'Hello World!\nInquiry #101',
    });
    expect(withMsg).toBe('https://wa.me/15551234567?text=Hello%20World!%0AInquiry%20%23101');
  });

  it('hydrates github', () => {
    const hydrated = hydrateSocialData('https://github.com/qrcraftly');
    expect(hydrated.platform).toBe(SocialPlatform.GITHUB);
    expect(hydrated.handle).toBe('qrcraftly');
  });

  it('hydrates handle fallback', () => {
    const hydrated = hydrateSocialData('https://instagram.com/');
    expect(hydrated.handle).toBe('');
    const hydrated2 = hydrateSocialData('https://x.com/');
    expect(hydrated2.handle).toBe('');
    const hydrated3 = hydrateSocialData('https://tiktok.com/');
    expect(hydrated3.handle).toBe('');
  });

  it('handles unknown platform', () => {
    const data = {
      platform: 'UNKNOWN' as SocialPlatform,
      handle: 'qrcraftly',
    };
    const str = constructSocialString(data);
    expect(str).toBe('');
  });

  it('normalizes valid handles and rejects malformed paths, queries, and fragments', () => {
    // strips leading @ sign
    expect(
      constructSocialString({ platform: SocialPlatform.INSTAGRAM, handle: '@username' })
    ).toBe('https://instagram.com/username');

    // rejects path-injection characters (slashes on non-platform hosts)
    expect(
      constructSocialString({ platform: SocialPlatform.INSTAGRAM, handle: 'user/../../etc' })
    ).toBe('');
    expect(
      socialInputError({ platform: SocialPlatform.INSTAGRAM, handle: 'user/../../etc' })
    ).toEqual(expect.any(String));

    // rejects query string characters on bare handles
    expect(
      constructSocialString({ platform: SocialPlatform.INSTAGRAM, handle: 'user?x=1' })
    ).toBe('');
    expect(
      socialInputError({ platform: SocialPlatform.INSTAGRAM, handle: 'user?x=1' })
    ).toEqual(expect.any(String));

    // rejects hash characters on bare handles
    expect(
      constructSocialString({ platform: SocialPlatform.INSTAGRAM, handle: 'user#fragment' })
    ).toBe('');
    expect(
      socialInputError({ platform: SocialPlatform.INSTAGRAM, handle: 'user#fragment' })
    ).toEqual(expect.any(String));

    // allows underscores, hyphens, and periods
    expect(
      constructSocialString({
        platform: SocialPlatform.INSTAGRAM,
        handle: 'user_name.test-123',
      })
    ).toBe('https://instagram.com/user_name.test-123');
  });

  it.each([
    [SocialPlatform.INSTAGRAM, 'https://www.instagram.com/jane.doe/', 'https://www.instagram.com/jane.doe/'],
    [SocialPlatform.INSTAGRAM, 'http://instagram.com/jane', 'https://instagram.com/jane'],
    [SocialPlatform.TWITTER, 'https://twitter.com/jack', 'https://twitter.com/jack'],
    [SocialPlatform.TWITTER, 'x.com/jack', 'https://x.com/jack'],
    [SocialPlatform.TIKTOK, 'https://www.tiktok.com/@creator', 'https://www.tiktok.com/@creator'],
    [SocialPlatform.TIKTOK, 'tiktok.com/@creator', 'https://tiktok.com/@creator'],
    [SocialPlatform.TIKTOK, '@creator', 'https://tiktok.com/@creator'],
    [SocialPlatform.LINKEDIN, 'https://www.linkedin.com/company/acme', 'https://www.linkedin.com/company/acme'],
    [SocialPlatform.LINKEDIN, 'linkedin.com/company/acme', 'https://linkedin.com/company/acme'],
    [SocialPlatform.LINKEDIN, 'https://linkedin.com/in/jane-doe', 'https://linkedin.com/in/jane-doe'],
    [SocialPlatform.YOUTUBE, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    [SocialPlatform.YOUTUBE, 'https://youtu.be/dQw4w9WgXcQ?t=42', 'https://youtu.be/dQw4w9WgXcQ?t=42'],
    [SocialPlatform.YOUTUBE, 'youtube.com/@mkbhd', 'https://youtube.com/@mkbhd'],
    [SocialPlatform.FACEBOOK, 'https://fb.com/zuck', 'https://fb.com/zuck'],
    [SocialPlatform.FACEBOOK, 'https://m.facebook.com/zuck', 'https://m.facebook.com/zuck'],
    [SocialPlatform.GITHUB, 'https://github.com/fderuiter/QRCraftly-web', 'https://github.com/fderuiter/QRCraftly-web'],
    [SocialPlatform.WHATSAPP, '+1 (555) 123-4567', 'https://wa.me/15551234567'],
    [SocialPlatform.WHATSAPP, 'https://wa.me/15551234567', 'https://wa.me/15551234567'],
    [SocialPlatform.WHATSAPP, 'http://wa.me/+1-555-123-4567', 'https://wa.me/15551234567'],
    [SocialPlatform.WHATSAPP, 'wa.me/15551234567', 'https://wa.me/15551234567'],
  ] as const)('accepts pasted URLs and formatted values for %s: %s', (platform, handle, expected) => {
    expect(socialInputError({ platform, handle })).toBeUndefined();
    expect(constructSocialString({ platform, handle })).toBe(expected);
  });

  it('preserves WhatsApp pre-filled message when pasting wa.me links or formatted numbers', () => {
    expect(
      constructSocialString({
        platform: SocialPlatform.WHATSAPP,
        handle: '+1 (555) 123-4567',
        message: 'Hello World!',
      })
    ).toBe('https://wa.me/15551234567?text=Hello%20World!');

    expect(
      constructSocialString({
        platform: SocialPlatform.WHATSAPP,
        handle: 'https://wa.me/15551234567',
        message: 'Line 1\nLine 2',
      })
    ).toBe('https://wa.me/15551234567?text=Line%201%0ALine%202');
  });

  it.each([
    [SocialPlatform.INSTAGRAM, 'https://x.com/jane'],
    [SocialPlatform.TWITTER, 'https://instagram.com/jane'],
    [SocialPlatform.TIKTOK, 'https://example.com/@jane'],
    [SocialPlatform.LINKEDIN, 'https://github.com/acme'],
    [SocialPlatform.YOUTUBE, 'https://example.com/watch?v=123'],
    [SocialPlatform.FACEBOOK, 'https://example.com/zuck'],
    [SocialPlatform.WHATSAPP, 'https://example.com/15551234567'],
    [SocialPlatform.GITHUB, 'https://github.com.evil.example/jane'],
  ] as const)('rejects host mismatches for %s: %s', (platform, handle) => {
    expect(socialInputError({ platform, handle })).toEqual(expect.any(String));
    expect(constructSocialString({ platform, handle })).toBe('');
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
  ])('rejects unsafe scheme %s across all platforms', (unsafe) => {
    for (const platform of Object.values(SocialPlatform)) {
      expect(socialInputError({ platform, handle: unsafe })).toBe(
        'Unsafe URL scheme or malicious protocol detected.'
      );
      expect(constructSocialString({ platform, handle: unsafe })).toBe('');
    }
  });

  it('rejects invalid WhatsApp phone numbers and empty wa.me links', () => {
    for (const bad of ['abc', '+++', 'https://wa.me/', 'https://wa.me/abc', 'wa.me']) {
      expect(socialInputError({ platform: SocialPlatform.WHATSAPP, handle: bad })).toEqual(expect.any(String));
      expect(constructSocialString({ platform: SocialPlatform.WHATSAPP, handle: bad })).toBe('');
    }
  });

  it('validates constructed social payloads through SocialContract.validate', () => {
    expect(validatePayload('https://instagram.com/jane', QRType.SOCIAL)).toEqual([]);
    expect(validatePayload('https://linkedin.com/company/acme', QRType.SOCIAL)).toEqual([]);
    expect(validatePayload('https://wa.me/15551234567?text=Hello%20World', QRType.SOCIAL)).toEqual([]);
    expect(validatePayload('https://youtube.com/watch?v=dQw4w9WgXcQ', QRType.SOCIAL)).toEqual([]);
    expect(validatePayload('https://example.com/jane', QRType.SOCIAL)).not.toEqual([]);
    expect(validatePayload('https://github.com/', QRType.SOCIAL)).not.toEqual([]);
    expect(validatePayload('https://wa.me/abc', QRType.SOCIAL)).not.toEqual([]);
  });

  it('leaves an http profile link as a Website code so its scheme survives (#1481)', () => {
    expect(identifyProtocol('http://github.com/fderuiter')).not.toBe(QRType.SOCIAL);
    expect(identifyProtocol('https://github.com/fderuiter')).toBe(QRType.SOCIAL);
  });

  describe('Threads, Bluesky, and Telegram platforms', () => {
    it.each([
      [SocialPlatform.THREADS, '@jane.doe', 'https://threads.net/@jane.doe', 'jane.doe'],
      [SocialPlatform.THREADS, 'https://www.threads.net/@jane.doe', 'https://www.threads.net/@jane.doe', 'jane.doe'],
      [SocialPlatform.THREADS, 'https://threads.com/@jane.doe', 'https://threads.com/@jane.doe', 'jane.doe'],
      [SocialPlatform.BLUESKY, 'alice.bsky.social', 'https://bsky.app/profile/alice.bsky.social', 'alice.bsky.social'],
      [SocialPlatform.BLUESKY, 'https://bsky.app/profile/alice.bsky.social', 'https://bsky.app/profile/alice.bsky.social', 'alice.bsky.social'],
      [SocialPlatform.TELEGRAM, '@mychannel', 'https://t.me/mychannel', 'mychannel'],
      [SocialPlatform.TELEGRAM, 'https://t.me/mychannel', 'https://t.me/mychannel', 'mychannel'],
      [SocialPlatform.TELEGRAM, 'https://telegram.me/mychannel', 'https://telegram.me/mychannel', 'mychannel'],
    ] as const)('constructs, identifies, and hydrates %s (%s)', (platform, input, expectedUrl, expectedHandle) => {
      expect(socialInputError({ platform, handle: input })).toBeUndefined();
      const constructed = constructSocialString({ platform, handle: input });
      expect(constructed).toBe(expectedUrl);
      expect(identifyProtocol(constructed)).toBe(QRType.SOCIAL);
      expect(hydrateSocialData(constructed)).toEqual({ platform, handle: expectedHandle });
      expect(validatePayload(constructed, QRType.SOCIAL)).toEqual([]);
    });

    it('keeps non-profile Telegram links classified as QRType.URL', () => {
      expect(identifyProtocol('https://t.me/joinchat/abc123')).toBe(QRType.URL);
      expect(identifyProtocol('https://t.me/share/url?url=https://example.com')).toBe(QRType.URL);
    });

    it('exports socialPlatformForHost from qr-payload index and resolves all supported hosts', () => {
      expect(socialPlatformForHost('www.threads.net')).toBe(SocialPlatform.THREADS);
      expect(socialPlatformForHost('threads.com')).toBe(SocialPlatform.THREADS);
      expect(socialPlatformForHost('bsky.app')).toBe(SocialPlatform.BLUESKY);
      expect(socialPlatformForHost('t.me')).toBe(SocialPlatform.TELEGRAM);
      expect(socialPlatformForHost('telegram.me')).toBe(SocialPlatform.TELEGRAM);
      expect(socialPlatformForHost('m.github.com')).toBe(SocialPlatform.GITHUB);
      expect(socialPlatformForHost('example.com')).toBeNull();
    });
  });
});
