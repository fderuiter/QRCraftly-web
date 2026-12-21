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
import { constructEventString, hydrateEventData, EventContract, parseRecurrenceRule, hasChronologicalViolation, buildGoogleCalendarUrl, buildOutlookCalendarUrl, buildYahooCalendarUrl } from '../lib/generators/event';
import { encodeBulkCell } from '../lib/bulkCsv/cell';
import { parseCsv } from '../lib/bulkCsv/csv';
import { CalendarProvider } from '../lib/types';
import { QRType } from '@/packages/core/types';

describe('Event generator', () => {
  it('constructs and hydrates successfully', () => {
    const data = {
      title: 'Meeting',
      startDate: '2025-01-01T12:30',
      endDate: '2025-01-01T13:30',
      location: 'Room 1',
      description: 'Important meeting\nBe there',
    };
    const str = constructEventString(data);
    const hydrated = hydrateEventData(str);
    expect(hydrated).toEqual(data);
  });

  it('constructs and hydrates recurring events with RRULE', () => {
    const dataWithFreqCount = {
      title: 'Weekly Sync',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'WEEKLY' as const,
      recurrenceCount: 10,
      location: 'Zoom',
      description: 'Team sync',
    };
    const str1 = constructEventString(dataWithFreqCount);
    expect(str1).toContain('RRULE:FREQ=WEEKLY;COUNT=10');
    expect(hydrateEventData(str1)).toEqual(dataWithFreqCount);

    const dataWithFreqOnly = {
      title: 'Daily Standup',
      startDate: '2025-01-01T09:00',
      endDate: '2025-01-01T09:15',
      recurrenceFreq: 'DAILY' as const,
      location: '',
      description: '',
    };
    const str2 = constructEventString(dataWithFreqOnly);
    expect(str2).toContain('RRULE:FREQ=DAILY');
    expect(str2).not.toContain('COUNT=');
    expect(hydrateEventData(str2)).toEqual(dataWithFreqOnly);
  });

  it('handles recurrence edge cases gracefully', () => {
    // 1. Frequency set to NONE or empty -> No RRULE generated
    const dataNone = {
      title: 'One-off',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'NONE' as const,
      recurrenceCount: 5,
      location: '',
      description: '',
    };
    const strNone = constructEventString(dataNone);
    expect(strNone).not.toContain('RRULE');

    // 2. Unrecognized frequency -> No RRULE generated
    const dataInvalidFreq = {
      title: 'Event',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'HOURLY' as unknown as 'DAILY',
      location: '',
      description: '',
    };
    expect(constructEventString(dataInvalidFreq)).not.toContain('RRULE');

    // 3. Non-positive, zero or non-numeric count -> Omit COUNT parameter
    const dataZeroCount = {
      title: 'Event',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'MONTHLY' as const,
      recurrenceCount: 0,
      location: '',
      description: '',
    };
    const strZero = constructEventString(dataZeroCount);
    expect(strZero).toContain('RRULE:FREQ=MONTHLY');
    expect(strZero).not.toContain('COUNT');

    // 4. Hydrating RRULE with unrecognized FREQ or invalid COUNT
    const rawInvalidCount = `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Test\nRRULE:FREQ=YEARLY;COUNT=invalid\nEND:VEVENT\nEND:VCALENDAR`;
    const hydratedInvalid = hydrateEventData(rawInvalidCount);
    expect(hydratedInvalid.recurrenceFreq).toBe('YEARLY');
    expect(hydratedInvalid.recurrenceCount).toBeUndefined();

    // 5. Large count capped at 999
    const dataLargeCount = {
      title: 'Event',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'DAILY' as const,
      recurrenceCount: 5000,
      location: '',
      description: '',
    };
    const strLarge = constructEventString(dataLargeCount);
    expect(strLarge).toContain('RRULE:FREQ=DAILY;COUNT=999');
    expect(hydrateEventData(strLarge).recurrenceCount).toBe(999);
  });

  it('supports Google Calendar recurrence links and hydration', () => {
    const googleData = {
      provider: CalendarProvider.GOOGLE,
      title: 'Google Sync',
      startDate: '2025-01-01T10:00',
      endDate: '2025-01-01T11:00',
      recurrenceFreq: 'WEEKLY' as const,
      recurrenceCount: 12,
      location: 'Google Meet',
      description: 'Weekly team call',
    };
    const link = constructEventString(googleData);
    expect(link).toContain('calendar.google.com/calendar/render');
    expect(link).toContain('recur=RRULE%3AFREQ%3DWEEKLY%3BCOUNT%3D12');

    const hydrated = hydrateEventData(link);
    expect(hydrated.provider).toBe(CalendarProvider.GOOGLE);
    expect(hydrated.title).toBe('Google Sync');
    expect(hydrated.recurrenceFreq).toBe('WEEKLY');
    expect(hydrated.recurrenceCount).toBe(12);
  });

  it('maintains stable UID for non-recurring events', () => {
    const nonRecurring = {
      title: 'Lunch Meeting',
      startDate: '2025-07-04T12:00:00',
      endDate: '2025-07-04T13:00:00',
      location: 'Cafe',
      description: 'Catch up',
    };
    const now = new Date('2025-01-01T00:00:00Z');
    const str = constructEventString(nonRecurring, { now });
    const uidLine = str.split(/\r?\n/).find((line) => line.startsWith('UID:'));
    expect(uidLine).toBe('UID:9f2a7f4bed35a9f5@qrcraftly.com');
  });

  it('hydrates with missing fields', () => {
    const raw = `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Meeting\nEND:VEVENT\nEND:VCALENDAR`;
    const hydrated = hydrateEventData(raw);
    expect(hydrated.title).toBe('Meeting');
  });

  it('returns default for invalid data', () => {
    expect(hydrateEventData('random')).toEqual({
      title: '',
      startDate: '',
      endDate: '',
      location: '',
      description: '',
    });
  });

  it('parses unescaped fields or unknown fields', () => {
    const raw = `BEGIN:VEVENT\nINVALID:;;;\nEND:VEVENT`;
    const hydrated = hydrateEventData(raw);
    expect(hydrated.title).toBe('');
  });

  it('handles empty parts in EVENT', () => {
    const raw = `BEGIN:VEVENT\nSUMMARY:\nDTSTART:\nDTEND:\nLOCATION:\nDESCRIPTION:\nEND:VEVENT`;
    const hydrated = hydrateEventData(raw);
    expect(hydrated.title).toBe('');
    expect(hydrated.startDate).toBe('');
    expect(hydrated.endDate).toBe('');
    expect(hydrated.location).toBe('');
    expect(hydrated.description).toBe('');
  });

  it('handles lines with only colon', () => {
    const raw = `BEGIN:VEVENT\n:value\nEND:VEVENT`;
    const hydrated = hydrateEventData(raw);
    expect(hydrated.title).toBe('');
  });

  it('handles invalid date formats in EVENT', () => {
    const raw = `BEGIN:VEVENT\nDTSTART:invalid-date\nDTEND:not-a-date\nEND:VEVENT`;
    const hydrated = hydrateEventData(raw);
    expect(hydrated.startDate).toBe('invalid-date');
    expect(hydrated.endDate).toBe('not-a-date');
  });

  it('handles invalid dates when constructing event string', () => {
    const data = {
      title: 'Meeting',
      startDate: 'invalid-date',
      endDate: 'not-a-date',
      location: '',
      description: '',
    };
    const str = constructEventString(data);
    // An unreadable date is left out, never written through as raw text (#1160).
    expect(str).not.toContain('DTSTART');
    expect(str).not.toContain('DTEND');
    expect(str).not.toContain('invalid');
    expect(str).not.toContain('NaN');
  });

  it('builds no code when nothing is typed (#1272)', () => {
    const data = {
      title: undefined as unknown as string,
      startDate: undefined as unknown as string,
      endDate: undefined as unknown as string,
      location: '  ',
      description: undefined as unknown as string,
    };
    expect(constructEventString(data)).toBe('');
  });

  it('handles undefined fields during escaping', () => {
    const data = {
      title: 'Standup',
      startDate: undefined as unknown as string,
      endDate: undefined as unknown as string,
      location: undefined as unknown as string,
      description: undefined as unknown as string,
    };
    const str = constructEventString(data);
    // Empty properties are omitted (RFC 5545); UID and DTSTAMP are always present
    expect(str).toContain('UID:');
    expect(str).toContain('DTSTAMP:');
    expect(str).toContain('SUMMARY:Standup');
    expect(str).not.toContain('DTSTART');
    expect(str).not.toContain('DTEND');
    expect(str).not.toContain('LOCATION:');
    expect(str).not.toContain('DESCRIPTION:');
  });

  it('implements EventContract correctly', () => {
    expect(EventContract.type).toBe(QRType.EVENT);
    expect(EventContract.matches('BEGIN:VEVENT')).toBe(true);
    expect(EventContract.matches('OTHER')).toBe(false);

    // Valid payload should have no violations
    const validRaw = 'BEGIN:VEVENT\nSUMMARY:Launch Party\nDTSTART:20260501T183000\nEND:VEVENT';
    expect(EventContract.validate?.(validRaw)).toEqual([]);

    // Missing summary and start date should trigger violations
    expect(EventContract.validate?.('BEGIN:VEVENT')).toEqual([
      'EVENT_MISSING_SUMMARY',
      'EVENT_MISSING_START',
    ]);

    // Chronological violation (end before start)
    const invalidChrono =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nDTEND:20260501T173000\nEND:VEVENT';
    expect(EventContract.validate?.(invalidChrono)).toEqual(['EVENT_CHRONOLOGICAL_VIOLATION']);

    // Dangerous URL injection in location or description
    const dangerousUrlLoc =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:javascript:alert(1)\nEND:VEVENT';
    expect(EventContract.validate?.(dangerousUrlLoc)).toEqual(['URI_INJECTION_VIOLATION']);

    // Safe URL in location or description (should not trigger any violation)
    const safeUrlLoc =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:https://example.com\nDESCRIPTION:Check out https://google.com\nEND:VEVENT';
    expect(EventContract.validate?.(safeUrlLoc)).toEqual([]);

    // URL-like description (exactly a URL) to cover isUrlLike(data.description)
    const urlDesc =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nDESCRIPTION:https://example.com\nEND:VEVENT';
    expect(EventContract.validate?.(urlDesc)).toEqual([]);

    // Valid event with both start and end dates (DTEND >= DTSTART)
    const validChronoWithEnd =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nDTEND:20260501T193000\nEND:VEVENT';
    expect(EventContract.validate?.(validChronoWithEnd)).toEqual([]);

    // Unreadable dates are rejected, and are not mistaken for a chronology problem (#1160)
    const invalidChronoDates =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:invalid\nDTEND:invalid\nEND:VEVENT';
    expect(EventContract.validate?.(invalidChronoDates)).toEqual(['EVENT_INVALID_DATE_VIOLATION']);
  });

  it('rejects various obfuscated and embedded malicious protocol payloads in location and description', () => {
    // 1. Double-URL encoded javascript payload
    const rawDoubleEncoded =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:%25%36%61%25%36%31%25%37%36%25%36%31%25%37%33%25%36%33%25%37%32%25%36%39%25%37%30%25%37%34%3Aalert(1)\nEND:VEVENT';
    expect(EventContract.validate?.(rawDoubleEncoded)).toEqual(['URI_INJECTION_VIOLATION']);

    // 2. JavaScript payload embedded inside markdown link
    const rawMarkdown =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nDESCRIPTION:Join the meeting [here](javascript:alert(1))\nEND:VEVENT';
    expect(EventContract.validate?.(rawMarkdown)).toEqual(['URI_INJECTION_VIOLATION']);

    // 3. HTML tag with dangerous data scheme URL
    const rawHtml =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:<a href="data:text/html,evil">Click</a>\nEND:VEVENT';
    expect(EventContract.validate?.(rawHtml)).toEqual(['URI_INJECTION_VIOLATION']);

    // 4. Multiple levels of HTML entities & URL encoding
    const rawHtmlEntityEncoded =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nDESCRIPTION:&#x6a;&#x61;&#x76;&#x61;&#x73;&#x63;&#x72;&#x69;&#x70;&#x74;:alert(1)\nEND:VEVENT';
    expect(EventContract.validate?.(rawHtmlEntityEncoded)).toEqual(['URI_INJECTION_VIOLATION']);

    // 5. Control/Invisible character obfuscation within javascript protocol
    const rawControlChar =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:java\u200Bscript:alert(1)\nEND:VEVENT';
    expect(EventContract.validate?.(rawControlChar)).toEqual(['URI_INJECTION_VIOLATION']);

    // 6. Safe text containing colons but no dangerous URLs should pass
    const rawSafeColons =
      'BEGIN:VEVENT\nSUMMARY:Meeting\nDTSTART:20260501T183000\nLOCATION:Room: 404, Building: B, Time: 2 PM\nDESCRIPTION:Visit us: http://example.com/map\nEND:VEVENT';
    expect(EventContract.validate?.(rawSafeColons)).toEqual([]);
  });

  it('constructs event with regional timezone parameters (TZID)', () => {
    const dataWithTzid = {
      title: 'Meeting',
      startDate: '2025-01-01T12:30;TZID=America/New_York',
      endDate: '2025-01-01T13:30;TZID=America/New_York',
      location: 'Room 1',
      description: 'Important meeting',
    };
    const str = constructEventString(dataWithTzid);
    // A TZID needs a VTIMEZONE block, so zoned times are written in UTC (#1281)
    expect(str).not.toContain('TZID=');
    expect(str).toContain('X-WR-TIMEZONE:America/New_York');
    expect(str).toContain('DTSTART:20250101T173000Z');
    expect(str).toContain('DTEND:20250101T183000Z');
  });

  describe('Timezone selection', () => {
    it('constructs and hydrates event with explicit regional timezone property', () => {
      const data = {
        title: 'Team Sync',
        startDate: '2025-06-15T09:00',
        endDate: '2025-06-15T10:00',
        timezone: 'America/New_York',
        location: 'Conference Room A',
        description: 'Quarterly review',
      };
      const str = constructEventString(data);
      expect(str).toContain('X-WR-TIMEZONE:America/New_York');
      expect(str).toContain('DTSTART:20250615T130000Z');
      expect(str).toContain('DTEND:20250615T140000Z');

      const hydrated = hydrateEventData(str);
      expect(hydrated).toEqual(data);
    });

    it('constructs and hydrates event with explicit UTC timezone property', () => {
      const data = {
        title: 'Global All-Hands',
        startDate: '2025-06-15T14:00',
        endDate: '2025-06-15T15:00',
        timezone: 'UTC',
        location: 'Online',
        description: 'Company updates',
      };
      const str = constructEventString(data);
      expect(str).toContain('DTSTART:20250615T140000Z');
      expect(str).toContain('DTEND:20250615T150000Z');
      expect(str).not.toContain('TZID=');

      const hydrated = hydrateEventData(str);
      expect(hydrated).toEqual(data);
    });

    it('updates UID hash when timezone is changed', () => {
      const baseData = {
        title: 'Conference',
        startDate: '2025-09-01T09:00',
        endDate: '2025-09-01T17:00',
        location: 'Convention Center',
        description: 'Tech summit',
      };

      const strNoTz = constructEventString(baseData, { now: new Date('2025-01-01T00:00:00Z') });
      const strNy = constructEventString({ ...baseData, timezone: 'America/New_York' }, { now: new Date('2025-01-01T00:00:00Z') });
      const strTokyo = constructEventString({ ...baseData, timezone: 'Asia/Tokyo' }, { now: new Date('2025-01-01T00:00:00Z') });

      const extractUid = (payload: string) => payload.match(/UID:(.+)/)?.[1];

      const uidNoTz = extractUid(strNoTz);
      const uidNy = extractUid(strNy);
      const uidTokyo = extractUid(strTokyo);

      expect(uidNoTz).toBeDefined();
      expect(uidNy).toBeDefined();
      expect(uidTokyo).toBeDefined();

      expect(uidNy).not.toBe(uidNoTz);
      expect(uidTokyo).not.toBe(uidNy);

      // Same timezone yields identical UID
      const strNyRepeat = constructEventString({ ...baseData, timezone: 'America/New_York' }, { now: new Date('2025-01-01T00:00:00Z') });
      expect(extractUid(strNyRepeat)).toBe(uidNy);
    });

    it('preserves valid IANA zones including Etc/GMT offsets and multi-segment zones', () => {
      for (const timezone of ['Asia/Tokyo', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires']) {
        const data = {
          title: 'Global Sync',
          startDate: '2025-06-15T09:00',
          endDate: '2025-06-15T10:00',
          timezone,
          location: 'Online',
          description: 'Timezone regression check',
        };
        const payload = constructEventString(data);
        expect(payload).toContain(`X-WR-TIMEZONE:${timezone}`);
        expect(hydrateEventData(payload)).toEqual(data);
      }
    });

    it('blocks CRLF property injection in constructEventString across UTC/wall-clock and URL providers', () => {
      const injectedZone = 'America/New_York\r\nATTENDEE:mailto:attacker@example.com\r\nBEGIN:VALARM';

      // Start is UTC and end is wall-clock with CRLF-injected timezone
      const mixedPayload = constructEventString({
        title: 'Security Review',
        startDate: '2025-06-15T09:00Z',
        endDate: '2025-06-15T10:00',
        timezone: injectedZone,
        location: 'Room 1',
        description: 'Check headers',
      });
      expect(mixedPayload).not.toContain('X-WR-TIMEZONE:');
      expect(mixedPayload).not.toContain('ATTENDEE:');
      expect(mixedPayload).not.toContain('BEGIN:VALARM');
      expect(mixedPayload).toContain('DTSTART:20250615T090000Z');
      expect(mixedPayload).toContain('DTEND:20250615T100000');

      // Both timestamps wall-clock with CRLF-injected or unknown timezone
      const wallPayload = constructEventString({
        title: 'Security Review',
        startDate: '2025-06-15T09:00',
        endDate: '2025-06-15T10:00',
        timezone: injectedZone,
        location: '',
        description: '',
      });
      expect(wallPayload).not.toContain('X-WR-TIMEZONE:');
      expect(wallPayload).not.toContain('ATTENDEE:');
      expect(wallPayload).toContain('DTSTART:20250615T090000');
      expect(wallPayload).toContain('DTEND:20250615T100000');

      // Google and Outlook URLs drop invalid ctz values
      const googleUrl = constructEventString({
        provider: CalendarProvider.GOOGLE,
        title: 'Security Review',
        startDate: '2025-06-15T09:00',
        endDate: '2025-06-15T10:00',
        timezone: injectedZone,
        location: '',
        description: '',
      });
      expect(googleUrl).not.toContain('ctz=');
      expect(googleUrl).not.toContain('ATTENDEE');

      const outlookUrl = constructEventString({
        provider: CalendarProvider.OUTLOOK,
        title: 'Security Review',
        startDate: '2025-06-15T09:00',
        endDate: '2025-06-15T10:00',
        timezone: injectedZone,
        location: '',
        description: '',
      });
      expect(outlookUrl).not.toContain('ctz=');
      expect(outlookUrl).not.toContain('ATTENDEE');
    });

    it('drops percent-encoded CRLF ctz parameters when hydrating Google and Outlook URLs', () => {
      const encodedInjectedCtz = encodeURIComponent('America/New_York\r\nATTENDEE:mailto:attacker@example.com');

      const googleUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=Standup&dates=20250615T090000Z/20250615T100000&ctz=${encodedInjectedCtz}`;
      const hydratedGoogle = hydrateEventData(googleUrl);
      expect(hydratedGoogle.timezone).toBeUndefined();
      const reencodedGoogleIcal = constructEventString({ ...hydratedGoogle, provider: CalendarProvider.ICAL });
      expect(reencodedGoogleIcal).not.toContain('X-WR-TIMEZONE:');
      expect(reencodedGoogleIcal).not.toContain('ATTENDEE:');

      const outlookUrl = `https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=Standup&startdt=2025-06-15T09:00:00Z&enddt=2025-06-15T10:00:00&ctz=${encodedInjectedCtz}`;
      const hydratedOutlook = hydrateEventData(outlookUrl);
      expect(hydratedOutlook.timezone).toBeUndefined();
      const reencodedOutlookIcal = constructEventString({ ...hydratedOutlook, provider: CalendarProvider.ICAL });
      expect(reencodedOutlookIcal).not.toContain('X-WR-TIMEZONE:');
      expect(reencodedOutlookIcal).not.toContain('ATTENDEE:');

      // Raw iCalendar with invalid TZID leaves timezone unset
      const rawInvalidTzid = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:Test\r\nDTSTART;TZID=Mars/Olympus_Mons:20250615T090000\r\nEND:VEVENT\r\nEND:VCALENDAR';
      expect(hydrateEventData(rawInvalidTzid).timezone).toBeUndefined();
    });

    it('blocks CRLF timezone injection arriving through bulk CSV cells parsed with parseCsv and encodeBulkCell', () => {
      const encodedInjectedCtz = encodeURIComponent('America/New_York\r\nATTENDEE:mailto:attacker@example.com');
      const googleCell = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=Bulk+Event&dates=20250615T090000Z/20250615T100000&ctz=${encodedInjectedCtz}`;
      const outlookCell = `https://outlook.office.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=Bulk+Office&startdt=2025-06-15T09:00:00Z&enddt=2025-06-15T10:00:00&ctz=${encodedInjectedCtz}`;
      const csv = `name,payload\nRow1,"${googleCell}"\nRow2,"${outlookCell}"`;

      const table = parseCsv(csv);
      expect(table.rows).toHaveLength(2);

      for (const row of table.rows) {
        const encodedUrl = encodeBulkCell(row.payload, 'link');
        const hydrated = hydrateEventData(encodedUrl);
        expect(hydrated.timezone).toBeUndefined();

        const ical = constructEventString({ ...hydrated, provider: CalendarProvider.ICAL });
        expect(ical).not.toContain('X-WR-TIMEZONE:');
        expect(ical).not.toContain('ATTENDEE:');

        const reconstructedUrl = constructEventString(hydrated);
        expect(reconstructedUrl).not.toContain('ctz=');
        expect(reconstructedUrl).not.toContain('ATTENDEE');
      }
    });
  });

  describe('Web calendar providers', () => {
    it('constructs and hydrates Google Calendar URLs', () => {
      const data = {
        title: 'Launch Party',
        startDate: '2026-10-15T10:00',
        endDate: '2026-10-15T12:00',
        location: 'San Francisco, CA',
        description: 'Launch event details',
        provider: CalendarProvider.GOOGLE,
      };
      const url = constructEventString(data);
      expect(url).toContain('https://calendar.google.com/calendar/render?');
      expect(url).toContain('action=TEMPLATE');
      expect(url).toContain('text=Launch+Party');
      expect(url).toContain('dates=20261015T100000');
      expect(url).toContain('location=San+Francisco%2C+CA');
      expect(url).toContain('details=Launch+event+details');

      const hydrated = hydrateEventData(url);
      expect(hydrated).toEqual(data);
    });

    it('constructs and hydrates Outlook Web URLs', () => {
      const data = {
        title: 'Weekly Sync',
        startDate: '2026-10-15T10:00',
        endDate: '2026-10-15T11:00',
        location: 'Conference Room B',
        description: 'Team update',
        provider: CalendarProvider.OUTLOOK,
      };
      const url = constructEventString(data);
      expect(url).toContain('https://outlook.live.com/calendar/0/deeplink/compose?');
      expect(url).toContain('rru=addevent');
      expect(url).toContain('subject=Weekly+Sync');
      expect(url).toContain('startdt=2026-10-15T10%3A00%3A00');
      expect(url).toContain('enddt=2026-10-15T11%3A00%3A00');
      expect(url).toContain('body=Team+update');

      const hydrated = hydrateEventData(url);
      expect(hydrated).toEqual(data);
    });

    it('constructs and hydrates Office 365 URLs', () => {
      const data = {
        title: 'Board Meeting',
        startDate: '2026-10-15T09:00',
        endDate: '2026-10-15T10:00',
        location: 'Executive Suite',
        description: 'Q3 Financials',
        provider: CalendarProvider.OFFICE365,
      };
      const url = constructEventString(data);
      expect(url).toContain('https://outlook.office.com/calendar/0/deeplink/compose?');
      expect(url).toContain('subject=Board+Meeting');

      const hydrated = hydrateEventData(url);
      expect(hydrated).toEqual(data);
    });

    it('constructs and hydrates Yahoo Calendar URLs', () => {
      const data = {
        title: 'Tech Webinar',
        startDate: '2026-10-15T14:00',
        endDate: '2026-10-15T15:00',
        location: 'Online',
        description: 'Live QA Session',
        provider: CalendarProvider.YAHOO,
      };
      const url = constructEventString(data);
      expect(url).toContain('https://calendar.yahoo.com/?');
      expect(url).toContain('v=60');
      expect(url).toContain('TITLE=Tech+Webinar');
      expect(url).toContain('ST=20261015T140000');
      expect(url).toContain('ET=20261015T150000');
      expect(url).toContain('in_loc=Online');
      expect(url).toContain('DESC=Live+QA+Session');

      const hydrated = hydrateEventData(url);
      expect(hydrated).toEqual(data);
    });

    it('never encodes a blank end time on a timed event as a 0-minute interval across providers', () => {
      const baseData = {
        title: 'Keynote Session',
        startDate: '2026-10-15T10:00',
        endDate: '',
        location: 'Auditorium',
        description: 'Keynote presentation',
      };

      const icalPayload = constructEventString({ ...baseData, provider: CalendarProvider.ICAL });
      expect(icalPayload).toContain('DTSTART:20261015T100000');
      expect(icalPayload).not.toContain('DTEND');

      const googleUrl = constructEventString({ ...baseData, provider: CalendarProvider.GOOGLE });
      expect(googleUrl).toContain('dates=20261015T100000%2F20261015T110000');
      expect(googleUrl).not.toContain('dates=20261015T100000%2F20261015T100000');

      // Handles midnight rollover cleanly when defaulting Google Calendar end time to +1 hour
      const lateNightGoogle = constructEventString({
        ...baseData,
        startDate: '2026-10-15T23:30',
        timezone: 'UTC',
        provider: CalendarProvider.GOOGLE,
      });
      expect(lateNightGoogle).toContain('dates=20261015T233000Z%2F20261016T003000Z');

      const outlookUrl = constructEventString({ ...baseData, provider: CalendarProvider.OUTLOOK });
      expect(outlookUrl).toContain('startdt=2026-10-15T10%3A00%3A00');
      expect(outlookUrl).not.toContain('enddt=');

      const officeUrl = constructEventString({ ...baseData, provider: CalendarProvider.OFFICE365 });
      expect(officeUrl).toContain('startdt=2026-10-15T10%3A00%3A00');
      expect(officeUrl).not.toContain('enddt=');

      const yahooUrl = constructEventString({ ...baseData, provider: CalendarProvider.YAHOO });
      expect(yahooUrl).toContain('ST=20261015T100000');
      expect(yahooUrl).not.toContain('ET=');
    });

    it('safely falls back to iCal if an invalid provider string arrives', () => {
      const data = {
        title: 'Fallback Test',
        startDate: '2026-10-15T10:00',
        endDate: '2026-10-15T12:00',
        location: 'Main Hall',
        description: 'Testing invalid provider fallback',
        provider: 'invalid-provider-name',
      };

      const payload = constructEventString(data);
      expect(payload).toContain('BEGIN:VCALENDAR');
      expect(payload).toContain('BEGIN:VEVENT');
      expect(payload).toContain('SUMMARY:Fallback Test');
      expect(payload).not.toContain('https://');
    });

    it('identifies web calendar URLs as QRType.EVENT via identifyProtocol and EventContract.matches', () => {
      const googleUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Party&dates=20261015T100000/20261015T120000';
      const outlookUrl = 'https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=Sync';
      const officeUrl = 'https://outlook.office.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=Sync';
      const yahooUrl = 'https://calendar.yahoo.com/?v=60&TITLE=Webinar&ST=20261015T140000';

      expect(identifyProtocol(googleUrl)).toBe(QRType.EVENT);
      expect(identifyProtocol(outlookUrl)).toBe(QRType.EVENT);
      expect(identifyProtocol(officeUrl)).toBe(QRType.EVENT);
      expect(identifyProtocol(yahooUrl)).toBe(QRType.EVENT);

      expect(EventContract.matches(googleUrl)).toBe(true);
      expect(EventContract.matches(outlookUrl)).toBe(true);
      expect(EventContract.matches(officeUrl)).toBe(true);
      expect(EventContract.matches(yahooUrl)).toBe(true);
    });

    it('validates web calendar URLs correctly via EventContract.validate', () => {
      const googleUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Party&dates=20261015T100000/20261015T120000&location=Main+Hall&details=Fun+time';
      expect(EventContract.validate?.(googleUrl)).toEqual([]);

      const dangerousGoogleUrl = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Party&dates=20261015T100000/20261015T120000&location=javascript:alert(1)';
      expect(EventContract.validate?.(dangerousGoogleUrl)).toEqual(['URI_INJECTION_VIOLATION']);
    });

    it('constructs and hydrates all-day web calendar URLs', () => {
      const allDayData = {
        title: 'Conference Day',
        startDate: '2026-10-15',
        endDate: '2026-10-16',
        location: 'Hall A',
        description: 'All day conference',
        allDay: true,
      };

      const googleUrl = constructEventString({ ...allDayData, provider: CalendarProvider.GOOGLE });
      expect(googleUrl).toContain('calendar.google.com/calendar/render?');
      expect(googleUrl).toContain('dates=20261015%2F20261017');
      expect(hydrateEventData(googleUrl)).toEqual({ ...allDayData, provider: CalendarProvider.GOOGLE });

      const outlookUrl = constructEventString({ ...allDayData, provider: CalendarProvider.OUTLOOK });
      expect(outlookUrl).toContain('outlook.live.com');
      expect(outlookUrl).toContain('allday=true');
      expect(outlookUrl).toContain('startdt=2026-10-15');
      expect(outlookUrl).toContain('enddt=2026-10-17');
      expect(hydrateEventData(outlookUrl)).toEqual({ ...allDayData, provider: CalendarProvider.OUTLOOK });

      const yahooUrl = constructEventString({ ...allDayData, provider: CalendarProvider.YAHOO });
      expect(yahooUrl).toContain('calendar.yahoo.com');
      expect(yahooUrl).toContain('DUR=allday');
      expect(yahooUrl).toContain('ST=20261015');
      expect(yahooUrl).toContain('ET=20261017');
      expect(hydrateEventData(yahooUrl)).toEqual({ ...allDayData, provider: CalendarProvider.YAHOO });
    });
  });

  describe('Shared recurrence rule parser', () => {
    it('parses valid FREQ and COUNT from RRULE string', () => {
      expect(parseRecurrenceRule('FREQ=WEEKLY;COUNT=5')).toEqual({
        recurrenceFreq: 'WEEKLY',
        recurrenceCount: 5,
      });
      expect(parseRecurrenceRule('RRULE:FREQ=DAILY;COUNT=30')).toEqual({
        recurrenceFreq: 'DAILY',
        recurrenceCount: 30,
      });
      expect(parseRecurrenceRule('FREQ=MONTHLY')).toEqual({
        recurrenceFreq: 'MONTHLY',
      });
      expect(parseRecurrenceRule('FREQ=YEARLY;COUNT=1')).toEqual({
        recurrenceFreq: 'YEARLY',
        recurrenceCount: 1,
      });
    });

    it('returns empty object for undefined or empty string', () => {
      expect(parseRecurrenceRule()).toEqual({});
      expect(parseRecurrenceRule('')).toEqual({});
      expect(parseRecurrenceRule('UNKNOWN_FORMAT')).toEqual({});
    });

    it('caps count at 999 and ignores non-positive counts', () => {
      expect(parseRecurrenceRule('FREQ=DAILY;COUNT=1500')).toEqual({
        recurrenceFreq: 'DAILY',
        recurrenceCount: 999,
      });
      expect(parseRecurrenceRule('FREQ=DAILY;COUNT=0')).toEqual({
        recurrenceFreq: 'DAILY',
      });
    });
  });

  describe('Shared calendar URL builders', () => {
    const baseEvent = {
      title: 'Sprint Planning',
      startDate: '2026-10-15T09:00',
      endDate: '2026-10-15T10:00',
      location: 'Room 101',
      description: 'Sprint planning session',
    };

    it('builds Google Calendar URL with timed or all-day configurations', () => {
      const timedUrl = buildGoogleCalendarUrl(baseEvent, {
        dates: '20261015T090000/20261015T100000',
        ctz: 'UTC',
      });
      expect(timedUrl).toContain('https://calendar.google.com/calendar/render?');
      expect(timedUrl).toContain('action=TEMPLATE');
      expect(timedUrl).toContain('text=Sprint+Planning');
      expect(timedUrl).toContain('dates=20261015T090000%2F20261015T100000');
      expect(timedUrl).toContain('ctz=UTC');

      const allDayUrl = buildGoogleCalendarUrl(baseEvent, {
        dates: '20261015/20261016',
      });
      expect(allDayUrl).toContain('dates=20261015%2F20261016');
      expect(allDayUrl).not.toContain('ctz=');
    });

    it('builds Outlook and Office 365 URLs with timed or all-day configurations', () => {
      const timedOutlook = buildOutlookCalendarUrl(baseEvent, CalendarProvider.OUTLOOK, {
        startdt: '2026-10-15T09:00:00',
        enddt: '2026-10-15T10:00:00',
        ctz: 'America/New_York',
      });
      expect(timedOutlook).toContain('outlook.live.com');
      expect(timedOutlook).toContain('startdt=2026-10-15T09%3A00%3A00');
      expect(timedOutlook).toContain('ctz=America%2FNew_York');

      const allDayOffice = buildOutlookCalendarUrl(baseEvent, CalendarProvider.OFFICE365, {
        startdt: '2026-10-15',
        enddt: '2026-10-16',
        allDay: true,
      });
      expect(allDayOffice).toContain('outlook.office.com');
      expect(allDayOffice).toContain('allday=true');
      expect(allDayOffice).toContain('startdt=2026-10-15');
      expect(allDayOffice).not.toContain('ctz=');
    });

    it('builds Yahoo Calendar URL with timed or all-day configurations', () => {
      const timedYahoo = buildYahooCalendarUrl(baseEvent, {
        st: '20261015T090000Z',
        et: '20261015T100000Z',
      });
      expect(timedYahoo).toContain('calendar.yahoo.com');
      expect(timedYahoo).toContain('ST=20261015T090000Z');
      expect(timedYahoo).toContain('ET=20261015T100000Z');
      expect(timedYahoo).not.toContain('DUR=allday');

      const allDayYahoo = buildYahooCalendarUrl(baseEvent, {
        st: '20261015',
        et: '20261016',
        allDay: true,
      });
      expect(allDayYahoo).toContain('ST=20261015');
      expect(allDayYahoo).toContain('ET=20261016');
      expect(allDayYahoo).toContain('DUR=allday');
    });
  });

  describe('hasChronologicalViolation', () => {
    it('returns false when either or both dates are empty', () => {
      expect(hasChronologicalViolation()).toBe(false);
      expect(hasChronologicalViolation('', '')).toBe(false);
      expect(hasChronologicalViolation('2026-10-15T10:00', '')).toBe(false);
      expect(hasChronologicalViolation('', '2026-10-15T10:00')).toBe(false);
      expect(hasChronologicalViolation(undefined, '2026-10-15T10:00')).toBe(false);
      expect(hasChronologicalViolation('2026-10-15T10:00', undefined)).toBe(false);
    });

    it('returns false for valid timed event chronology and equal timestamps', () => {
      expect(hasChronologicalViolation('2026-10-15T09:00', '2026-10-15T10:00')).toBe(false);
      expect(hasChronologicalViolation('2026-10-15T10:00', '2026-10-15T10:00')).toBe(false);
    });

    it('returns true when end time precedes start time in timed events', () => {
      expect(hasChronologicalViolation('2026-10-15T11:00', '2026-10-15T10:00')).toBe(true);
      expect(hasChronologicalViolation('2026-10-16T09:00', '2026-10-15T18:00')).toBe(true);
    });

    it('evaluates all-day event chronology correctly', () => {
      // Multi-day and single-day valid
      expect(hasChronologicalViolation('2026-10-15', '2026-10-16')).toBe(false);
      expect(hasChronologicalViolation('2026-10-15', '2026-10-15')).toBe(false);
      // Inverted all-day
      expect(hasChronologicalViolation('2026-10-16', '2026-10-15')).toBe(true);
    });

    it('handles regional timezone parameters (TZID)', () => {
      expect(
        hasChronologicalViolation(
          '2026-10-15T12:00;TZID=America/New_York',
          '2026-10-15T13:00;TZID=America/New_York'
        )
      ).toBe(false);
      expect(
        hasChronologicalViolation(
          '2026-10-15T14:00;TZID=America/New_York',
          '2026-10-15T13:00;TZID=America/New_York'
        )
      ).toBe(true);
    });

    it('handles compact RFC 5545 date formats', () => {
      expect(hasChronologicalViolation('20261015T090000', '20261015T100000')).toBe(false);
      expect(hasChronologicalViolation('20261015T110000', '20261015T100000')).toBe(true);
      expect(hasChronologicalViolation('20261015', '20261016')).toBe(false);
      expect(hasChronologicalViolation('20261016', '20261015')).toBe(true);
    });

    it('returns false when dates do not parse as valid dates', () => {
      expect(hasChronologicalViolation('invalid', 'invalid')).toBe(false);
      expect(hasChronologicalViolation('2026-10-15T10:00', 'invalid')).toBe(false);
      expect(hasChronologicalViolation('invalid', '2026-10-15T10:00')).toBe(false);
    });

    it('accepts an object parameter with startDate and endDate', () => {
      expect(hasChronologicalViolation({ startDate: '2026-10-15T09:00', endDate: '2026-10-15T10:00' })).toBe(false);
      expect(hasChronologicalViolation({ startDate: '2026-10-15T11:00', endDate: '2026-10-15T10:00' })).toBe(true);
    });
  });
});
