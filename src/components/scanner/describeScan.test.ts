import { beforeAll, describe, expect, it } from 'vitest';
import { QRType } from '@/packages/core/types';
import { loadContentHydrator } from './contentNotes';
import { describeScan, scanHeadline } from './describeScan';

beforeAll(async () => {
  await Promise.all(Object.values(QRType).map((type) => loadContentHydrator(type)));
});

describe('describeScan', () => {
  it('reads a web address with its real host', () => {
    const scan = describeScan('https://www.example.com/a?b=c');
    expect(scan.type).toBe(QRType.URL);
    expect(scan.blocked).toBe(false);
    expect(scan.link).toMatchObject({ host: 'www.example.com', secure: true, international: false, mixedScripts: false });
    expect(scanHeadline(scan)).toBe('URL, www.example.com');
  });

  it('decodes and flags a lookalike host', () => {
    const scan = describeScan('http://xn--pple-43d.com');
    expect(scan.link).toMatchObject({ host: 'аpple.com', asciiHost: 'xn--pple-43d.com', secure: false, international: true, mixedScripts: true });
  });

  it('offers and checks the address the browser will open', () => {
    const spaced = describeScan('https://paypa1.com/signin?ref= home');
    expect(spaced.link?.href).toBe('https://paypa1.com/signin?ref=%20home');
    expect(spaced.link?.findings.map((finding) => finding.code)).toEqual(['lookalike']);
    const broken = describeScan('https://pay\npa1.com/sign\tin');
    expect(broken.link).toMatchObject({ href: 'https://paypa1.com/signin', host: 'paypa1.com' });
    expect(broken.link?.findings.map((finding) => finding.code)).toEqual(['lookalike']);
  });

  it.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:msgbox(1)', ' java\tscript:alert(1)'])(
    'blocks %s with no link or summary',
    (payload) => {
      const scan = describeScan(payload);
      expect(scan.blocked).toBe(true);
      expect(scan.link).toBeNull();
      expect(scan.summary).toEqual([]);
      expect(scanHeadline(scan)).toBe('blocked script link');
    }
  );

  it('summarises WiFi, contact, event and phone codes', () => {
    expect(describeScan('WIFI:T:nopass;S:Lobby;;').summary).toEqual([
      { label: 'Network', value: 'Lobby' },
      { label: 'Security', value: 'None (open network)' },
    ]);
    const card = describeScan('BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Ada\nFN:Ada Lovelace\nORG:Engines\nEND:VCARD');
    expect(card.type).toBe(QRType.VCARD);
    expect(card.summary).toEqual(expect.arrayContaining([{ label: 'Name', value: 'Ada Lovelace' }]));
    expect(card.typeLabel).toBe('vCard contact');
    const event = describeScan('BEGIN:VEVENT\nSUMMARY:Launch\nDTSTART:20261003T100000Z\nEND:VEVENT');
    expect(event.type).toBe(QRType.EVENT);
    expect(event.summary[0]).toEqual({ label: 'Event', value: 'Launch' });
    expect(describeScan('tel:+15551234567').summary).toEqual([{ label: 'Number', value: '+15551234567' }]);
  });

  it('treats plain text as text with no link', () => {
    const scan = describeScan('Hello there');
    expect(scan.type).toBe(QRType.TEXT);
    expect(scan.link).toBeNull();
    expect(scanHeadline(scan)).toBe('Text');
  });

  it('builds safe structured actions for vCard, MECard, Calendar, Wi-Fi, Phone, SMS, and Email', () => {
    const vcard = describeScan(
      'BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Ada\nFN:Ada Lovelace\nTEL:+1 555-0100\nEMAIL:ada@example.com\nEND:VCARD'
    );
    expect(vcard.actions?.downloadVcf?.fileName).toBe('Ada-Lovelace.vcf');
    expect(vcard.actions?.downloadVcf?.content).toContain('BEGIN:VCARD');
    expect(vcard.actions?.telHref).toBe('tel:+1555-0100');
    expect(vcard.actions?.mailtoHref).toBe('mailto:ada@example.com');

    const mecard = describeScan('MECARD:N:Turing,Alan;TEL:+441234567890;EMAIL:alan@example.org;;');
    expect(mecard.actions?.downloadVcf?.fileName).toBe('Alan-Turing.vcf');
    expect(mecard.actions?.downloadVcf?.content).toContain('BEGIN:VCARD');
    expect(mecard.actions?.downloadVcf?.content).toContain('VERSION:3.0');
    expect(mecard.actions?.telHref).toBe('tel:+441234567890');
    expect(mecard.actions?.mailtoHref).toBe('mailto:alan@example.org');

    const vevent = describeScan('BEGIN:VEVENT\nSUMMARY:Team Sync\nDTSTART:20261003T100000Z\nEND:VEVENT');
    expect(vevent.actions?.downloadIcs?.fileName).toBe('Team-Sync.ics');
    expect(vevent.actions?.downloadIcs?.content).toContain('BEGIN:VCALENDAR');
    expect(vevent.actions?.downloadIcs?.content).toContain('BEGIN:VEVENT');

    const wifi = describeScan('WIFI:T:WPA;S:OfficeNet;P:s3cr3t;;');
    expect(wifi.actions?.wifiPassphrase).toBe('s3cr3t');
    expect(wifi.actions?.wifiSsid).toBe('OfficeNet');

    expect(describeScan('tel:+15551234567').actions?.telHref).toBe('tel:+15551234567');
    // USSD dialer codes must not get a one-click call action.
    expect(describeScan('tel:*#06#').actions?.telHref).toBeUndefined();

    expect(describeScan('SMSTO:+15551234567:Hello there').actions?.smsHref).toBe('sms:+15551234567?body=Hello%20there');
    expect(describeScan('MATMSG:TO:team@example.com;SUB:Hi;BODY:Test;;').actions?.mailtoHref).toBe(
      'mailto:team@example.com?subject=Hi&body=Test'
    );
  });

  it('produces no structured actions for blocked dangerous schemes', () => {
    expect(describeScan('javascript:alert(1)').actions).toEqual({});
    expect(describeScan('data:text/html,<script>alert(1)</script>').actions).toEqual({});
  });
});
