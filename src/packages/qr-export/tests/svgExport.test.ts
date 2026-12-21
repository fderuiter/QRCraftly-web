/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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
// @ts-expect-error - jsdom type declarations might not be installed
import { JSDOM } from 'jsdom';

if (typeof globalThis.DOMParser === 'undefined') {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost/',
  });
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.XMLSerializer = dom.window.XMLSerializer;
  globalThis.Node = dom.window.Node;
  if (typeof globalThis.document === 'undefined') {
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as any;
    globalThis.Image = dom.window.Image as any;
    
    // Attach canvas getContext mock for JSDOM canvas element in node environment
    dom.window.HTMLCanvasElement.prototype.getContext = function (this: any, contextId: string) {
      if (contextId === '2d') {
        if (!this._mockCtx) {
          const width = this.width || 1000;
          const height = this.height || 1000;
          this._mockCtx = {
            canvas: this,
            drawImage: vi.fn(),
            getImageData: vi.fn().mockImplementation((_x: number, _y: number, w: number, h: number) => {
              const data = new Uint8ClampedArray((w || width) * (h || height) * 4);
              return { data, width: w || width, height: h || height };
            }),
            putImageData: vi.fn(),
            createImageData: vi.fn(),
            setTransform: vi.fn(),
            transform: vi.fn(),
            clip: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            rect: vi.fn(),
            fillRect: vi.fn(),
            strokeRect: vi.fn(),
            clearRect: vi.fn(),
            beginPath: vi.fn(),
            closePath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            arc: vi.fn(),
            fill: vi.fn(),
            stroke: vi.fn(),
          };
        }
        return this._mockCtx;
      }
      return null;
    } as any;
  }
}

const { isCanvasScannable } = vi.hoisted(() => ({ isCanvasScannable: vi.fn<(canvas: HTMLCanvasElement) => Promise<boolean>>() }));
vi.mock('@/packages/scannability/scan', () => ({ isCanvasScannable }));

import { generateQRSvg, generateQREps, generateQRPdf, preloadVectorAssets, PayloadRejectedError, validateSvgScannability, preflightLogoCheck } from '../index';
import { rasterizeSvgToCanvas } from '../lib/svgExport';
import { clearAssetCache, getCachedAsset } from '../lib/assetCache';
import * as security from '@/packages/core/security';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { base64ToUtf8, utf8ToBase64 } from '@/packages/core/encoding';
import { EyeShape, QRStyle, type QRConfig, SocialFormat, TemplateStyle, QRType } from '@/packages/core/types';

function parseAndAssertValidSvg(svgString: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const parserErrors = doc.getElementsByTagName('parsererror');
  expect(parserErrors.length).toBe(0);
  return doc;
}

describe('generateQRSvg payload validation (#1152)', () => {
  it.each(['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'itms-services://?action=download-manifest'])(
    'rejects %s',
    async (value) => {
      await expect(generateQRSvg({ ...DEFAULT_CONFIG, type: QRType.TEXT, value })).rejects.toBeInstanceOf(PayloadRejectedError);
    },
  );

  it('lets a trusted caller opt out explicitly', async () => {
    const svg = await generateQRSvg({ ...DEFAULT_CONFIG, type: QRType.TEXT, value: 'javascript:alert(1)' }, { skipPayloadValidation: true });
    expect(svg).toContain('<svg');
  });
});

describe('generateQRSvg', () => {
  it('returns a valid SVG string for a basic URL', async () => {
    const svg = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('includes the correct viewport dimensions for SQUARE_1_1 (1080x1080)', async () => {
    const svg = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1080"');
    expect(svg).toContain('viewBox="0 0 1080 1080"');
  });

  it('encodes foreground colour in generated paths', async () => {
    const config = { ...DEFAULT_CONFIG, fgColor: '#123456' } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('#123456');
  });

  it('encodes background colour in generated paths', async () => {
    const config = { ...DEFAULT_CONFIG, bgColor: '#abcdef' } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('#abcdef');
  });

  it('produces SVG for MODERN style (rounded rects)', async () => {
    const config = { ...DEFAULT_CONFIG, style: QRStyle.MODERN } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('<svg');
    // MODERN uses roundRect which produces Q (quadratic Bezier) path commands
    expect(svg).toContain('Q');
  });

  it('produces SVG for SWISS style (circles)', async () => {
    const config = { ...DEFAULT_CONFIG, style: QRStyle.SWISS } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('<svg');
    // SWISS uses arcs (converted to C commands in SVG path)
    expect(svg).toContain(' C ');
  });

  it('produces SVG for FLUID style (curves)', async () => {
    const config = { ...DEFAULT_CONFIG, style: QRStyle.FLUID } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('<svg');
    expect(svg).toContain('Q ');
  });

  it('produces SVG for GRUNGE style', async () => {
    const config = { ...DEFAULT_CONFIG, style: QRStyle.GRUNGE } as QRConfig;
    const svg = await generateQRSvg(config);
    parseAndAssertValidSvg(svg);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
  });

  it('includes border background when border is enabled', async () => {
    const config: QRConfig = {
      ...DEFAULT_CONFIG as QRConfig,
      isBorderEnabled: true,
      borderSize: 0.05,
      borderColor: '#ff0000',
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('#ff0000');
  });

  it('includes border text when provided', async () => {
    const config: QRConfig = {
      ...DEFAULT_CONFIG as QRConfig,
      isBorderEnabled: true,
      borderSize: 0.05,
      borderText: 'Scan Me',
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('Scan Me');
    expect(svg).toContain('<text');
  });

  it('embeds logo image element when logoUrl is provided', async () => {
    // Mock fetch so toDataUrl returns the URL unchanged
    global.fetch = vi.fn().mockRejectedValue(new Error('no fetch in tests'));

    const config: QRConfig = {
      ...DEFAULT_CONFIG as QRConfig,
      logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('<image');
    expect(svg).toContain('data:image/png;base64,iVBORw0KGgo=');
  });

  it('omits the image if FileReader fails', async () => {
    const originalFileReader = global.FileReader;
    const originalFetch = global.fetch;

    try {
      // Create a mock FileReader that immediately triggers onerror
      class MockFileReader {
        onload: any = null;
        onerror: any = null;
        readAsDataURL() {
          if (this.onerror) {
            this.onerror(new Error('Mocked FileReader error'));
          }
        }
      }

      global.FileReader = MockFileReader as any;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        blob: vi.fn().mockResolvedValue(new Blob(['fake data'], { type: 'image/png' })),
      });

      const config: QRConfig = {
        ...DEFAULT_CONFIG as QRConfig,
        logoUrl: 'http://example.com/logo.png',
      };

      const svg = await generateQRSvg(config);

      expect(svg).not.toContain('<image');
      expect(svg).not.toContain('href="http://example.com/logo.png"');
    } finally {
      global.FileReader = originalFileReader;
      global.fetch = originalFetch;
    }
  });

  it('gracefully handles an empty value string', async () => {
    // qrcode.create() throws for empty input; generateQRSvg should not crash
    const config = { ...DEFAULT_CONFIG, value: '' } as QRConfig;
    // Should reject/throw - wrapped in try/catch by the caller
    await expect(generateQRSvg(config)).rejects.toThrow();
  });

  it('generates a 9:16 SVG with 1080x1920 dimensions', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      socialFormat: SocialFormat.STORY_9_16,
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1920"');
    expect(svg).toContain('viewBox="0 0 1080 1920"');
  });

  it('generates a 4:5 SVG with 1080x1350 dimensions', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      socialFormat: SocialFormat.PORTRAIT_4_5,
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('width="1080"');
    expect(svg).toContain('height="1350"');
    expect(svg).toContain('viewBox="0 0 1080 1350"');
  });

  it('includes template headline text in the SVG when a template is active', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateHeadline: 'My Headline',
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('My Headline');
  });

  it('applies horizontal scaling attributes to long template headlines in the exported SVG', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateHeadline: 'Extremely long headline that goes way beyond normal boundaries and should be compressed horizontally',
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('Extremely long headline that goes way beyond normal boundaries and should be compressed horizontally');
    expect(svg).toContain('textLength=');
    expect(svg).toContain('lengthAdjust="spacingAndGlyphs"');
  });

  it('omits the image if a malicious protocol is used', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      logoUrl: 'javascript:alert("xss")',
    };

    const svg = await generateQRSvg(config);
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('javascript:');
  });

  it('omits the image if a non-image data URL is used', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      logoUrl: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    };

    const svg = await generateQRSvg(config);
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('data:text/html');
  });

  it('omits the image if FileReader fails to read blob', async () => {
    // Mock fetch to successfully return a blob
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(new Blob(['fake data'], { type: 'image/png' })),
    } as any);

    // Mock FileReader to fail when readAsDataURL is called
    const originalFileReader = global.FileReader;
    class MockFileReader {
      onerror: () => void = () => {};
      readAsDataURL() {
        this.onerror();
      }
    }
    global.FileReader = MockFileReader as any;

    try {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: 'https://example.com/fail-logo.png',
      };

      const svg = await generateQRSvg(config);

      // The error should be caught by the try/catch,
      // and it should gracefully omit the external URL entirely.
      expect(svg).not.toContain('<image');
      expect(svg).not.toContain('https://example.com/fail-logo.png');
    } finally {
      global.FileReader = originalFileReader;
      global.fetch = originalFetch;
    }
  });

  it('omits fr attribute for radial gradients in GRADIENT_BLUR visual template background export', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.GRADIENT_BLUR,
    };
    const svg = await generateQRSvg(config);
    expect(svg).toContain('<radialGradient');
    expect(svg).not.toContain('fr=');
  });

  describe('Accessibility tags in exported SVG', () => {
    it('generates correct title and description for a WiFi QR code', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        type: QRType.WIFI,
        value: 'WIFI:T:WPA;S:MyHomeWiFi;P:secretpassword;;',
      };
      const svg = await generateQRSvg(config);
      expect(svg).toContain('<title>WiFi Network QR Code</title>');
      expect(svg).toContain('<desc>MyHomeWiFi</desc>');
    });

    it('generates correct title and description for a URL QR code', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        type: QRType.URL,
        value: 'https://qrcraftly.com/some-page',
      };
      const svg = await generateQRSvg(config);
      expect(svg).toContain('<title>URL QR Code</title>');
      expect(svg).toContain('<desc>https://qrcraftly.com/some-page</desc>');
    });

    it('generates correct title and description for a Contact (vCard) QR code', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        type: QRType.VCARD,
        value: 'BEGIN:VCARD\nVERSION:3.0\nN:Smith;John\nFN:John Smith\nORG:A11y Corp\nEND:VCARD',
      };
      const svg = await generateQRSvg(config);
      expect(svg).toContain('<title>Contact QR Code</title>');
      expect(svg).toContain('<desc>John Smith</desc>');
    });

    it('generates correct title and description for an SMS QR code', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        type: QRType.SMS,
        value: 'SMSTO:+1234567890:Hello there',
      };
      const svg = await generateQRSvg(config);
      expect(svg).toContain('<title>SMS QR Code</title>');
      expect(svg).toContain('<desc>+1234567890</desc>');
    });
  });

  describe('Post-Export Remote Logo Omission Capturing', () => {
    it('triggers onLogoOmitted callback if a remote logo fetch fails (returns null)', async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
      } as any);

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/missing-logo.png',
        };

        const onLogoOmitted = vi.fn();
        await generateQRSvg(config, { onLogoOmitted });

        expect(onLogoOmitted).toHaveBeenCalledTimes(1);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('does NOT trigger onLogoOmitted callback if a remote logo fetch succeeds', async () => {
      const originalFetch = global.fetch;
      const originalFileReader = global.FileReader;

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        blob: () => Promise.resolve(new Blob(['fake image data'], { type: 'image/png' })),
      } as any);

      class MockFileReader {
        onload: () => void = () => {};
        result = 'data:image/png;base64,ZmFrZSBpbWFnZSBkYXRh';
        readAsDataURL() {
          this.onload();
        }
      }
      global.FileReader = MockFileReader as any;

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/success-logo.png',
        };

        const onLogoOmitted = vi.fn();
        await generateQRSvg(config, { onLogoOmitted });

        expect(onLogoOmitted).not.toHaveBeenCalled();
      } finally {
        global.FileReader = originalFileReader;
        global.fetch = originalFetch;
      }
    });

    it('does NOT trigger onLogoOmitted callback if no remote logo is configured', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: '',
      };

      const onLogoOmitted = vi.fn();
      await generateQRSvg(config, { onLogoOmitted });

      expect(onLogoOmitted).not.toHaveBeenCalled();
    });

    it('downloads multiple remote assets concurrently', async () => {
      clearAssetCache();
      const originalFetch = global.fetch;
      const originalFileReader = global.FileReader;

      let inFlight = 0;
      let maxInFlight = 0;
      const requestedUrls: string[] = [];

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        requestedUrls.push(url);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight--;
        return {
          ok: true,
          blob: () => Promise.resolve(new Blob(['fake image data'], { type: 'image/png' })),
        } as any;
      });

      class MockFileReader {
        onload: () => void = () => {};
        result = 'data:image/png;base64,ZmFrZSBpbWFnZSBkYXRh';
        readAsDataURL() {
          this.onload();
        }
      }
      global.FileReader = MockFileReader as any;

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/concurrent-logo.png',
          isBorderEnabled: true,
          borderLogoUrl: 'https://example.com/concurrent-border.png',
        };

        const svg = await generateQRSvg(config);
        expect(svg).toContain('<svg');
        expect(requestedUrls).toEqual([
          'https://example.com/concurrent-logo.png',
          'https://example.com/concurrent-border.png',
        ]);
        expect(maxInFlight).toBe(2);
      } finally {
        global.FileReader = originalFileReader;
        global.fetch = originalFetch;
      }
    });

    it('asserts that failed fetches trigger onLogoOmitted without unhandled promise rejections', async () => {
      clearAssetCache();
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockRejectedValue(new Error('Network offline'));

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/failed-logo.png',
          isBorderEnabled: true,
          borderLogoUrl: 'https://example.com/failed-border.png',
        };

        const onLogoOmitted = vi.fn();
        const svg = await generateQRSvg(config, { onLogoOmitted });
        expect(svg).toContain('<svg');
        expect(onLogoOmitted).toHaveBeenCalledTimes(1);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('resolves unconfigured or falsy asset URLs immediately to null without network requests', async () => {
      clearAssetCache();
      const originalFetch = global.fetch;
      const fetchMock = vi.fn();
      global.fetch = fetchMock;

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: '',
          isBorderEnabled: false,
          borderLogoUrl: '',
          mosaicImageUrl: '',
        };

        const onLogoOmitted = vi.fn();
        const svg = await generateQRSvg(config, { onLogoOmitted });
        expect(svg).toContain('<svg');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(onLogoOmitted).not.toHaveBeenCalled();
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('triggers onLogoOmitted when one asset fails and another succeeds without rejecting batch', async () => {
      clearAssetCache();
      const originalFetch = global.fetch;
      const originalFileReader = global.FileReader;

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('failing')) {
          throw new Error('Connection reset by peer');
        }
        return {
          ok: true,
          blob: () => Promise.resolve(new Blob(['fake image data'], { type: 'image/png' })),
        } as any;
      });

      class MockFileReader {
        onload: () => void = () => {};
        result = 'data:image/png;base64,ZmFrZSBpbWFnZSBkYXRh';
        readAsDataURL() {
          this.onload();
        }
      }
      global.FileReader = MockFileReader as any;

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/failing-logo.png',
          isBorderEnabled: true,
          borderLogoUrl: 'https://example.com/succeeding-border.png',
        };

        const onLogoOmitted = vi.fn();
        const svg = await generateQRSvg(config, { onLogoOmitted });
        expect(svg).toContain('<svg');
        expect(onLogoOmitted).toHaveBeenCalledTimes(1);
      } finally {
        global.FileReader = originalFileReader;
        global.fetch = originalFetch;
      }
    });

    it('sanitizes the final generated SVG output of all malicious scripts and external resources', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxzY3JpcHQ+YWxlcnQoMSk8L3NjcmlwdD48L3N2Zz4=',
      };

      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      expect(svg).not.toContain('<script>');
      expect(svg).not.toContain('alert(1)');
    });

    it('preserves multi-byte UTF-8 characters and emoji when round-tripping an inline base64 SVG logo', async () => {
      const rawLogoSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Café 日本語 🚀</text><script>alert(1)</script></svg>';
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: `data:image/svg+xml;base64,${utf8ToBase64(rawLogoSvg)}`,
      };

      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);

      const match = svg.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(match).not.toBeNull();
      const decodedLogo = base64ToUtf8(match![1]);
      expect(decodedLogo).toContain('Café 日本語 🚀');
      expect(decodedLogo).not.toContain('<script>');
      expect(decodedLogo).not.toContain('alert(1)');
    });

    it('omits an inline base64 SVG logo containing invalid UTF-8 bytes', async () => {
      const invalidUtf8Base64 = btoa(String.fromCharCode(0xff, 0xfe));
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: `data:image/svg+xml;base64,${invalidUtf8Base64}`,
      };

      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      expect(svg).not.toContain('<image');
      expect(svg).not.toContain('data:image/svg+xml');
    });

    it('preserves a nested SVG image inside an SVG logo during export while stripping active content', async () => {
      const innerSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/><script>alert(1)</script></svg>';
      const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/><image href="data:image/svg+xml;base64,${utf8ToBase64(innerSvg)}"/></svg>`;
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: `data:image/svg+xml;base64,${utf8ToBase64(logoSvg)}`,
      };

      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);

      const logoMatch = svg.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(logoMatch).not.toBeNull();
      const decodedLogo = base64ToUtf8(logoMatch![1]);
      expect(decodedLogo).toContain('<rect');

      const innerMatch = decodedLogo.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(innerMatch).not.toBeNull();
      const decodedInner = base64ToUtf8(innerMatch![1]);
      expect(decodedInner).toContain('<circle');
      expect(decodedInner).not.toContain('<script>');
      expect(decodedInner).not.toContain('alert(1)');
    });

    it('counts nested SVG depth from the uploaded logo rather than the export root (preserves depth 2, strips depth 3)', async () => {
      const level3 = '<svg xmlns="http://www.w3.org/2000/svg"><ellipse rx="3" ry="2"/></svg>';
      const level2 = `<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/><image href="data:image/svg+xml;base64,${utf8ToBase64(level3)}"/></svg>`;
      const level1 = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/><image href="data:image/svg+xml;base64,${utf8ToBase64(level2)}"/></svg>`;
      const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10"/><image href="data:image/svg+xml;base64,${utf8ToBase64(level1)}"/></svg>`;
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: `data:image/svg+xml;base64,${utf8ToBase64(logoSvg)}`,
      };

      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);

      const logoMatch = svg.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(logoMatch).not.toBeNull();
      const decodedLogo = base64ToUtf8(logoMatch![1]);
      expect(decodedLogo).toContain('<path');

      const m1 = decodedLogo.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(m1).not.toBeNull();
      const decoded1 = base64ToUtf8(m1![1]);
      expect(decoded1).toContain('width="1"');

      const m2 = decoded1.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
      expect(m2).not.toBeNull();
      const decoded2 = base64ToUtf8(m2![1]);
      expect(decoded2).toContain('<circle');
      expect(decoded2).not.toContain('data:image/svg+xml');
      expect(decoded2).not.toContain('href=');
    });
  });

  describe('In-memory XML schema DOM parser validation suite', () => {
    it('parses exported SVG vector strings using DOMParser and asserts zero parser error tags', async () => {
      const svg = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const parser = new DOMParser();
      const doc = parser.parseFromString(svg, 'image/svg+xml');
      const parserErrors = doc.getElementsByTagName('parsererror');
      expect(parserErrors.length).toBe(0);
      expect(doc.documentElement.tagName.toLowerCase()).toBe('svg');
    });

    it('fails XML DOM validation and generates parsererror tags when malformed XML structure is injected', () => {
      const malformedSvg = '<svg xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0"></svg>';
      const parser = new DOMParser();
      const doc = parser.parseFromString(malformedSvg, 'image/svg+xml');
      const parserErrors = doc.getElementsByTagName('parsererror');
      expect(parserErrors.length).toBeGreaterThan(0);
    });

    it('asserts zero parser errors for complex styled QR configurations', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        style: QRStyle.MODERN,
        isBorderEnabled: true,
        borderText: 'SCAN ME',
        fgColor: '#1a56db',
        bgColor: '#f8fafc',
      };
      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
    });
  });

  describe('Offscreen SVG Raster Validation', () => {
    it('rasterizeSvgToCanvas renders generated SVG XML string onto an offscreen canvas', async () => {
      const svgString = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const canvas = await rasterizeSvgToCanvas(svgString, 1000, 1000);
      expect(canvas).toBeDefined();
      expect(canvas.width).toBe(1000);
      expect(canvas.height).toBe(1000);
      expect(canvas.getContext('2d')).not.toBeNull();
    });

    describe('rasterizeSvgToCanvas load waiting in real browsers (#969)', () => {
      type Listener = (() => void) | null;
      class ControlledImage {
        static last: ControlledImage | null = null;
        onload: Listener = null;
        onerror: ((reason: unknown) => void) | null = null;
        complete = false;
        naturalWidth = 0;
        src = '';
        constructor() {
          ControlledImage.last = this;
        }
        finishLoading() {
          this.complete = true;
          this.naturalWidth = 1000;
          this.onload?.();
        }
      }

      const withBrowserImage = async (run: () => Promise<void>) => {
        const originalImage = globalThis.Image;
        const uaSpy = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/140');
        globalThis.Image = ControlledImage as unknown as typeof Image;
        try {
          await run();
        } finally {
          globalThis.Image = originalImage;
          uaSpy.mockRestore();
          ControlledImage.last = null;
        }
      };

      it('does not draw until the image has loaded', async () => {
        await withBrowserImage(async () => {
          const originalCreateElement = document.createElement.bind(document);
          let createdCanvas: HTMLCanvasElement | null = null;
          const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
            const element = originalCreateElement(tagName);
            if (tagName === 'canvas') createdCanvas = element as HTMLCanvasElement;
            return element;
          });
          try {
            let settled = false;
            const pending = rasterizeSvgToCanvas('<svg xmlns="http://www.w3.org/2000/svg"/>', 400, 400).finally(() => {
              settled = true;
            });
            const image = ControlledImage.last;
            expect(image?.src).toMatch(/^blob:/);
            expect(createdCanvas).not.toBeNull();
            const drawImage = vi.mocked(createdCanvas!.getContext('2d')!.drawImage);

            // Give any stray timers (the old 50 ms fallback) a chance to run before load completes.
            await new Promise(r => setTimeout(r, 80));
            expect(drawImage).not.toHaveBeenCalled();
            expect(settled).toBe(false);

            image?.finishLoading();
            const canvas = await pending;
            expect(canvas).toBe(createdCanvas);
            expect(drawImage).toHaveBeenCalledTimes(1);
            expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 400, 400);
          } finally {
            createSpy.mockRestore();
          }
        });
      });

      it('rejects when the image fails to load', async () => {
        await withBrowserImage(async () => {
          const pending = rasterizeSvgToCanvas('<svg xmlns="http://www.w3.org/2000/svg"/>', 100, 100);
          ControlledImage.last?.onerror?.(new Event('error'));
          await expect(pending).rejects.toThrow('Failed to load SVG image for rasterization');
        });
      });

      it('rejects instead of hanging when the image never settles', async () => {
        await withBrowserImage(async () => {
          vi.useFakeTimers();
          try {
            const pending = rasterizeSvgToCanvas('<svg xmlns="http://www.w3.org/2000/svg"/>', 100, 100);
            const assertion = expect(pending).rejects.toThrow('Timed out waiting for SVG image to load');
            await vi.advanceTimersByTimeAsync(10_000);
            await assertion;
          } finally {
            vi.useRealTimers();
          }
        });
      });
    });

    it('validateSvgScannability passes when offscreen raster decodes successfully', async () => {
      const spy = isCanvasScannable.mockClear().mockResolvedValueOnce(true);

      const svgString = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const isScannable = await validateSvgScannability(svgString, DEFAULT_CONFIG as QRConfig);
      expect(isScannable).toBe(true);
      expect(spy).toHaveBeenCalled();
    });

    it('validateSvgScannability bypasses scannability check for non-NONE template style', async () => {
      const config = {
        ...(DEFAULT_CONFIG as QRConfig),
        templateStyle: TemplateStyle.SOLID_FRAME,
      };
      const svgString = await generateQRSvg(config);
      const isScannable = await validateSvgScannability(svgString, config);
      expect(isScannable).toBe(true);
    });

    it('validateSvgScannability returns false when pixel scannability check fails', async () => {
      const spy = isCanvasScannable.mockClear().mockResolvedValueOnce(false);

      const svgString = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const isScannable = await validateSvgScannability(svgString, DEFAULT_CONFIG as QRConfig);
      expect(isScannable).toBe(false);
      expect(spy).toHaveBeenCalled();
    });

    it('validateSvgScannability returns true when allowUnsafe is true even if pixel scannability check fails', async () => {
      const spy = isCanvasScannable.mockClear();

      const svgString = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const isScannable = await validateSvgScannability(svgString, DEFAULT_CONFIG as QRConfig, { allowUnsafe: true });
      expect(isScannable).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    });

    it('validateSvgScannability returns false when allowUnsafe is false and pixel scannability check fails', async () => {
      const spy = isCanvasScannable.mockClear().mockResolvedValueOnce(false);

      const svgString = await generateQRSvg(DEFAULT_CONFIG as QRConfig);
      const isScannable = await validateSvgScannability(svgString, DEFAULT_CONFIG as QRConfig, { allowUnsafe: false });
      expect(isScannable).toBe(false);
      expect(spy).toHaveBeenCalled();
    });
  });

  describe('transparent background SVG export', () => {
    const sampleLogoDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

    it('omits background fill elements when bgColor is transparent for TemplateStyle.NONE', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        bgColor: 'transparent',
        templateStyle: TemplateStyle.NONE,
      };
      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      // Full canvas background rect "M 0 0 L 1080 0 L 1080 1080 L 0 1080 Z" should not be rendered
      expect(svg).not.toContain('d="M 0 0 L 1080 0 L 1080 1080 L 0 1080 Z"');
    });

    it.each(['square', 'circle'] as const)(
      'omits logo backing <path> when logo inherits transparent bgColor with %s padding',
      async (logoPaddingStyle) => {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          fgColor: '#000000',
          bgColor: 'transparent',
          logoUrl: sampleLogoDataUrl,
          logoPaddingStyle,
          logoBackgroundColor: '',
          templateStyle: TemplateStyle.NONE,
        };
        const svg = await generateQRSvg(config);
        const doc = parseAndAssertValidSvg(svg);
        expect(svg).toContain('<image');
        expect(svg).not.toContain('fill="transparent"');
        expect(svg).not.toContain('fill="#ffffff"');
        const paths = Array.from(doc.querySelectorAll('path'));
        expect(paths.length).toBeGreaterThan(0);
        for (const p of paths) {
          expect(p.getAttribute('fill')).toBe('#000000');
        }
      }
    );

    it('omits logo backing <path> when logoBackgroundColor is transparent on an opaque QR background', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        fgColor: '#000000',
        bgColor: '#f0fdf4',
        logoUrl: sampleLogoDataUrl,
        logoPaddingStyle: 'square',
        logoBackgroundColor: 'transparent',
        templateStyle: TemplateStyle.NONE,
      };
      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      expect(svg).toContain('<image');
      expect(svg).not.toContain('fill="transparent"');
      expect(svg).not.toContain('fill="#ffffff"');
      expect(svg).toContain('fill="#f0fdf4"');
    });

    it('keeps explicit opaque logoBackgroundColor <path> when bgColor is transparent', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        fgColor: '#000000',
        bgColor: 'transparent',
        logoUrl: sampleLogoDataUrl,
        logoPaddingStyle: 'square',
        logoBackgroundColor: '#ffffff',
        templateStyle: TemplateStyle.NONE,
      };
      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      expect(svg).toContain('<image');
      expect(svg).toContain('fill="#ffffff"');
      expect(svg).not.toContain('fill="transparent"');
    });

    it('preserves white safe-zone card on framed templates when bgColor and logo backing are transparent', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        fgColor: '#000000',
        bgColor: 'transparent',
        logoUrl: sampleLogoDataUrl,
        logoPaddingStyle: 'circle',
        logoBackgroundColor: 'transparent',
        templateStyle: TemplateStyle.MINIMALIST,
      };
      const svg = await generateQRSvg(config);
      parseAndAssertValidSvg(svg);
      expect(svg).toContain('fill="#ffffff"');
      expect(svg).not.toContain('fill="transparent"');
    });
  });

  describe('preflightLogoCheck', () => {
    it('succeeds immediately when no logo URL is configured', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: null,
      };
      const result = await preflightLogoCheck(config);
      expect(result.ok).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('succeeds when logo URL is valid and fetches successfully', async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        blob: () => Promise.resolve(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'], { type: 'image/svg+xml' })),
      } as any);

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/good-logo.svg',
        };
        const result = await preflightLogoCheck(config);
        expect(result.ok).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('fails cleanly with clear error message when logo URL is unreachable (HTTP failure)', async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      } as any);

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/broken-logo.png',
        };
        const result = await preflightLogoCheck(config);
        expect(result.ok).toBe(false);
        expect(result.error).toContain('Could not load custom logo asset');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('fails cleanly when request times out', async () => {
      const originalFetch = global.fetch;
      // Fetch never resolves
      global.fetch = vi.fn().mockImplementation(() => new Promise(() => {}));

      try {
        const config: QRConfig = {
          ...(DEFAULT_CONFIG as QRConfig),
          logoUrl: 'https://example.com/slow-logo.png',
        };
        const result = await preflightLogoCheck(config, { timeoutMs: 50 });
        expect(result.ok).toBe(false);
        expect(result.error).toContain('timed out');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('aborts the logo download when the deadline passes (#1481)', async () => {
      const originalFetch = global.fetch;
      const signals: AbortSignal[] = [];
      const hangingFetch: typeof fetch = (_input, init) => {
        if (init?.signal) signals.push(init.signal);
        return new Promise<Response>(() => {});
      };
      global.fetch = vi.fn(hangingFetch);

      try {
        const config: QRConfig = { ...DEFAULT_CONFIG, logoUrl: 'https://example.com/slow-abort-logo.png' };
        const result = await preflightLogoCheck(config, { timeoutMs: 20 });
        expect(result.error).toContain('timed out');
        expect(signals).toHaveLength(1);
        expect(signals[0].aborted).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('rejects dangerous logo URLs', async () => {
      const config: QRConfig = {
        ...(DEFAULT_CONFIG as QRConfig),
        logoUrl: 'javascript:alert("xss")',
      };
      const result = await preflightLogoCheck(config);
      expect(result.ok).toBe(false);
      expect(result.error).toContain('invalid or unsafe');
    });
  });
});

describe('generateQRSvg eye shapes', () => {
  const base: QRConfig = { ...DEFAULT_CONFIG };

  it.each(Object.values(EyeShape))('draws the %s eye differently from the pattern eye, without script', async (shape) => {
    const defaultSvg = await generateQRSvg(base);
    const shaped = await generateQRSvg({ ...base, eyeFrameShape: shape, eyeBallShape: shape });
    expect(shaped).not.toBe(defaultSvg);
    expect(shaped).not.toMatch(/<script/i);
    parseAndAssertValidSvg(shaped);
  });

  it('renders the same SVG when both eye shape fields are unset as when they are explicitly undefined', async () => {
    const unset = await generateQRSvg(base);
    const explicit = await generateQRSvg({ ...base, eyeFrameShape: undefined, eyeBallShape: undefined });
    expect(explicit).toBe(unset);
  });
});

describe('generateQRSvg precomputed matrix injection', () => {
  it('uses the provided matrix instead of calling buildMatrix when options supply modules', async () => {
    const { buildMatrix, loadQrEncoder } = await import('@/packages/qr-matrix');
    const encoder = await loadQrEncoder();
    const modules = buildMatrix(DEFAULT_CONFIG as QRConfig, encoder);

    const recordedCalls: [number, number][] = [];
    const customModules = {
      size: modules.size,
      get: (row: number, col: number) => {
        recordedCalls.push([row, col]);
        return modules.get(row, col);
      },
    };

    const svg = await generateQRSvg(DEFAULT_CONFIG as QRConfig, { modules: customModules });
    parseAndAssertValidSvg(svg);
    expect(recordedCalls.length).toBeGreaterThan(0);
  });

  it('produces identical SVG output whether using precomputed modules or dynamic matrix generation', async () => {
    const { buildMatrix, loadQrEncoder } = await import('@/packages/qr-matrix');
    const config = DEFAULT_CONFIG as QRConfig;
    const encoder = await loadQrEncoder();
    const modules = buildMatrix(config, encoder);

    const dynamicSvg = await generateQRSvg(config);
    const precomputedSvg = await generateQRSvg(config, { modules });

    expect(precomputedSvg).toBe(dynamicSvg);
  });

  it('preserves backward compatibility when callers omit precomputed modules', async () => {
    const config = DEFAULT_CONFIG as QRConfig;
    const svgWithoutOptions = await generateQRSvg(config);
    const svgWithEmptyOptions = await generateQRSvg(config, {});

    expect(svgWithoutOptions).toBe(svgWithEmptyOptions);
    expect(svgWithoutOptions).toContain('<svg');
  });
});

describe('generateQRSvg unified gradient and custom eye overrides', () => {
  it.each(['linear', 'radial'] as const)('emits one shared %s gradient across modules and finder patterns when isCustomEyeColor is false', async (gradientType) => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      fgColor: '#0f172a',
      eyeColor: '#0f172a',
      isCustomEyeColor: false,
      gradientType,
      gradientAngle: 45,
      gradientColorStops: [
        { offset: 0, color: '#0f172a' },
        { offset: 1, color: '#2563eb' },
      ],
    };

    const svg = await generateQRSvg(config);
    const doc = parseAndAssertValidSvg(svg);
    const tag = gradientType === 'linear' ? 'linearGradient' : 'radialGradient';
    const defsGradients = doc.getElementsByTagName(tag);
    expect(defsGradients).toHaveLength(1);

    const gradId = defsGradients[0].getAttribute('id');
    const pathsWithSharedGrad = Array.from(doc.getElementsByTagName('path')).filter(
      (p) => p.getAttribute('fill') === `url(#${gradId})`
    );
    // Data modules (1) + 3 finder frames + 3 finder balls = at least 7 paths referencing the single shared gradient
    expect(pathsWithSharedGrad.length).toBeGreaterThanOrEqual(7);
  });

  it('paints solid hex overrides on finder patterns over a matrix gradient when isCustomEyeColor is true', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      fgColor: '#0f172a',
      eyeColor: '#0f172a',
      isCustomEyeColor: true,
      eyeFrameColor: '#dc2626',
      eyeBallColor: '#16a34a',
      gradientType: 'linear',
      gradientColorStops: [
        { offset: 0, color: '#0f172a' },
        { offset: 1, color: '#2563eb' },
      ],
    };

    const svg = await generateQRSvg(config);
    const doc = parseAndAssertValidSvg(svg);
    expect(doc.getElementsByTagName('linearGradient')).toHaveLength(1);
    expect(svg).toContain('fill="#dc2626"');
    expect(svg).toContain('fill="#16a34a"');
  });
});

describe('SVG logo aspect ratio and data-URI edge cases (#1999, #2000)', () => {
  const makePngHeaderDataUrl = (width: number, height: number): string => {
    const bytes = new Uint8Array(24);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    // IHDR chunk length (13) and type
    bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
    bytes[16] = (width >>> 24) & 0xff;
    bytes[17] = (width >>> 16) & 0xff;
    bytes[18] = (width >>> 8) & 0xff;
    bytes[19] = width & 0xff;
    bytes[20] = (height >>> 24) & 0xff;
    bytes[21] = (height >>> 16) & 0xff;
    bytes[22] = (height >>> 8) & 0xff;
    bytes[23] = height & 0xff;
    return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
  };

  it('emits preserveAspectRatio="xMidYMid meet" and preserves aspect ratio for wide and tall SVG logos', async () => {
    const wideSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100" fill="#000"/></svg>';
    const tallSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 400"><rect width="100" height="400" fill="#000"/></svg>';

    const wideDoc = parseAndAssertValidSvg(
      await generateQRSvg({ ...DEFAULT_CONFIG, logoUrl: `data:image/svg+xml;base64,${utf8ToBase64(wideSvg)}` })
    );
    const wideImg = wideDoc.getElementsByTagName('image')[0];
    expect(wideImg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    expect(Number(wideImg.getAttribute('width')) / Number(wideImg.getAttribute('height'))).toBeCloseTo(4, 2);

    const tallDoc = parseAndAssertValidSvg(
      await generateQRSvg({ ...DEFAULT_CONFIG, logoUrl: `data:image/svg+xml;base64,${utf8ToBase64(tallSvg)}` })
    );
    const tallImg = tallDoc.getElementsByTagName('image')[0];
    expect(tallImg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    expect(Number(tallImg.getAttribute('width')) / Number(tallImg.getAttribute('height'))).toBeCloseTo(0.25, 2);
  });

  it('preserves aspect ratio for non-square PNG logos via IHDR dimensions', async () => {
    const widePng = makePngHeaderDataUrl(400, 100);
    const doc = parseAndAssertValidSvg(await generateQRSvg({ ...DEFAULT_CONFIG, logoUrl: widePng }));
    const img = doc.getElementsByTagName('image')[0];
    expect(img.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    expect(Number(img.getAttribute('width')) / Number(img.getAttribute('height'))).toBeCloseTo(4, 2);
  });

  it('exports a URL-encoded SVG logo containing the text "base64" in its markup', async () => {
    const svgLogo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>base64 icon</title><rect width="24" height="24" fill="#123456"/></svg>';
    const logoUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgLogo)}`;
    const onLogoOmitted = vi.fn();

    const out = await generateQRSvg({ ...DEFAULT_CONFIG, logoUrl }, { onLogoOmitted });
    const doc = parseAndAssertValidSvg(out);
    const img = doc.getElementsByTagName('image')[0];

    expect(onLogoOmitted).not.toHaveBeenCalled();
    expect(img).toBeDefined();
    const href = img.getAttribute('href') ?? '';
    expect(href).toContain('data:image/svg+xml;base64,');
    const embedded = base64ToUtf8(href.split(',')[1]);
    expect(embedded).toContain('<rect');
    expect(embedded).toContain('base64 icon');
  });

  it('exports a base64 SVG logo containing whitespace and newlines', async () => {
    const svgLogo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#000"/></svg>';
    const encoded = utf8ToBase64(svgLogo);
    const withWhitespace = `${encoded.slice(0, 12)}\n  ${encoded.slice(12, 32)}\t${encoded.slice(32)}`;
    const onLogoOmitted = vi.fn();

    const out = await generateQRSvg(
      { ...DEFAULT_CONFIG, logoUrl: `data:image/svg+xml;base64,${withWhitespace}` },
      { onLogoOmitted }
    );
    const doc = parseAndAssertValidSvg(out);
    expect(onLogoOmitted).not.toHaveBeenCalled();
    expect(doc.getElementsByTagName('image')).toHaveLength(1);
  });

  it.each([
    ['malformed SVG data URI', 'data:image/svg+xml;charset=utf-8,%3Csvg%20broken'],
    ['namespace-prefixed <svg:svg> data URI', `data:image/svg+xml;base64,${utf8ToBase64('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><svg:rect width="24" height="24"/></svg:svg>')}`],
    ['SVG data URI without comma', 'data:image/svg+xml;base64'],
  ])('omits %s instead of encoding FALLBACK_SVG and triggers onLogoOmitted', async (_label, logoUrl) => {
    const onLogoOmitted = vi.fn();
    const out = await generateQRSvg({ ...DEFAULT_CONFIG, logoUrl }, { onLogoOmitted });
    const doc = parseAndAssertValidSvg(out);

    expect(doc.getElementsByTagName('image')).toHaveLength(0);
    expect(onLogoOmitted).toHaveBeenCalledTimes(1);
  });

  it('triggers onLogoOmitted for an active malformed borderLogoUrl only when the border is enabled', async () => {
    const malformedBorderLogo = 'data:image/svg+xml;charset=utf-8,%3Csvg%20broken';
    const onOmittedDisabled = vi.fn();
    await generateQRSvg(
      { ...DEFAULT_CONFIG, isBorderEnabled: false, borderLogoUrl: malformedBorderLogo },
      { onLogoOmitted: onOmittedDisabled }
    );
    expect(onOmittedDisabled).not.toHaveBeenCalled();

    const onOmittedEnabled = vi.fn();
    const out = await generateQRSvg(
      { ...DEFAULT_CONFIG, isBorderEnabled: true, borderLogoUrl: malformedBorderLogo },
      { onLogoOmitted: onOmittedEnabled }
    );
    parseAndAssertValidSvg(out);
    expect(onOmittedEnabled).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['attribute breakout', '#123456" onload="alert(1)'],
    ['element breakout', '#123456"/><script>alert(1)</script><path d="'],
    ['unclosed quote', '#123456" data-x="'],
  ])(
    'keeps generateQRSvg output well-formed and free of injected markup for %s color values',
    async (_label, craftedColor) => {
      const config: QRConfig = {
        ...DEFAULT_CONFIG,
        fgColor: craftedColor,
        bgColor: craftedColor,
        isBorderEnabled: true,
        borderSize: 0.05,
        borderColor: craftedColor,
        borderText: 'Scan Me',
        templateStyle: TemplateStyle.MINIMALIST,
        templateBgColor: craftedColor,
        templateTextColor: craftedColor,
        templateHeadline: 'Safe Export',
      };

      const svg = await generateQRSvg(config);
      const doc = parseAndAssertValidSvg(svg);

      expect(doc.getElementsByTagName('script')).toHaveLength(0);
      expect(svg).not.toContain('onload');
      expect(svg).not.toContain('<script');
      expect(svg).not.toContain('data-x');
      expect(svg).toContain('fill="#000000"');
    }
  );
});

describe('preloadVectorAssets and SVG logo cache', () => {
  const inlineSvgLogo =
    'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2264%22%20height%3D%2264%22%20viewBox%3D%220%200%2064%2064%22%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2232%22%20r%3D%2224%22%20fill%3D%22%232563eb%22%2F%3E%3C%2Fsvg%3E';

  it('caches sanitized data:image/svg+xml logos in assetCache and skips repeated sanitizeSvg calls', async () => {
    clearAssetCache();
    const sanitizeSpy = vi.spyOn(security, 'sanitizeSvg');
    try {
      const config: QRConfig = { ...DEFAULT_CONFIG, logoUrl: inlineSvgLogo };
      await generateQRSvg(config, { skipFinalSvgSanitize: true });
      const cached = getCachedAsset(inlineSvgLogo);
      expect(cached).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(sanitizeSpy).toHaveBeenCalledTimes(1);

      await generateQRSvg(config, { skipFinalSvgSanitize: true });
      expect(sanitizeSpy).toHaveBeenCalledTimes(1);
    } finally {
      sanitizeSpy.mockRestore();
      clearAssetCache();
    }
  });

  it('preloads encoder, sanitized logos, and predecoded/predeflated images once across SVG, PDF, and EPS batches', async () => {
    clearAssetCache();
    const decodeImage = vi.fn(async (_href: string, width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      data[3] = 128;
      return { width, height, data };
    });
    const config: QRConfig = { ...DEFAULT_CONFIG, logoUrl: inlineSvgLogo };

    const svgAssets = await preloadVectorAssets(config, { format: 'svg' });
    expect(svgAssets.logoImg?.src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(svgAssets.logoOmitted).toBe(false);
    expect(svgAssets.predecodedImages).toBeUndefined();

    const fastSvg = await generateQRSvg(config, {
      ...svgAssets,
      skipPayloadValidation: true,
      skipFinalSvgSanitize: true,
    });
    const fullSvg = await generateQRSvg(config);
    parseAndAssertValidSvg(fastSvg);
    expect(fastSvg).toContain(svgAssets.logoImg?.src ?? '');
    expect(fullSvg).toContain(svgAssets.logoImg?.src ?? '');

    const pdfAssets = await preloadVectorAssets(config, {
      decodeImages: true,
      decodeImage,
      format: 'pdf',
    });
    expect(decodeImage).toHaveBeenCalledTimes(1);
    const pdfImg = pdfAssets.predecodedImages?.get(pdfAssets.logoImg?.src ?? '');
    expect(pdfImg?.deflatedRgb).toBeInstanceOf(Uint8Array);
    expect(pdfImg?.deflatedAlpha).toBeInstanceOf(Uint8Array);

    const pdf1 = await generateQRPdf({ ...config, value: 'https://example.com/1' }, { ...pdfAssets, decodeImage, skipPayloadValidation: true });
    const pdf2 = await generateQRPdf({ ...config, value: 'https://example.com/2' }, { ...pdfAssets, decodeImage, skipPayloadValidation: true });
    expect(pdf1.length).toBeGreaterThan(0);
    expect(pdf2.length).toBeGreaterThan(0);
    expect(decodeImage).toHaveBeenCalledTimes(1);

    decodeImage.mockClear();
    const epsAssets = await preloadVectorAssets(config, {
      decodeImages: true,
      decodeImage,
      format: 'eps',
    });
    expect(decodeImage).toHaveBeenCalledTimes(1);
    const epsImg = epsAssets.predecodedImages?.get(epsAssets.logoImg?.src ?? '');
    expect(epsImg?.deflatedRgb).toBeInstanceOf(Uint8Array);
    expect(epsImg?.deflatedMask).toBeInstanceOf(Uint8Array);

    const eps1 = await generateQREps({ ...config, value: 'https://example.com/1' }, { ...epsAssets, decodeImage, skipPayloadValidation: true });
    const eps2 = await generateQREps({ ...config, value: 'https://example.com/2' }, { ...epsAssets, decodeImage, skipPayloadValidation: true });
    expect(eps1).toContain('%!PS-Adobe-3.0 EPSF-3.0');
    expect(eps2).toContain('%!PS-Adobe-3.0 EPSF-3.0');
    expect(decodeImage).toHaveBeenCalledTimes(1);
    clearAssetCache();
  });

  it('propagates logoOmitted to onLogoOmitted when using preloaded assets with an invalid logo URL', async () => {
    const config: QRConfig = { ...DEFAULT_CONFIG, logoUrl: 'javascript:alert(1)' };
    const assets = await preloadVectorAssets(config, { format: 'svg' });
    expect(assets.logoImg).toBeNull();
    expect(assets.logoOmitted).toBe(true);

    const onLogoOmitted = vi.fn();
    await generateQRSvg(config, { ...assets, onLogoOmitted, skipPayloadValidation: true, skipFinalSvgSanitize: true });
    expect(onLogoOmitted).toHaveBeenCalledTimes(1);
  });
});
