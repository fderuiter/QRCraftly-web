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

import { generateQRPdf, generateQRSvg, convertSvgToPdf, renderSceneToPdf, MissingImageError, PayloadRejectedError } from '../index';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { EyeShape, type QRConfig, QRType } from '@/packages/core/types';
import { readPdfContentStream } from '../../../../tests/fixtures/pdfRaster';
import { PARITY_CASES } from './exportCases';

describe('PDF Vector Export', () => {
  it('generates a valid PDF document with standard structure and xref table', async () => {
    const pdfBytes = await generateQRPdf(DEFAULT_CONFIG as any);
    expect(pdfBytes).toBeInstanceOf(Uint8Array);

    const pdfStr = new TextDecoder().decode(pdfBytes);
    expect(pdfStr).toContain('%PDF-1.4');
    expect(pdfStr).toContain('/Type /Catalog');
    expect(pdfStr).toContain('/Type /Pages');
    expect(pdfStr).toContain('/Type /Page');
    expect(pdfStr).toContain('/MediaBox');
    expect(pdfStr).toContain('xref');
    expect(pdfStr).toContain('trailer');
    expect(pdfStr).toContain('%%EOF');
  });

  it('includes PDF vector operators for QR code paths in FlateDecode content stream', async () => {
    const pdfBytes = await generateQRPdf(DEFAULT_CONFIG as any);
    const pdfStr = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfStr).toContain('/Filter /FlateDecode');

    const stream = readPdfContentStream(pdfBytes);
    expect(stream).toContain(' m');
    expect(stream).toContain(' l');
    expect(stream).toContain(' rg');
    expect(stream).toMatch(/\nf\*?\n/);
  });

  it('rejects invalid/dangerous QR payload before generating PDF', async () => {
    await expect(
      generateQRPdf({
        ...DEFAULT_CONFIG,
        type: QRType.TEXT,
        value: 'javascript:alert(1)',
      } as any)
    ).rejects.toBeInstanceOf(PayloadRejectedError);
  });

  it('convertSvgToPdf converts SVG elements to PDF page stream operators', async () => {
    const sampleSvg = `<svg width="400" height="400"><path d="M 0 0 L 50 0 L 50 50 Z" fill="#0000ff"/><text x="100" y="100" fill="#000000" font="16px sans-serif">PDF TEST</text></svg>`;
    const pdfBytes = await convertSvgToPdf(sampleSvg);
    const pdfStr = new TextDecoder('latin1').decode(pdfBytes);
    const stream = readPdfContentStream(pdfBytes);

    expect(pdfStr).toContain('/MediaBox [0 0 400 400]');
    expect(pdfStr).toContain('/Filter /FlateDecode');
    expect(stream).toContain('0 0 m');
    expect(stream).toContain('50 0 l');
    expect(stream).toContain('0 0 1 rg');
    expect(stream).toContain('(PDF TEST) Tj');
  });

  it('converts SVG paths containing H, h, V, v, and Z subpath resets to PDF operators', async () => {
    const sampleSvg = `<svg width="200" height="200"><path d="M 10 10 H 50 v 20 h -10 V 10 Z m 5 5 h 10" fill="#000000"/></svg>`;
    const pdfBytes = await convertSvgToPdf(sampleSvg);
    const stream = readPdfContentStream(pdfBytes);

    expect(stream).toContain('10 10 m');
    expect(stream).toContain('50 10 l');
    expect(stream).toContain('50 30 l');
    expect(stream).toContain('40 30 l');
    expect(stream).toContain('40 10 l');
    expect(stream).toContain('h');
    expect(stream).toContain('15 15 m');
    expect(stream).toContain('25 15 l');
  });

  describe('file structure and fidelity (#1362)', () => {
    /** Reads the file byte for byte (latin1 maps each byte to one character). */
    const bytesOf = (pdf: Uint8Array) => new TextDecoder('latin1').decode(pdf);

    /** Checks that every xref entry and stream length points at the right byte. */
    const expectByteExactXref = (pdf: Uint8Array) => {
      const file = bytesOf(pdf);
      const start = Number(/startxref\n(\d+)/.exec(file)?.[1]);
      expect(file.slice(start, start + 4)).toBe('xref');
      const lines = file.slice(start).split(/\r?\n/);
      const count = Number(lines[1].split(' ')[1]);
      for (let id = 1; id < count; id++) {
        const offset = Number(lines[2 + id].slice(0, 10));
        expect(file.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
      }
      for (const match of file.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
        const end = (match.index ?? 0) + match[0].length + Number(match[1]);
        expect(file.slice(end, end + 10)).toBe('\nendstream');
      }
    };

    const square = (fill: string) => `<path d="M 0 0 L 100 0 L 100 100 L 0 100 Z" fill="${fill}"/>`;
    const opaqueDecoder = async (_href: string, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4).fill(255),
    });

    it('counts xref offsets and stream lengths in bytes, including accented text', async () => {
      const svg = `<svg width="200" height="200">${square('#000')}<text x="10" y="20" font="bold 12px sans-serif">Scannez-moi é ü</text></svg>`;
      expectByteExactXref(await convertSvgToPdf(svg));
      expectByteExactXref(await generateQRPdf(DEFAULT_CONFIG as any));
    });

    it('writes accented text in WinAnsi so it is not garbled', async () => {
      const pdf = await convertSvgToPdf(`<svg width="200" height="50"><text x="0" y="20" font="12px sans-serif">Café ü 中</text></svg>`);
      expect(bytesOf(pdf)).toContain('/Encoding /WinAnsiEncoding');
      expect(readPdfContentStream(pdf)).toContain('(Caf\\351 \\374 ?) Tj');
    });

    it('moves the baseline for dominant-baseline and centres text with font metrics', async () => {
      const svg = `<svg width="200" height="200"><text x="100" y="100" font="20px sans-serif" text-anchor="middle" dominant-baseline="middle">HI</text></svg>`;
      const stream = readPdfContentStream(await convertSvgToPdf(svg));
      // "HI" in Helvetica is 722 + 278 = 1000/1000 em, so 20 units wide; the em-box middle sits 0.2555 em above the baseline.
      expect(stream).toContain('1 0 0 -1 90 105.11 Tm');
    });

    it('keeps radial gradients radial, with every stop and the gradient transform', async () => {
      const svg = `<svg width="100" height="100"><defs><radialGradient id="g" cx="50" cy="50" r="40" fx="50" fy="50" gradientUnits="userSpaceOnUse" gradientTransform="matrix(1 0 0 2 0 0)"><stop offset="0%" stop-color="#ff0000"/><stop offset="50%" stop-color="#00ff00"/><stop offset="100%" stop-color="#0000ff"/></radialGradient></defs>${square('url(#g)')}</svg>`;
      const pdf = await convertSvgToPdf(svg);
      const file = bytesOf(pdf);
      expect(file).toContain('/ShadingType 3');
      expect(file).toContain('/Coords [50 50 0 50 50 40]');
      expect(file).toContain('/FunctionType 3');
      expect(file).toContain('/Bounds [0.5]');
      expect(readPdfContentStream(pdf)).toMatch(/W n\n1 0 0 2 0 0 cm\n\/Sh1 sh/);
    });

    it('embeds logos as images with their transparency', async () => {
      const decode = async (_href: string, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4).fill(200);
        data[3] = 0;
        return { width, height, data };
      };
      const svg = `<svg width="100" height="100">${square('#fff')}<image href="data:image/png;base64,AA==" x="25" y="25" width="50" height="50"/></svg>`;
      const pdf = await convertSvgToPdf(svg, { decodeImage: decode });
      const file = bytesOf(pdf);
      expect(file).toContain('/Subtype /Image /Width 200 /Height 200');
      expect(file).toContain('/SMask');
      expect(readPdfContentStream(pdf)).toContain('50 0 0 -50 25 75 cm\n/Im1 Do');
      expectByteExactXref(pdf);
    });

    it('leaves out the soft mask for an opaque logo', async () => {
      const svg = `<svg width="100" height="100"><image href="data:image/png;base64,AA==" x="0" y="0" width="10" height="10"/></svg>`;
      const file = bytesOf(await convertSvgToPdf(svg, { decodeImage: opaqueDecoder }));
      expect(file).toContain('/Subtype /Image');
      expect(file).not.toContain('/SMask');
    });

    it('refuses the export instead of dropping a logo it cannot decode', async () => {
      const svg = `<svg width="100" height="100"><image href="data:image/png;base64,AA==" x="0" y="0" width="10" height="10"/></svg>`;
      await expect(
        convertSvgToPdf(svg, { decodeImage: () => Promise.reject(new Error('broken')) })
      ).rejects.toBeInstanceOf(MissingImageError);
    });

    it('strokes a path that is also filled', async () => {
      const svg = `<svg width="100" height="100"><path d="M 0 0 L 10 0 L 10 10 Z" fill="#ff0000" stroke="#0000ff" stroke-width="2"/></svg>`;
      const stream = readPdfContentStream(await convertSvgToPdf(svg));
      expect(stream).toMatch(/f\n0 0 1 RG\n2 w\n0 0 m\n10 0 l\n10 10 l\nh\nS/);
    });

    it('emits CMYK operators k and K when colorSpace is cmyk', async () => {
      const svg = `<svg width="100" height="100"><path d="M 0 0 L 10 0 L 10 10 Z" fill="#ff0000" stroke="#0000ff" stroke-width="2"/><text x="10" y="10" fill="#00ff00">CMYK</text></svg>`;
      const stream = readPdfContentStream(await convertSvgToPdf(svg, { colorSpace: 'cmyk' }));
      // Red (#ff0000) fill -> C:0 M:1 Y:1 K:0 -> "0 1 1 0 k"
      expect(stream).toContain('0 1 1 0 k');
      // Blue (#0000ff) stroke -> C:1 M:1 Y:0 K:0 -> "1 1 0 0 K"
      expect(stream).toContain('1 1 0 0 K');
      // Green (#00ff00) text -> C:1 M:0 Y:1 K:0 -> "1 0 1 0 k"
      expect(stream).toContain('1 0 1 0 k');
    });

    it('embeds image XObjects as /DeviceCMYK when colorSpace is cmyk', async () => {
      const svg = `<svg width="100" height="100"><image href="data:image/png;base64,AA==" x="0" y="0" width="10" height="10"/></svg>`;
      const file = bytesOf(await convertSvgToPdf(svg, { decodeImage: opaqueDecoder, colorSpace: 'cmyk' }));
      expect(file).toContain('/ColorSpace /DeviceCMYK');
    });

    it('falls back to an uncompressed page stream when CompressionStream is unavailable', async () => {
      const origCompressionStream = globalThis.CompressionStream;
      vi.stubGlobal('CompressionStream', undefined);
      try {
        const pdf = await generateQRPdf(DEFAULT_CONFIG as QRConfig);
        const file = bytesOf(pdf);
        expect(file).not.toContain('/Filter /FlateDecode');
        expectByteExactXref(pdf);
        expect(readPdfContentStream(pdf)).toContain('1 0 0 -1 0 1080 cm');
      } finally {
        vi.stubGlobal('CompressionStream', origCompressionStream);
      }
    });
  });
});

describe('PDF eye shapes', () => {
  it('draws a circle frame and a leaf ball differently from the pattern eyes', async () => {
    const base: QRConfig = { ...DEFAULT_CONFIG };
    const defaultPdf = await generateQRPdf(base);
    const shaped = await generateQRPdf({ ...base, eyeFrameShape: EyeShape.CIRCLE, eyeBallShape: EyeShape.LEAF });
    expect(shaped.length).toBeGreaterThan(0);
    expect(readPdfContentStream(shaped)).not.toBe(readPdfContentStream(defaultPdf));
  });

  it.each(['linear', 'radial'] as const)('emits a single shared /Sh1 PDF shading across modules and finder patterns when isCustomEyeColor is false', async (gradientType) => {
    const pdfBytes = await generateQRPdf({
      ...DEFAULT_CONFIG,
      fgColor: '#0f172a',
      eyeColor: '#0f172a',
      isCustomEyeColor: false,
      gradientType,
      gradientAngle: 60,
      gradientColorStops: [
        { offset: 0, color: '#0f172a' },
        { offset: 1, color: '#2563eb' },
      ],
    });
    const pdfStr = new TextDecoder('latin1').decode(pdfBytes);
    const stream = readPdfContentStream(pdfBytes);

    const sh1Matches = stream.match(/\/Sh1 sh/g) ?? [];
    expect(sh1Matches.length).toBeGreaterThanOrEqual(7);
    expect(pdfStr).not.toContain('/Sh2');
  });
});

describe('Direct SvgScene PDF export parity and DOMParser avoidance', () => {
  const decodeImage = async (_href: string, width: number, height: number) => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(128),
  });

  it.each(PARITY_CASES)('matches convertSvgToPdf(generateQRSvg) for $name', async ({ config, colorSpace }) => {
    const opts = { decodeImage, colorSpace };
    const [directPdf, viaSvgPdf] = await Promise.all([
      generateQRPdf(config, opts),
      generateQRSvg(config).then((svg) => convertSvgToPdf(svg, opts)),
    ]);
    expect(readPdfContentStream(directPdf)).toBe(readPdfContentStream(viaSvgPdf));
    expect(directPdf).toEqual(viaSvgPdf);
  });

  it('invokes DOMParser zero times during generateQRPdf when no custom SVG logo is present', async () => {
    const parseSpy = vi.spyOn(globalThis.DOMParser.prototype, 'parseFromString');
    try {
      await generateQRPdf(DEFAULT_CONFIG as QRConfig);
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('still sanitizes user-supplied SVG logos during generateQRPdf', async () => {
    const unsafeSvgLogo = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>')}`;
    const seenHrefs: string[] = [];
    await generateQRPdf(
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
    expect(decodedLogo).toContain('<rect');
  });

  it('exports renderSceneToPdf for direct SvgScene rendering', async () => {
    const pdf = await renderSceneToPdf({
      width: 100,
      height: 100,
      title: 'Direct Scene',
      elements: [
        {
          kind: 'path',
          d: 'M 0 0 L 10 0 L 10 10 Z',
          fill: { color: { r: 1, g: 0, b: 0 } },
          evenOdd: false,
          stroke: null,
          matrix: null,
          clips: [],
        },
      ],
    });
    expect(readPdfContentStream(pdf)).toContain('1 0 0 rg');
    expect(readPdfContentStream(pdf)).toContain('10 10 l');
  });

  it('preserves aspect ratio for wide (400x100) and tall (100x400) logos in PDF output (#1999)', async () => {
    const decodeImage = async (_href: string, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4).fill(255),
    });
    const wideSvg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100" fill="#000"/></svg>')}`;
    const tallSvg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 400"><rect width="100" height="400" fill="#000"/></svg>')}`;

    const wideStream = readPdfContentStream(await generateQRPdf({ ...DEFAULT_CONFIG, logoUrl: wideSvg }, { decodeImage }));
    const wideMatch = /([\d.]+) 0 0 -([\d.]+) [\d.]+ [\d.]+ cm\n\/Im1 Do/.exec(wideStream);
    expect(wideMatch).not.toBeNull();
    expect(Number(wideMatch![1]) / Number(wideMatch![2])).toBeCloseTo(4, 2);

    const tallStream = readPdfContentStream(await generateQRPdf({ ...DEFAULT_CONFIG, logoUrl: tallSvg }, { decodeImage }));
    const tallMatch = /([\d.]+) 0 0 -([\d.]+) [\d.]+ [\d.]+ cm\n\/Im1 Do/.exec(tallStream);
    expect(tallMatch).not.toBeNull();
    expect(Number(tallMatch![1]) / Number(tallMatch![2])).toBeCloseTo(0.25, 2);
  });

  it('reuses predecodedImages and pre-deflated streams in renderSceneToPdf without calling decodeImage', async () => {
    const href = 'data:image/png;base64,CC==';
    const decodeSpy = vi.fn();
    const predecodedImages = new Map([
      [
        href,
        {
          width: 2,
          height: 2,
          rgb: new Uint8Array(12).fill(0x40),
          alpha: new Uint8Array([255, 128, 255, 0]),
          deflatedRgb: new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
          deflatedAlpha: new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
        },
      ],
    ]);

    const pdf = await renderSceneToPdf(
      {
        width: 100,
        height: 100,
        title: 'Predecoded PDF',
        elements: [{ kind: 'image', href, x: 5, y: 5, width: 10, height: 10, matrix: null, clips: [] }],
      },
      { decodeImage: decodeSpy, predecodedImages }
    );

    expect(decodeSpy).not.toHaveBeenCalled();
    const pdfStr = new TextDecoder('latin1').decode(pdf);
    expect(pdfStr).toContain('/Subtype /Image /Width 2 /Height 2');
    expect(pdfStr).toContain('/SMask');

    await expect(
      renderSceneToPdf(
        {
          width: 100,
          height: 100,
          title: 'Missing Predecoded PDF',
          elements: [{ kind: 'image', href: 'data:image/png;base64,MISSING', x: 0, y: 0, width: 10, height: 10, matrix: null, clips: [] }],
        },
        { decodeImage: decodeSpy, predecodedImages }
      )
    ).rejects.toBeInstanceOf(MissingImageError);
  });
});
