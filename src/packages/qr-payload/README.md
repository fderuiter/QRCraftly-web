# `qr-payload` (`@/packages/qr-payload`)

Stateless QR payload formatting, hydration parsing, RFC 5545 and RFC 6350 escaping, protocol identification, and containment validation. Splits lightweight startup helpers and per-type generator contracts into separate root entry points so initial page chunks stay small.

## Entry points

- `index.ts`: polymorphic `formatPayload`, `validatePayload`, `validateConfig`, `sanitizeConfig`, `identifyProtocol`, `canHydrate`, RFC escaping helpers, and all typed generator contracts.
- `core.ts`: lightweight startup runtime (`sanitizeConfig`, `getQrTypeLabel`, `getSamplePayload`, `SAMPLE_PAYLOADS`, `parseWifiSummary`, `MAX_BULK_CSV_ROWS`, `describeViolation`, `CONTAINMENT_PROFILES`, and shared payload types).
- `contracts.ts`: on-demand contract loader (`UrlContract`, `TextContract`, `loadGeneratorContract`, `validateConfigWithRegistry`, `validateConfigAsync`, `getQrTypeDescriptionAsync`).
- `protocol.ts`: scanner URI protocol parser (`identifyProtocol`, `parseProtocol`, `ParsedProtocol`).
- `bulkCsv.ts`: RFC 4180 CSV parser (`parseCsv`, `decodeCsvBytes`, `CsvParseError`), cell encoding, live preview, and contact column mapping helpers.
- `vcard.ts` also exposes `validateContactFile`, `formatContactFile`, and `prepareContactFile` for independently validating a form or spreadsheet contact and writing a UTF-8 vCard record (default 3.0, 4.0 or legacy 2.1 with quoted-printable) with a final CRLF or a single MECard text record. The optional second argument selects the file format independently of the QR draft.
- `vcardFile.ts`: lazy-loaded `.vcf` contact file reader (`readVCardFile`, `MAX_VCARD_FILE_BYTES`, `VCARD_FILE_ERROR_MESSAGES`).
- `youtube.ts`: YouTube profile URL and handle normalization (`parseYouTubeProfile`, `parseYouTubeInput`, `YT_LABEL`, `YT_PLACEHOLDER`).
- Per-type generator contracts loaded on demand or by type-specific forms: `email.ts`, `event.ts`, `location.ts`, `meeting.ts`, `payment.ts`, `phone.ts`, `sms.ts`, `social.ts`, `vcard.ts`, and `wifi.ts`.

## Boundary rules

- Import only the root entry points listed above (`@/packages/qr-payload` and its root subpath files).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
