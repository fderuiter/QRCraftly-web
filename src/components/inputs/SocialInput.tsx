import React, { useEffect, useState } from 'react';
import { QRType } from '@/packages/core/types';
import { type SocialData, SocialPlatform } from '@/packages/qr-payload/core';
import { SocialContract, socialInputError, socialPlatformForHost } from '@/packages/qr-payload/social';
import type { InputRuntime } from './inputRuntimes';
import { TextField, SelectField, TextAreaField } from '../ui/FormFields';
import { FormBlock } from '../ui/FormBlock';

/** Payload contract and form validator co-located with the Social input chunk. */
export const socialInputRuntime: InputRuntime<typeof QRType.SOCIAL> = {
  type: QRType.SOCIAL,
  contract: SocialContract,
  validate: (social) => socialInputError(social) ?? null,
};

interface SocialInputProps {
  data: SocialData;
  onChange: (updates: Partial<SocialData>) => void;
}

let yt: typeof import('@/packages/qr-payload/youtube') | null = null;

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

const detectPlatformFromPastedUrl = (raw: string): SocialPlatform | null => {
  const trimmed = raw.trim();
  if (!trimmed || (!URL_SCHEME_PATTERN.test(trimmed) && !trimmed.includes('/'))) {
    return null;
  }
  try {
    const parsed = new URL(URL_SCHEME_PATTERN.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return socialPlatformForHost(parsed.hostname);
  } catch {
    return null;
  }
};

export const SocialInput: React.FC<SocialInputProps> = ({ data, onChange }) => {
  const isYt = data.platform === SocialPlatform.YOUTUBE;
  const isWa = data.platform === SocialPlatform.WHATSAPP;
  const [, setLoaded] = useState(false);
  // A half-typed profile link is not yet on its network's host, so its error waits for blur.
  const [blurred, setBlurred] = useState(false);

  useEffect(() => {
    if (isYt && !yt) {
      import('@/packages/qr-payload/youtube').then((m) => {
        yt = m;
        setLoaded(true);
      });
    }
  }, [isYt]);

  const handleLabel = isWa
    ? 'Phone Number'
    : isYt
      ? yt?.YT_LABEL || 'Username / Channel / Video Link'
      : 'Username / Handle';
  const handlePlaceholder = isWa
    ? '+1 (555) 123-4567 or wa.me/15551234567'
    : isYt
      ? yt?.YT_PLACEHOLDER || '@channel, video link, or channel ID'
      : '@username or profile link';
  const handleError = blurred ? socialInputError(data) : undefined;

  return (
    <FormBlock legend="Social Media Profile">
      <SelectField
        id="social-platform"
        label="Platform"
        value={data.platform}
        onChange={(e) => {
          const nextPlatform = Object.values(SocialPlatform).find((p) => p === e.target.value);
          if (nextPlatform) onChange({ platform: nextPlatform });
        }}
      >
        <option value={SocialPlatform.INSTAGRAM}>Instagram</option>
        <option value={SocialPlatform.TWITTER}>Twitter / X</option>
        <option value={SocialPlatform.TIKTOK}>TikTok</option>
        <option value={SocialPlatform.LINKEDIN}>LinkedIn</option>
        <option value={SocialPlatform.YOUTUBE}>YouTube</option>
        <option value={SocialPlatform.FACEBOOK}>Facebook</option>
        <option value={SocialPlatform.WHATSAPP}>WhatsApp</option>
        <option value={SocialPlatform.GITHUB}>GitHub</option>
        <option value={SocialPlatform.THREADS}>Threads</option>
        <option value={SocialPlatform.BLUESKY}>Bluesky</option>
        <option value={SocialPlatform.TELEGRAM}>Telegram</option>
      </SelectField>
      <TextField
        id="social-handle"
        label={handleLabel}
        type={isWa ? 'tel' : 'text'}
        autoComplete={isWa ? 'tel' : undefined}
        placeholder={handlePlaceholder}
        maxLength={256}
        value={data.handle}
        onChange={(e) => {
          const v = e.target.value;
          const detected = detectPlatformFromPastedUrl(v);
          if (detected && detected !== data.platform) {
            const nextHandle =
              detected === SocialPlatform.YOUTUBE && yt ? yt.parseYouTubeInput(v) || v : v;
            setBlurred(false);
            onChange({ platform: detected, handle: nextHandle });
            return;
          }
          onChange({ handle: isYt && yt ? yt.parseYouTubeInput(v) || v : v });
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          const detected = detectPlatformFromPastedUrl(pasted);
          if (detected && detected !== data.platform) {
            e.preventDefault();
            const nextHandle =
              detected === SocialPlatform.YOUTUBE && yt
                ? yt.parseYouTubeInput(pasted) || pasted
                : pasted;
            setBlurred(false);
            onChange({ platform: detected, handle: nextHandle });
          }
        }}
        onBlur={() => setBlurred(true)}
        error={handleError}
        showCharCount
      />
      {isWa && (
        <TextAreaField
          id="social-message"
          label="Pre-filled Message"
          contextualLabel="Optional"
          placeholder="Enter pre-filled message..."
          rows={3}
          maxLength={256}
          value={data.message || ''}
          onChange={(e) => onChange({ message: e.target.value })}
          showCharCount
        />
      )}
    </FormBlock>
  );
};
