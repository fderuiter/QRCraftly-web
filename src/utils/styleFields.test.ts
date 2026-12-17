import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import {
  EyeShape,
  QRErrorCorrectionLevel,
  QRStyle,
  QRType,
  SocialFormat,
  TemplateStyle,
  type QRConfig,
} from '@/packages/core/types';
import {
  isStyleAtBaseline,
  MAX_GRADIENT_COLOR_STOPS,
  pickStyle,
  resetStylePatch,
  STYLE_BASELINE,
} from './styleFields';

describe('resetStylePatch and isStyleAtBaseline', () => {
  it('treats DEFAULT_CONFIG and custom content payloads as baseline style', () => {
    expect(isStyleAtBaseline(DEFAULT_CONFIG)).toBe(true);
    expect(
      isStyleAtBaseline({
        ...DEFAULT_CONFIG,
        type: QRType.WIFI,
        value: 'WIFI:T:WPA;S:StudioNet;P:secret;;',
        borderText: 'Keep me',
        templateHeadline: 'Headline',
        templateSubtext: 'Subtext',
      })
    ).toBe(true);
  });

  it('detects customized visual properties, gradients, logos, images, and frame text', () => {
    const cases: Partial<QRConfig>[] = [
      { style: QRStyle.SWISS },
      { fgColor: '#1e293b' },
      { bgColor: 'transparent' },
      { gradientType: 'linear' },
      {
        gradientColorStops: [
          { offset: 0, color: '#000000' },
          { offset: 1, color: '#3b82f6' },
        ],
      },
      { errorCorrectionLevel: QRErrorCorrectionLevel.L },
      { isBorderEnabled: true },
      { socialFormat: SocialFormat.STORY_9_16 },
      { templateStyle: TemplateStyle.MINIMALIST },
      { isCustomEyeColor: true },
      { eyeFrameShape: EyeShape.CIRCLE },
      { logoUrl: 'data:image/png;base64,AAA' },
      { borderLogoUrl: 'data:image/png;base64,BBB' },
      { backgroundImageUrl: 'data:image/png;base64,CCC' },
      { mosaicImageUrl: 'data:image/png;base64,DDD' },
      { frameText: 'SCAN ME' },
      { frameStyle: 'pill' },
    ];

    for (const override of cases) {
      expect(isStyleAtBaseline({ ...DEFAULT_CONFIG, ...override })).toBe(false);
    }
  });

  it('restores every STYLE_BASELINE field and clears media/frame text without touching content', () => {
    const patch = resetStylePatch();

    for (const [key, value] of Object.entries(STYLE_BASELINE)) {
      expect(Reflect.get(patch, key)).toEqual(value);
    }
    expect(patch.logoUrl).toBeNull();
    expect(patch.borderLogoUrl).toBeNull();
    expect(patch.backgroundImageUrl).toBeNull();
    expect(patch.mosaicImageUrl).toBeNull();
    expect(patch.frameText).toBe('');

    for (const contentKey of ['type', 'value', 'borderText', 'templateHeadline', 'templateSubtext']) {
      expect(patch).not.toHaveProperty(contentKey);
    }

    const customized: QRConfig = {
      ...DEFAULT_CONFIG,
      type: QRType.WIFI,
      value: 'WIFI:T:WPA;S:Office;P:pw;;',
      borderText: 'Guest Wi-Fi',
      templateHeadline: 'Welcome',
      templateSubtext: 'Scan to connect',
      style: QRStyle.MODERN,
      fgColor: '#334155',
      bgColor: '#f8fafc',
      eyeColor: '#0f172a',
      isCustomEyeColor: true,
      eyeFrameColor: '#ef4444',
      eyeBallColor: '#3b82f6',
      eyeFrameShape: EyeShape.LEAF,
      eyeBallShape: EyeShape.CIRCLE,
      gradientType: 'radial',
      gradientColorStops: [
        { offset: 0, color: '#334155' },
        { offset: 1, color: '#94a3b8' },
      ],
      gradientAngle: 135,
      isBorderEnabled: true,
      borderSize: 0.1,
      socialFormat: SocialFormat.PORTRAIT_4_5,
      templateStyle: TemplateStyle.SOLID_FRAME,
      templateBgColor: '#111827',
      templateTextColor: '#ffffff',
      logoUrl: 'data:image/png;base64,LOGO',
      borderLogoUrl: 'data:image/png;base64,BORDER',
      backgroundImageUrl: 'data:image/png;base64,BG',
      mosaicImageUrl: 'data:image/png;base64,MOSAIC',
      frameStyle: 'banner',
      frameText: 'CONNECT',
    };

    const reset: QRConfig = { ...customized, ...patch };
    expect(isStyleAtBaseline(reset)).toBe(true);
    expect(reset.type).toBe(QRType.WIFI);
    expect(reset.value).toBe('WIFI:T:WPA;S:Office;P:pw;;');
    expect(reset.borderText).toBe('Guest Wi-Fi');
    expect(reset.templateHeadline).toBe('Welcome');
    expect(reset.templateSubtext).toBe('Scan to connect');
  });
});

describe('pickStyle transparent template background', () => {
  it('preserves templateBgColor: "transparent" without skipping it', () => {
    const result = pickStyle({
      bgColor: 'transparent',
      templateBgColor: 'transparent',
      templateTextColor: '#112233',
    });

    expect(result.skipped).toBe(0);
    expect(result.style).toEqual({
      bgColor: 'transparent',
      templateBgColor: 'transparent',
      templateTextColor: '#112233',
    });
  });

  it('rejects invalid templateBgColor strings while keeping valid transparent or hex values', () => {
    const result = pickStyle({
      templateBgColor: 'not-a-color',
    });

    expect(result.skipped).toBe(1);
    expect(result.style.templateBgColor).toBeUndefined();
  });
});

describe('pickStyle gradientColorStops cap', () => {
  const buildStops = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      offset: count === 1 ? 0 : index / (count - 1),
      color: index % 2 === 0 ? '#112233' : '#334455',
    }));

  it('accepts gradientColorStops up to MAX_GRADIENT_COLOR_STOPS', () => {
    const stops = buildStops(MAX_GRADIENT_COLOR_STOPS);
    const result = pickStyle({
      gradientType: 'linear',
      gradientColorStops: stops,
    });

    expect(result.skipped).toBe(0);
    expect(result.style.gradientType).toBe('linear');
    expect(result.style.gradientColorStops).toEqual(stops);
  });

  it('rejects gradientColorStops exceeding MAX_GRADIENT_COLOR_STOPS and increments skipped', () => {
    const result = pickStyle({
      gradientType: 'linear',
      gradientColorStops: buildStops(MAX_GRADIENT_COLOR_STOPS + 1),
    });

    expect(result.skipped).toBe(1);
    expect(result.style.gradientType).toBe('linear');
    expect(result.style.gradientColorStops).toBeUndefined();
  });
});
