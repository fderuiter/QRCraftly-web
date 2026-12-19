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

import { CONTACT_SPREADSHEET_FIELDS } from '@/packages/qr-payload/bulkCsv';
import type { Guide } from './guides';

export const contactFilesGuide: Guide = {
  slug: 'create-contact-files',
  title: 'Create contact files from a form or spreadsheet',
  shortTitle: 'Create contact files',
  seoTitle: 'Create VCF Contact Files from Excel or a Form | QRCraftly',
  description: 'Make a vCard from contact details or an Excel or CSV spreadsheet. Learn the column headers, fix invalid rows, and import into a contacts app.',
  lead: 'A contact file (.vcf) contains the details you can save in a contacts app. Use the form to create one contact or upload a spreadsheet to make a file with several contacts.',
  datePublished: '2026-12-19',
  dateModified: '2026-12-19',
  sections: [
    {
      id: 'one-contact',
      heading: 'Save one contact from the form',
      blocks: [
        { type: 'ol', items: [
          'Open the [vCard QR page](/vcard-qr-code). Enter a first name, last name, or organization. Add any other details you want to share.',
          'If you already have a vCard, select Choose a .vcf file to fill the form, then edit the details. The form opens the first contact from a file with several contacts.',
          'Choose Contact file format. Open the preview to check the exact file contents, then select Download contact file (.vcf) or Download MECard text (.txt). You can select the QR contact format independently.',
        ] },
      ],
    },
    {
      id: 'choose-format',
      heading: 'Which contact file format should I choose?',
      blocks: [
        { type: 'table', caption: 'Contact file formats', head: ['Format', 'When to use it', 'What changes'], rows: [
          ['vCard 3.0 (.vcf)', 'Start here for Apple Contacts or Google Contacts.', 'Keeps phone labels, photo links, social profiles and multiline notes.'],
          ['vCard 4.0 (.vcf)', 'Choose this when your reader requests version 4.', 'Social links use custom labels that some apps ignore.'],
          ['vCard 2.1 (.vcf)', 'Use for a legacy address book.', 'Omits social profiles. Encoded text such as =C3=AB is normal in the preview. A compatible app decodes the original characters.'],
          ['MECard text (.txt)', 'Open the file in a text editor and paste the entire record into a MECard reader.', 'Omits photos, social links and phone labels. Addresses and notes each become one line. Some readers ignore job titles and organizations.'],
        ] },
        { type: 'p', text: 'In tests with single and combined files, the Apple Contacts framework preserved Zoë 李 in 3.0 and 2.1 but misread the name in 4.0. The ical.js reader preserved the name and multiline note in 4.0. ZXing read the MECard name, number and address. Test a sample before importing a large list.' },
      ],
    },
    {
      id: 'prepare-excel',
      heading: 'Set up your Excel spreadsheet',
      blocks: [
        { type: 'ol', items: [
          'Open [Spreadsheet to contact files](/spreadsheet-to-vcf) and choose Download Excel template. You can also use the CSV template or start with your own spreadsheet.',
          'Use one worksheet, keep the column headers in row 1, and put one contact on each following row. Enter at least a first name, last name, or organization per contact. Leave unused cells blank and use one value per cell.',
          'Before you type or paste phones, fax numbers, or postal codes, select the columns and choose Text from Home → Number Format in Excel. The Excel template already formats these columns as Text. If Excel removed a plus sign or leading zero, format the cells as Text and re-enter the original values. Changing the format does not restore digits that are gone.',
          'Paste formula results as values. If your workbook has several sheets, copy the contact sheet into a new workbook. Choose File → Save As and select Excel Workbook (.xlsx) or CSV UTF-8 (.csv).',
        ] },
        { type: 'table', caption: 'Supported template columns', head: ['Header', 'Contact field'], rows: CONTACT_SPREADSHEET_FIELDS.map(
          ({ header, label }) => ['`' + header + '`', header === 'phone' ? 'Mobile phone' : label]
        ) },
        { type: 'p', text: 'The spreadsheet supports one email address and one postal address per contact. The single-contact form also has photo and social profile fields.' },
        { type: 'code', language: 'csv', title: 'Example CSV with three contact rows', code: [
          'first_name,last_name,organization,phone,email,postal_code',
          'Zoë,Rivera,Example Studio,+1 202-555-0104,zoe@example.com,02108',
          ',,,020 7946 0958,,00123',
          ',,Example Library,,hello@example.org,',
        ].join('\n') },
      ],
    },
    {
      id: 'match-review-download',
      heading: 'Match your columns, review, and download',
      blocks: [
        { type: 'ol', items: [
          'Select Choose spreadsheet or drop your file onto the upload area. Each file can contain up to 500 data rows and 256 columns and be up to 2 MiB. Split a larger list into smaller files or remove unused columns before uploading.',
          'Review the suggested matches. For a custom header, choose its column manually beside the contact field. For multiple matches, use column numbers and sample values to choose a column or select Skip this field.',
          'Choose Contact file format and check the preview and excluded rows. In the example, Zoë Rivera and Example Library are valid. Data row 2 (Excel row 3) needs a name or organization. Add it in Excel and choose the spreadsheet again, or download only the two valid contacts.',
          'Choose Download valid contacts for one combined contacts.vcf file. Choose Download individual contact files to get a ZIP with a separate .vcf for each contact. For MECard, choose Download MECard text files to get one .txt per valid row in a ZIP. Extract the ZIP before opening individual files.',
        ] },
        { type: 'p', text: 'Blank data rows count toward the displayed row number, and a quoted multiline CSV note belongs to one record. The review shows which rows are excluded. Repeated contacts stay in the download.' },
      ],
    },
    {
      id: 'import-contacts',
      heading: 'Import the file into your contacts app',
      blocks: [
        { type: 'ul', items: [
          'Find the file in your browser’s downloads list or in the folder you chose when saving it.',
          'On a Mac, open Contacts, select File → Import, choose the .vcf file, and click Add if prompted.',
          'In Google Contacts on the web, choose Import → Select file, choose the .vcf, and click Import.',
        ] },
        { type: 'p', text: 'Your contacts app may ask how to handle duplicates or sync the imported contacts to your account. Check a few contacts after importing. Apps may display optional fields differently.' },
      ],
    },
    {
      id: 'troubleshoot',
      heading: 'Fix common import problems',
      blocks: [
        { type: 'ul', items: [
          'A column is missing or mapped to the wrong field. Select the correct column in Match spreadsheet columns. If a header is blank or repeated, use its position and check the sample.',
          'Rows are excluded. Open the row errors, fix the field or add a name or organization in Excel, and re-import.',
          'A number lost a zero or a plus sign. Set the column to Text and re-enter the value from the original source.',
          'Excel files with an .xls extension or several worksheets need a fresh single-sheet .xlsx workbook or a CSV UTF-8 copy.',
          'An optional detail appears in a different place after import. Check how your contacts app handles the field and confirm the exported value using a fictional sample.',
        ] },
      ],
    },
  ],
  sources: [
    { label: 'Microsoft Support — Keeping leading zeros and large numbers', url: 'https://support.microsoft.com/en-gb/excel/keeping-leading-zeros-and-large-numbers', supports: 'Preserving contact numbers and postal codes as text in Excel.' },
    { label: 'Apple Support — Import contacts into Contacts on Mac', url: 'https://support.apple.com/guide/contacts/import-contacts-adrbk1457/mac', supports: 'The VCF import steps on macOS.' },
    { label: 'Google Contacts Help — Import your contacts', url: 'https://support.google.com/contacts/answer/15147365?hl=en', supports: 'The VCF import steps in Google Contacts on the web.' },
  ],
  sourceLinks: [
    { label: 'Contact spreadsheet parser and export source', subpath: 'src/packages/bulk-csv' },
    { label: 'Contact file serialization source', subpath: 'src/packages/qr-payload' },
  ],
  related: ['qr-code-export-and-wallet-options'],
};
