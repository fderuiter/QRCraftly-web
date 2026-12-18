import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { EyeShape, type QRConfig, QRStyle, QRType } from '@/packages/core/types';
import { pickStyle } from './styleFields';
import { MAX_STYLE_FILE_BYTES, parseStyleFile, serializeStyle, STYLE_FILE_FORMAT } from './styleFile';

const config = (overrides: Partial<QRConfig> = {}): QRConfig => ({ ...DEFAULT_CONFIG, ...overrides });

describe('style file', () => {
  it('round-trips the style of a config', () => {
    const original = config({ style: QRStyle.SWISS, fgColor: '#112233', bgColor: '#fefefe', eyeColor: '#445566', isBorderEnabled: true, borderSize: 0.1 });
    const parsed = parseStyleFile(serializeStyle(original));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skipped).toBe(0);
    expect({ ...config(), ...parsed.style }).toEqual(expect.objectContaining({ style: QRStyle.SWISS, fgColor: '#112233', bgColor: '#fefefe', eyeColor: '#445566', isBorderEnabled: true, borderSize: 0.1 }));
  });

  it('never writes content or images', () => {
    const text = serializeStyle(
      config({ value: 'https://secret.example/token', type: QRType.WIFI, logoUrl: 'data:image/png;base64,AAAA', borderText: 'private words', templateHeadline: 'headline', mosaicImageUrl: 'data:image/png;base64,BBBB' })
    );
    expect(text).not.toMatch(/secret|token|private words|headline|data:image|logoUrl|value/);
    expect(JSON.parse(text).format).toBe(STYLE_FILE_FORMAT);
  });

  it('ignores content and unknown fields in a file', () => {
    const parsed = parseStyleFile(JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { fgColor: '#000000', value: 'https://evil.example', logoUrl: 'data:x', constructor: 1, __proto__: { polluted: true } } }));
    expect(parsed.ok && Object.keys(parsed.style)).toEqual(['fgColor']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('counts and drops values outside the rules', () => {
    const parsed = parseStyleFile(JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { fgColor: 'red; background:url(x)', style: 'nope', logoSize: 9, borderSize: Number.NaN, isBorderEnabled: 'yes', bgColor: '#ffffff' } }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.style).toEqual({ bgColor: '#ffffff' });
    expect(parsed.skipped).toBe(5);
  });

  it.each([
    ['not json', 'That file is not valid JSON.'],
    ['[]', 'That is not a QRCraftly style file.'],
    [JSON.stringify({ format: 'other', version: 1, style: {} }), 'That is not a QRCraftly style file.'],
    [JSON.stringify({ format: STYLE_FILE_FORMAT, version: 2, style: {} }), 'That style file comes from a newer version of QRCraftly.'],
    [JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: [] }), 'That style file has no settings.'],
    [JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { value: 'x' } }), 'That style file has no usable settings.'],
  ])('refuses %s', (text, reason) => {
    expect(parseStyleFile(text)).toEqual({ ok: false, reason });
  });

  it('refuses a file that is too large', () => {
    expect(parseStyleFile(' '.repeat(MAX_STYLE_FILE_BYTES + 1)).ok).toBe(false);
  });

  it('keeps a transparent background and the eye colours (#1366)', () => {
    const parsed = parseStyleFile(serializeStyle(config({ bgColor: 'transparent', eyeFrameColor: '#123456', eyeBallColor: '#654321' })));
    expect(parsed.ok && parsed.style).toEqual(expect.objectContaining({ bgColor: 'transparent', eyeFrameColor: '#123456', eyeBallColor: '#654321' }));
  });

  it('accepts transparent only for the background', () => {
    const parsed = parseStyleFile(JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { bgColor: 'transparent', fgColor: 'transparent' } }));
    expect(parsed.ok && parsed.style).toEqual({ bgColor: 'transparent' });
  });

  it('round-trips empty and transparent logoBackgroundColor while rejecting empty strings on other colors', () => {
    const autoParsed = parseStyleFile(serializeStyle(config({ logoBackgroundColor: '' })));
    expect(autoParsed.ok).toBe(true);
    if (autoParsed.ok) {
      expect(autoParsed.skipped).toBe(0);
      expect(autoParsed.style.logoBackgroundColor).toBe('');
    }

    const transparentParsed = parseStyleFile(serializeStyle(config({ logoBackgroundColor: 'transparent' })));
    expect(transparentParsed.ok).toBe(true);
    if (transparentParsed.ok) {
      expect(transparentParsed.skipped).toBe(0);
      expect(transparentParsed.style.logoBackgroundColor).toBe('transparent');
    }

    expect(pickStyle({ logoBackgroundColor: '', bgColor: '', fgColor: '' })).toEqual({
      style: { logoBackgroundColor: '' },
      skipped: 2,
    });
  });

  it('round-trips the eye frame and ball shapes', () => {
    const parsed = parseStyleFile(serializeStyle(config({ eyeFrameShape: EyeShape.LEAF, eyeBallShape: EyeShape.CIRCLE })));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skipped).toBe(0);
    expect(parsed.style).toEqual(expect.objectContaining({ eyeFrameShape: 'leaf', eyeBallShape: 'circle' }));
  });

  it('rejects unknown eye shape values and counts them as skipped', () => {
    const parsed = parseStyleFile(
      JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { eyeFrameShape: 'star', eyeBallShape: 42, fgColor: '#000000' } })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.style).toEqual({ fgColor: '#000000' });
    expect(parsed.skipped).toBe(2);
  });

  it('leaves out unset eye shapes and reports no skips for them', () => {
    const text = serializeStyle(config({ eyeFrameShape: undefined, eyeBallShape: undefined }));
    expect(text).not.toMatch(/eyeFrameShape|eyeBallShape/);
    expect(JSON.parse(text).style).not.toHaveProperty('eyeFrameShape');

    expect(pickStyle({ eyeFrameShape: undefined, eyeBallShape: undefined })).toEqual({ style: {}, skipped: 0 });
  });

  it('rejects quietZoneModules below 2 and accepts valid range', () => {
    const invalidZero = parseStyleFile(
      JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { quietZoneModules: 0 } })
    );
    expect(invalidZero.ok).toBe(false);

    const invalidOne = parseStyleFile(
      JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { quietZoneModules: 1 } })
    );
    expect(invalidOne.ok).toBe(false);

    const valid = parseStyleFile(
      JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { quietZoneModules: 2, fgColor: '#000000' } })
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.style.quietZoneModules).toBe(2);
    }
  });

  it('accepts qrcraftly-brand-template export payloads and strips content and image fields', () => {
    const payload = {
      version: '1.0',
      type: 'qrcraftly-brand-template',
      template: {
        id: 'custom-1',
        name: 'Acme Teal',
        config: {
          fgColor: '#0f766e',
          bgColor: '#f0fdf4',
          style: QRStyle.MODERN,
          value: 'https://secret.example',
          type: QRType.URL,
          frameText: 'PRIVATE',
          borderText: 'PRIVATE',
          templateHeadline: 'PRIVATE',
          templateSubtext: 'PRIVATE',
          logoUrl: 'data:image/png;base64,AAAA',
          borderLogoUrl: 'data:image/png;base64,BBBB',
          backgroundImageUrl: 'data:image/png;base64,CCCC',
          mosaicImageUrl: 'data:image/png;base64,DDDD',
          logoSize: 99,
        },
      },
    };
    const parsed = parseStyleFile(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.style).toEqual({ fgColor: '#0f766e', bgColor: '#f0fdf4', style: QRStyle.MODERN });
    expect(parsed.skipped).toBe(1);
  });

  it('accepts bare { name, config } template objects', () => {
    const parsed = parseStyleFile(JSON.stringify({ name: 'Bare Style', config: { fgColor: '#112233', isBorderEnabled: true } }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skipped).toBe(0);
    expect(parsed.style).toEqual({ fgColor: '#112233', isBorderEnabled: true });
  });

  it.each([
    [JSON.stringify({ type: 'qrcraftly-brand-template', template: null }), 'That style file has no settings.'],
    [JSON.stringify({ type: 'qrcraftly-brand-template', template: { name: 'Missing Config' } }), 'That style file has no settings.'],
    [JSON.stringify({ type: 'qrcraftly-brand-template', template: { name: 'Content Only', config: { value: 'https://example.com', logoUrl: 'data:image/png;base64,AA' } } }), 'That style file has no usable settings.'],
    [JSON.stringify({ name: 'Content Only', config: { value: 'https://example.com' } }), 'That style file has no usable settings.'],
  ])('rejects malformed or content-only template payload %s', (text, reason) => {
    expect(parseStyleFile(text)).toEqual({ ok: false, reason });
  });
});
