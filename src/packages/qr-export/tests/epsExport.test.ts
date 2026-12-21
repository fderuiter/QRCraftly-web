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

import { describe, it, expect, vi } from 'vitest';
// @ts-expect-error - jsdom type declarations
import { JSDOM } from 'jsdom';

if (typeof globalThis.DOMParser === 'undefined') {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost/',
  });
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.XMLSerializer = dom.window.XMLSerializer;
  globalThis.Node = dom.window.Node;
}

import { generateQREps, generateQRSvg, convertSvgToEps, renderSceneToEps, MissingImageError, PayloadRejectedError } from '../index';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { EyeShape, type QRConfig, QRType } from '@/packages/core/types';
import { PARITY_CASES } from './exportCases';

describe('EPS Vector Export', () => {
  it('generates a valid EPS document with standard headers and footer', async () => {
    const eps = await generateQREps(DEFAULT_CONFIG as any);
    expect(eps).toContain('%!PS-Adobe-3.0 EPSF-3.0');
    expect(eps).toContain('%%BoundingBox: 0 0');
    expect(eps).toContain('%%Creator: QRCraftly');
    expect(eps).toContain('showpage');
    expect(eps).toContain('%%EOF');
  });

  it('includes PostScript path vector commands for QR code modules', async () => {
    const eps = await generateQREps(DEFAULT_CONFIG as any);
    expect(eps).toContain('moveto');
    expect(eps).toContain('lineto');
    expect(eps).toContain('setrgbcolor');
    expect(eps).toContain('fill');
  });

  it('rejects invalid/dangerous QR payload before generating EPS', async () => {
    await expect(
      generateQREps({
        ...DEFAULT_CONFIG,
        type: QRType.TEXT,
        value: 'javascript:alert(1)',
      } as any)
    ).rejects.toBeInstanceOf(PayloadRejectedError);
  });

  it('convertSvgToEps converts SVG paths and text to EPS commands', async () => {
    const sampleSvg = `<svg width="500" height="500"><path d="M 10 10 L 100 10 L 100 100 Z" fill="#ff0000"/><text x="50" y="200" fill="#000000" font="bold 20px sans-serif" text-anchor="middle">TEST</text></svg>`;
    const eps = await convertSvgToEps(sampleSvg);

    expect(eps).toContain('%!PS-Adobe-3.0 EPSF-3.0');
    expect(eps).toContain('%%BoundingBox: 0 0 500 500');
    expect(eps).toContain('10 10 moveto');
    expect(eps).toContain('100 10 lineto');
    expect(eps).toContain('1 0 0 setrgbcolor');
    expect(eps).toContain('/QRHelvetica-Bold findfont 20 scalefont setfont');
    expect(eps).toContain('(TEST) show');
  });

  it('converts SVG paths containing H, h, V, v, and Z subpath resets to PostScript', async () => {
    const sampleSvg = `<svg width="200" height="200"><path d="M 10 10 H 50 v 20 h -10 V 10 Z m 5 5 h 10" fill="#000000"/></svg>`;
    const eps = await convertSvgToEps(sampleSvg);

    expect(eps).toContain('10 10 moveto');
    expect(eps).toContain('50 10 lineto');
    expect(eps).toContain('50 30 lineto');
    expect(eps).toContain('40 30 lineto');
    expect(eps).toContain('40 10 lineto');
    expect(eps).toContain('closepath');
    expect(eps).toContain('15 15 moveto');
    expect(eps).toContain('25 15 lineto');
  });

  describe('fidelity (#1362)', () => {
    const logoSvg = `<svg width="100" height="100"><path d="M 0 0 L 100 0 L 100 100 L 0 100 Z" fill="#ff0000"/><image href="data:image/png;base64,AA==" x="10" y="10" width="80" height="80"/></svg>`;

    it('re-encodes Helvetica to Latin-1 and escapes accented text', async () => {
      const eps = await convertSvgToEps(`<svg width="200" height="50"><text x="0" y="20" font="12px sans-serif">Café-1</text></svg>`);
      expect(eps).toContain('/Encoding ISOLatin1Encoding 256 array copy dup 45 /hyphen put');
      expect(eps).toContain('dup 150 /endash put');
      expect(eps).toContain('dup 128 /Euro put');
      const dashed = await convertSvgToEps(`<svg width="200" height="50"><text x="0" y="20" font="12px sans-serif">A – “B”</text></svg>`);
      expect(dashed).toContain('(A \\226 \\223B\\224) show');
      expect(eps).toContain('(Caf\\351-1) show');
      expect(eps).not.toContain('%%LanguageLevel');
    });

    it('declares LanguageLevel 3 for gradients and keeps every stop of a radial gradient', async () => {
      const svg = `<svg width="100" height="100"><defs><radialGradient id="g" cx="50" cy="50" r="40" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ff0000"/><stop offset="50%" stop-color="#00ff00"/><stop offset="100%" stop-color="#0000ff"/></radialGradient></defs><path d="M 0 0 L 100 0 L 100 100 Z" fill="url(#g)"/></svg>`;
      const eps = await convertSvgToEps(svg);
      expect(eps).toContain('%%LanguageLevel: 3');
      expect(eps).toContain('/ShadingType 3');
      expect(eps).toContain('/Coords [50 50 0 50 50 40]');
      expect(eps).toContain('/Bounds [0.5]');
    });

    it('embeds a transparent logo as a masked image', async () => {
      const decode = async (_href: string, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4).fill(255);
        data[3] = 0;
        return { width, height, data };
      };
      const eps = await convertSvgToEps(logoSvg, { decodeImage: decode });
      expect(eps).toContain('/ImageType 3 /InterleaveType 3');
      expect(eps).toContain('10 10 translate 80 80 scale');
      expect(eps).toContain('%%LanguageLevel: 3');
    });

    it('refuses the export instead of dropping a logo it cannot decode', async () => {
      await expect(convertSvgToEps(logoSvg, { decodeImage: () => Promise.reject(new Error('broken')) })).rejects.toBeInstanceOf(
        MissingImageError
      );
    });

    it('emits CMYK color commands when colorSpace option is cmyk', async () => {
      const sampleSvg = `<svg width="500" height="500"><path d="M 10 10 L 100 10 L 100 100 Z" fill="#ff0000"/><text x="50" y="200" fill="#00ff00" font="bold 20px sans-serif">TEST</text></svg>`;
      const eps = await convertSvgToEps(sampleSvg, { colorSpace: 'cmyk' });

      // Red (#ff0000) converts to CMYK C:0, M:1, Y:1, K:0 -> "0 1 1 0 setcmykcolor"
      expect(eps).toContain('0 1 1 0 setcmykcolor');
      // Green (#00ff00) converts to CMYK C:1, M:0, Y:1, K:0 -> "1 0 1 0 setcmykcolor"
      expect(eps).toContain('1 0 1 0 setcmykcolor');
      expect(eps).not.toContain('setrgbcolor');
    });

    it('emits /DeviceCMYK and 4-component decode array for raster images when colorSpace is cmyk', async () => {
      const decode = async (_href: string, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4).fill(255);
        return { width, height, data };
      };
      const eps = await convertSvgToEps(logoSvg, { decodeImage: decode, colorSpace: 'cmyk' });
      expect(eps).toContain('/DeviceCMYK setcolorspace');
      expect(eps).toContain('/Decode [0 1 0 1 0 1 0 1]');
    });
  });
});

describe('EPS eye shapes', () => {
  it('draws a circle frame and a leaf ball differently from the pattern eyes', async () => {
    const base: QRConfig = { ...DEFAULT_CONFIG };
    const defaultEps = await generateQREps(base);
    const shaped = await generateQREps({ ...base, eyeFrameShape: EyeShape.CIRCLE, eyeBallShape: EyeShape.LEAF });
    expect(shaped.length).toBeGreaterThan(0);
    expect(shaped).not.toBe(defaultEps);
  });

  it.each(['linear', 'radial'] as const)('shares one %s gradient coordinate space across modules and finder patterns when isCustomEyeColor is false', async (gradientType) => {
    const eps = await generateQREps({
      ...DEFAULT_CONFIG,
      fgColor: '#0f172a',
      eyeColor: '#0f172a',
      isCustomEyeColor: false,
      gradientType,
      gradientAngle: 30,
      gradientColorStops: [
        { offset: 0, color: '#0f172a' },
        { offset: 1, color: '#2563eb' },
      ],
    });

    expect(eps).toContain('%%LanguageLevel: 3');
    const shfillMatches = eps.match(/\bshfill\b/g) ?? [];
    // Data module path + 3 finder frames + 3 finder balls all shade with the shared gradient
    expect(shfillMatches.length).toBeGreaterThanOrEqual(7);
    const coordMatches = [...eps.matchAll(/\/Coords \[([^\]]+)\]/g)].map((m) => m[1]);
    expect(new Set(coordMatches).size).toBe(1);
  });
});

describe('Direct SvgScene EPS export parity and DOMParser avoidance', () => {
  const decodeImage = async (_href: string, width: number, height: number) => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(128),
  });

  it.each(PARITY_CASES)('matches convertSvgToEps(generateQRSvg) for $name', async ({ config, colorSpace }) => {
    const opts = { decodeImage, colorSpace };
    const [directEps, viaSvgEps] = await Promise.all([
      generateQREps(config, opts),
      generateQRSvg(config).then((svg) => convertSvgToEps(svg, opts)),
    ]);
    expect(directEps).toBe(viaSvgEps);
  });

  it('invokes DOMParser zero times during generateQREps when no custom SVG logo is present', async () => {
    const parseSpy = vi.spyOn(globalThis.DOMParser.prototype, 'parseFromString');
    try {
      await generateQREps(DEFAULT_CONFIG as QRConfig);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('still sanitizes user-supplied SVG logos during generateQREps', async () => {
    const unsafeSvgLogo = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>')}`;
    const seenHrefs: string[] = [];
    await generateQREps(
      { ...(DEFAULT_CONFIG as QRConfig), logoUrl: unsafeSvgLogo },
      {
        decodeImage: async (href, width, height) => {
          seenHrefs.push(href);
          return decodeImage(href, width, height);
        },
      }
    );
    expect(seenHrefs).toHaveLength(1);
    const decodedLogo = atob(seenHrefs[0].split(',')[1]);
    expect(decodedLogo).not.toContain('<script');
    expect(decodedLogo).toContain('<circle');
  });

  it('exports renderSceneToEps for direct SvgScene rendering', async () => {
    const eps = await renderSceneToEps({
      width: 100,
      height: 100,
      title: 'Direct EPS Scene',
      elements: [
        {
          kind: 'path',
          d: 'M 0 0 L 10 0 L 10 10 Z',
          fill: { color: { r: 0, g: 1, b: 0 } },
          evenOdd: false,
          stroke: null,
          matrix: null,
          clips: [],
        },
      ],
    });
    expect(eps).toContain('0 1 0 setrgbcolor');
    expect(eps).toContain('10 10 lineto');
  });

  it('preserves aspect ratio for wide (400x100) and tall (100x400) logos in EPS output (#1999)', async () => {
    const wideSvg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100" fill="#000"/></svg>')}`;
    const tallSvg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 400"><rect width="100" height="400" fill="#000"/></svg>')}`;

    const wideEps = await generateQREps({ ...DEFAULT_CONFIG, logoUrl: wideSvg }, { decodeImage });
    const wideMatch = /[\d.]+ [\d.]+ translate ([\d.]+) ([\d.]+) scale/.exec(wideEps);
    expect(wideMatch).not.toBeNull();
    expect(Number(wideMatch![1]) / Number(wideMatch![2])).toBeCloseTo(4, 2);

    const tallEps = await generateQREps({ ...DEFAULT_CONFIG, logoUrl: tallSvg }, { decodeImage });
    const tallMatch = /[\d.]+ [\d.]+ translate ([\d.]+) ([\d.]+) scale/.exec(tallEps);
    expect(tallMatch).not.toBeNull();
    expect(Number(tallMatch![1]) / Number(tallMatch![2])).toBeCloseTo(0.25, 2);
  });

  it('deduplicates repeated SceneImage entries by href and emits valid LUT hex output', async () => {
    const href = 'data:image/png;base64,AA==';
    const decodeSpy = vi.fn(async (_h: string, width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = i & 0xff;
        data[i + 1] = (i * 3) & 0xff;
        data[i + 2] = 0xab;
        data[i + 3] = 255;
      }
      return { width, height, data };
    });

    const eps = await renderSceneToEps(
      {
        width: 200,
        height: 200,
        title: 'Duplicate Logo Scene',
        elements: [
          { kind: 'image', href, x: 10, y: 10, width: 20, height: 20, matrix: null, clips: [] },
          { kind: 'image', href, x: 100, y: 120, width: 30, height: 30, matrix: null, clips: [] },
        ],
      },
      { decodeImage: decodeSpy }
    );

    expect(decodeSpy).toHaveBeenCalledTimes(1);
    expect(eps.match(/\/qrImg1D \[/g)).toHaveLength(1);
    expect(eps).not.toContain('/qrImg2D');
    expect(eps.match(/\/qrImg1I 0 def/g)?.length).toBeGreaterThanOrEqual(3);
    expect(eps).toContain('10 10 translate 20 20 scale');
    expect(eps).toContain('100 120 translate 30 30 scale');
    const hexBlock = /<([0-9a-f\n]+)>/.exec(eps);
    expect(hexBlock).not.toBeNull();
    const hexDigits = hexBlock ? hexBlock[1].replace(/\n/g, '') : '';
    expect(hexDigits.length).toBeGreaterThan(0);
    expect(hexDigits.length % 2).toBe(0);
  });

  it('reuses predecodedImages in renderSceneToEps without invoking decodeImage', async () => {
    const href = 'data:image/png;base64,BB==';
    const decodeSpy = vi.fn();
    const predecodedImages = new Map([
      [
        href,
        {
          width: 2,
          height: 2,
          rgb: new Uint8Array(12).fill(0x7f),
          alpha: null,
          deflatedRgb: new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
        },
      ],
    ]);

    const eps = await renderSceneToEps(
      {
        width: 100,
        height: 100,
        title: 'Predecoded EPS',
        elements: [{ kind: 'image', href, x: 5, y: 5, width: 10, height: 10, matrix: null, clips: [] }],
      },
      { decodeImage: decodeSpy, predecodedImages }
    );

    expect(decodeSpy).not.toHaveBeenCalled();
    expect(eps).toContain('<789c030000000001>');
    expect(eps).toContain('qrImg1P /FlateDecode filter');
  });
});
