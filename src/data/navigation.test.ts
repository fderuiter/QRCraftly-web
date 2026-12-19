import { describe, expect, it } from 'vitest';
import {
  GENERATOR_FOOTER_LINKS,
  HELP_LINKS,
  PRIMARY_NAV_ITEMS,
  QR_TYPE_ROUTES,
  TOOLS_MENU_LINKS,
  USE_CASE_LINKS,
  getCurrentPrimaryNavId,
  normalizePathname,
} from './navigation';
import { QRType } from '@/packages/core/types';

describe('primary navigation model', () => {
  it('contains the five primary destinations in order', () => {
    expect(PRIMARY_NAV_ITEMS.map((item) => item.label)).toEqual([
      'Create QR',
      'Tools',
      'File Transfer',
      'About',
      'Security',
    ]);
    const transfer = PRIMARY_NAV_ITEMS.find((item) => item.id === 'transfer');
    expect(transfer && 'tag' in transfer ? transfer.tag : undefined).toBe('Beta');
    const tools = PRIMARY_NAV_ITEMS.find((item) => item.id === 'tools');
    expect(tools && 'children' in tools ? tools.children : undefined).toEqual(TOOLS_MENU_LINKS);
  });

  it('lists Scanner, Checker, Size Calculator, Bulk CSV, and Arcade in TOOLS_MENU_LINKS', () => {
    expect(TOOLS_MENU_LINKS).toEqual([
      ['Scanner', '/qr-code-scanner'],
      ['Checker', '/qr-code-checker'],
      ['Size Calculator', '/qr-code-size-calculator'],
      ['Bulk CSV', '/bulk-csv-qr-code'],
      ['Spreadsheet to contact files', '/spreadsheet-to-vcf'],
      ['Arcade', '/arcade'],
    ]);
  });

  it('lists the guides, videos and the pledge as help links', () => {
    expect(HELP_LINKS).toEqual([
      ['Guides', '/guides'],
      ['Videos', '/videos'],
      ['No-Ads Pledge', '/free-forever'],
    ]);
  });

  it('lists one footer link per generator route with aligned Contact (vCard) naming', () => {
    expect(GENERATOR_FOOTER_LINKS.map(([, href]) => href).sort()).toEqual(Object.values(QR_TYPE_ROUTES).sort());
    expect(GENERATOR_FOOTER_LINKS).toContainEqual(['Contact (vCard) QR Code', QR_TYPE_ROUTES[QRType.VCARD]]);
  });

  it('maps every QR type to a route', () => {
    for (const type of Object.values(QRType)) {
      expect(QR_TYPE_ROUTES[type]).toMatch(/^\//);
    }
  });

  it('identifies the current destination for generator, use-case, tool, and top-level routes', () => {
    expect(getCurrentPrimaryNavId('/')).toBe('create');
    expect(getCurrentPrimaryNavId('/vcard-qr-code/')).toBe('create');
    expect(getCurrentPrimaryNavId('/bulk-csv-qr-code')).toBe('tools');
    expect(getCurrentPrimaryNavId('/bulk-csv-qr-code/')).toBe('tools');
    for (const [, href] of USE_CASE_LINKS) {
      expect(getCurrentPrimaryNavId(href), href).toBe('create');
      expect(getCurrentPrimaryNavId(`${href}/`), `${href}/`).toBe('create');
    }
    expect(getCurrentPrimaryNavId('/qr-code-scanner')).toBe('tools');
    expect(getCurrentPrimaryNavId('/qr-code-checker')).toBe('tools');
    expect(getCurrentPrimaryNavId('/qr-code-size-calculator')).toBe('tools');
    expect(getCurrentPrimaryNavId('/arcade')).toBe('tools');
    expect(getCurrentPrimaryNavId('/file-transfer')).toBe('transfer');
    expect(getCurrentPrimaryNavId('/file-transfer/receive')).toBe('transfer');
    expect(getCurrentPrimaryNavId('/about?x=1')).toBe('about');
    expect(getCurrentPrimaryNavId('/security#privacy')).toBe('security');
    expect(getCurrentPrimaryNavId('/game')).toBeUndefined();
  });

  it('normalises pathnames', () => {
    expect(normalizePathname('/')).toBe('/');
    expect(normalizePathname('/about/')).toBe('/about');
    expect(normalizePathname('')).toBe('/');
  });
});
