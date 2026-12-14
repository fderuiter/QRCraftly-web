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

import { CalendarProvider } from './types';
import type { ParsedProtocol } from './uriParser';

/**
 * Reads which web calendar an add-event link is for. Only links that open a new-event form count:
 * a mailbox, a calendar view or any other page of those sites stays a Website code (#1363).
 * @param parsed - The parsed `http`/`https` URL.
 * @returns The calendar provider, or `null`.
 */
export const calendarLinkProvider = (parsed: ParsedProtocol): CalendarProvider | null => {
  if (parsed.scheme !== 'http' && parsed.scheme !== 'https') return null;
  const slash = parsed.path.indexOf('/');
  const host = (slash === -1 ? parsed.path : parsed.path.substring(0, slash)).toLowerCase().replace(/^www\./, '');
  const route = slash === -1 ? '' : parsed.path.substring(slash);

  if ((host === 'calendar.google.com' || host === 'google.com') && /^\/calendar\/(?:render|event)\b/.test(route)) {
    return parsed.params.get('action')?.toUpperCase() === 'TEMPLATE' ? CalendarProvider.GOOGLE : null;
  }
  if (/^\/calendar\/\d+\/deeplink\/compose\b/.test(route)) {
    if (host === 'outlook.live.com') return CalendarProvider.OUTLOOK;
    if (host === 'outlook.office.com' || host === 'outlook.office365.com') return CalendarProvider.OFFICE365;
  }
  if (host === 'calendar.yahoo.com' && parsed.params.get('v') === '60') return CalendarProvider.YAHOO;
  return null;
};
