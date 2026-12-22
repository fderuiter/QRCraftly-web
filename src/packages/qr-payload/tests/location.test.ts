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
import { identifyProtocol } from '../index';
import { constructLocationString, hydrateLocationData, LocationContract } from '../lib/generators/location';
import { QRType } from '@/packages/core/types';

describe('Location generator', () => {
  it('defaults to universal HTTPS Maps URL when format is omitted', () => {
    const str = constructLocationString({
      latitude: '37.7749',
      longitude: '-122.4194',
    });
    expect(str).toBe('https://maps.google.com/?q=37.7749,-122.4194');
    expect(identifyProtocol(str)).toBe(QRType.LOCATION);
    expect(LocationContract.matches(str)).toBe(true);
    const hydrated = hydrateLocationData(str);
    expect(hydrated).toEqual({
      latitude: '37.7749',
      longitude: '-122.4194',
      format: 'maps_url',
    });
  });

  it('constructs and round-trips explicit geo: URI successfully', () => {
    const data = {
      latitude: '37.7749',
      longitude: '-122.4194',
      format: 'geo' as const,
    };
    const str = constructLocationString(data);
    expect(str).toBe('geo:37.7749,-122.4194');
    expect(identifyProtocol(str)).toBe(QRType.LOCATION);
    expect(LocationContract.matches(str)).toBe(true);
    const hydrated = hydrateLocationData(str);
    expect(hydrated).toEqual(data);
    expect(constructLocationString(hydrated)).toBe(str);
  });

  it('constructs and round-trips universal HTTPS Maps URL without label', () => {
    const data = {
      latitude: '37.7749',
      longitude: '-122.4194',
      format: 'maps_url' as const,
    };
    const str = constructLocationString(data);
    expect(str).toBe('https://maps.google.com/?q=37.7749,-122.4194');
    expect(identifyProtocol(str)).toBe(QRType.LOCATION);
    expect(LocationContract.matches(str)).toBe(true);
    const hydrated = hydrateLocationData(str);
    expect(hydrated).toEqual(data);
    expect(constructLocationString(hydrated)).toBe(str);
  });

  it('constructs and round-trips universal HTTPS Maps URL with place label (including spaces and parentheses)', () => {
    const data = {
      latitude: '40.7128',
      longitude: '-74.006',
      format: 'maps_url' as const,
      label: 'Main Entrance (North)',
    };
    const str = constructLocationString(data);
    expect(str).toBe('https://maps.google.com/?q=40.7128,-74.006(Main%20Entrance%20%28North%29)');
    expect(identifyProtocol(str)).toBe(QRType.LOCATION);
    expect(LocationContract.matches(str)).toBe(true);
    const hydrated = hydrateLocationData(str);
    expect(hydrated).toEqual(data);
    expect(constructLocationString(hydrated)).toBe(str);
  });

  it('omits blank/whitespace-only labels in maps_url mode', () => {
    const str = constructLocationString({
      latitude: '40.7128',
      longitude: '-74.006',
      format: 'maps_url',
      label: '   ',
    });
    expect(str).toBe('https://maps.google.com/?q=40.7128,-74.006');
  });

  it('keeps arbitrary Google Maps search/place/extra-parameter URLs classified as QRType.URL', () => {
    const websiteUrls = [
      'https://www.google.com/maps/place/Statue+of+Liberty/@40.6892494,-74.0466891,17z',
      'https://www.google.com/maps/search/?api=1&query=coffee',
      'https://maps.google.com/?q=Coffee+Shop',
      'https://maps.google.com/?q=40.7128,-74.006&z=15',
      'https://maps.google.com/?q=40.7128,-74.006&utm_source=qr',
      'https://maps.google.com/?q=40.7128,-74.006#section',
      'http://maps.google.com/?q=40.7128,-74.006',
      'https://maps.google.com/maps?q=40.7128,-74.006',
      'https://maps.google.com/?q=40.7128,-74.006()',
      'https://maps.google.com/?q=40.7128,-74.006(%20)',
    ];

    for (const url of websiteUrls) {
      expect(identifyProtocol(url)).toBe(QRType.URL);
      expect(LocationContract.matches(url)).toBe(false);
    }
  });

  it('validates out-of-bounds coordinates on both geo: and maps_url payloads', () => {
    expect(LocationContract.validate?.('https://maps.google.com/?q=95,-74.006')).toEqual([
      'LATITUDE_OUT_OF_BOUNDS_VIOLATION',
    ]);
    expect(LocationContract.validate?.('https://maps.google.com/?q=40.7128,190')).toEqual([
      'LONGITUDE_OUT_OF_BOUNDS_VIOLATION',
    ]);
    expect(LocationContract.validate?.('https://maps.google.com/?q=40.7128,-74.006(HQ)')).toEqual([]);
  });

  it('handles missing or malformed data', () => {
    expect(hydrateLocationData('random').latitude).toBe('');
    expect(hydrateLocationData('geo:123').latitude).toBe('');
  });
});
