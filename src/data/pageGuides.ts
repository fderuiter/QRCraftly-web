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


import { getGuide } from './guides';
import type { RelatedPage } from './relatedPages';

/**
 * The guides each tool page links to in its body, by registry id (#1309). Each guide is linked
 * from at least three tool pages, so search engines do not see it as reachable only from the
 * `/guides` index. `pageGuides.test.ts` checks both.
 */
export const PAGE_GUIDES: Readonly<Record<string, readonly string[]>> = {
  index: ['why-qr-codes-stop-working', 'static-vs-dynamic-qr-codes', 'how-to-print-a-qr-code-that-scans'],
  'free-forever': ['qr-code-without-subscription', 'why-qr-codes-stop-working', 'static-vs-dynamic-qr-codes'],
  'pdf-qr-code': ['why-qr-codes-stop-working', 'static-vs-dynamic-qr-codes', 'qr-code-export-and-wallet-options'],
  'menu-qr-code': ['qr-code-without-subscription', 'how-to-print-a-qr-code-that-scans', 'why-qr-codes-stop-working'],
  'google-review-qr-code': ['static-vs-dynamic-qr-codes', 'how-to-print-a-qr-code-that-scans'],
  'qr-code-with-logo': ['qr-code-error-correction-explained', 'how-to-print-a-qr-code-that-scans', 'qr-code-customization-parameters'],
  'mosaic-qr-code': ['qr-code-error-correction-explained', 'how-to-print-a-qr-code-that-scans', 'qr-code-customization-parameters'],
  'spreadsheet-to-vcf': ['create-contact-files'],
  'bulk-csv-qr-code': ['create-contact-files', 'how-to-print-a-qr-code-that-scans', 'developer-integration-guide'],
  'payment-qr-code': ['qr-code-scams-quishing'],
  'qr-code-scanner': ['qr-code-scams-quishing', 'why-qr-codes-stop-working'],
  'qr-code-checker': ['qr-code-scams-quishing', 'how-to-print-a-qr-code-that-scans', 'qr-code-error-correction-explained'],
  arcade: ['qr-code-error-correction-explained', 'developer-integration-guide'],
  'qr-code-size-calculator': ['how-to-print-a-qr-code-that-scans', 'qr-code-error-correction-explained'],
  'wifi-qr-code': ['how-to-print-a-qr-code-that-scans', 'qr-code-scams-quishing', 'qr-code-export-and-wallet-options'],
  'vcard-qr-code': ['create-contact-files', 'how-to-print-a-qr-code-that-scans', 'static-vs-dynamic-qr-codes', 'qr-code-export-and-wallet-options'],
  'email-qr-code': ['static-vs-dynamic-qr-codes', 'why-qr-codes-stop-working'],
  'sms-qr-code': ['static-vs-dynamic-qr-codes', 'why-qr-codes-stop-working'],
  'phone-qr-code': ['how-to-print-a-qr-code-that-scans', 'why-qr-codes-stop-working'],
  'text-qr-code': ['qr-code-error-correction-explained', 'static-vs-dynamic-qr-codes'],
  'event-qr-code': ['how-to-print-a-qr-code-that-scans', 'why-qr-codes-stop-working'],
  'location-qr-code': ['how-to-print-a-qr-code-that-scans', 'static-vs-dynamic-qr-codes'],
  'meeting-qr-code': ['why-qr-codes-stop-working', 'static-vs-dynamic-qr-codes'],
  'social-qr-code': ['static-vs-dynamic-qr-codes', 'how-to-print-a-qr-code-that-scans'],
  'static-qr-code-generator': ['qr-code-without-subscription', 'static-vs-dynamic-qr-codes', 'why-qr-codes-stop-working'],
  'svg-qr-code': ['how-to-print-a-qr-code-that-scans', 'qr-code-error-correction-explained', 'developer-integration-guide', 'qr-code-customization-parameters', 'qr-code-export-and-wallet-options'],
  'file-transfer': ['developer-integration-guide'],
};

/**
 * Lists the guides a page links to.
 * @param id - Registry id of the page.
 * @returns Links to the page's guides, empty for pages without any.
 */
export function getPageGuides(id: string): RelatedPage[] {
  const lookupId = id === 'file-transfer/receive' ? 'file-transfer' : id;
  return (PAGE_GUIDES[lookupId] ?? []).flatMap((slug) => {
    const guide = getGuide(slug);
    return guide ? [{ id: `guides/${slug}`, name: guide.shortTitle, href: `/guides/${slug}` }] : [];
  });
}
