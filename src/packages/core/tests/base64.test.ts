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

import { describe, expect, it } from 'vitest';
import { base64ToUtf8, utf8ToBase64 } from '../encoding';

describe('UTF-8 base64 helpers', () => {
  it('handles empty strings', () => {
    expect(utf8ToBase64('')).toBe('');
    expect(base64ToUtf8('')).toBe('');
  });

  it('encodes and decodes ASCII text with exact RFC 4648 base64 output', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>';
    const encoded = utf8ToBase64(input);
    expect(encoded).toBe(btoa(input));
    expect(base64ToUtf8(encoded)).toBe(input);
  });

  it('round-trips multi-byte UTF-8 text (accented Latin, CJK, Cyrillic, Arabic)', () => {
    const samples = [
      'Café résumé naïve — €100',
      '日本語テスト・中文测试・한국어',
      'Привет, мир!',
      'مرحبا بالعالم',
    ];

    for (const sample of samples) {
      const encoded = utf8ToBase64(sample);
      expect(encoded).toBe(Buffer.from(sample, 'utf8').toString('base64'));
      expect(base64ToUtf8(encoded)).toBe(sample);
    }
  });

  it('round-trips emoji and supplementary plane characters', () => {
    const input = 'QR Craftly 🚀🔒✨ 👨‍👩‍👧‍👦 𝌆';
    const encoded = utf8ToBase64(input);
    expect(encoded).toBe(Buffer.from(input, 'utf8').toString('base64'));
    expect(base64ToUtf8(encoded)).toBe(input);
  });

  it('handles large payloads exceeding the 32 KB chunk boundary without stack overflow', () => {
    const repeatBlock = '<text>Café 🚀 日本語</text>';
    const largePayload = `<svg xmlns="http://www.w3.org/2000/svg">${repeatBlock.repeat(5000)}</svg>`;
    expect(new TextEncoder().encode(largePayload).length).toBeGreaterThan(100_000);

    const encoded = utf8ToBase64(largePayload);
    expect(encoded).toBe(Buffer.from(largePayload, 'utf8').toString('base64'));
    expect(base64ToUtf8(encoded)).toBe(largePayload);
  });

  it('throws when decoding invalid UTF-8 byte sequences', () => {
    // 0xFF and 0xFE are never valid UTF-8 bytes
    const invalidUtf8Base64 = btoa(String.fromCharCode(0xff, 0xfe));
    expect(() => base64ToUtf8(invalidUtf8Base64)).toThrow(TypeError);

    // Truncated 2-byte UTF-8 sequence (0xC3 without continuation byte)
    const truncatedUtf8Base64 = btoa(String.fromCharCode(0xc3));
    expect(() => base64ToUtf8(truncatedUtf8Base64)).toThrow(TypeError);
  });

  it('throws when decoding malformed base64 input', () => {
    expect(() => base64ToUtf8('not!valid@base64===')).toThrow();
  });
});
