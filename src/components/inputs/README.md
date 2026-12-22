# Input Components

This directory contains modular React components for each specific QR code data type. These components are orchestrated by `src/components/InputPanel.tsx` (which imports `TypeSelector` and `useInputLogic` directly rather than through a barrel so unused forms stay code-split).

Each non-URL/non-Text type co-locates its payload contract and form validator in an `InputRuntime` registered synchronously on its own landing page via `QRTypePage` (`inputRuntime` prop) or loaded on demand through `inputRuntimes.ts` when switching types or editing a scanned code in place.

## Component Pattern

Each input component follows a consistent pattern:

1.  **Strict Props**: Takes a `data` object (specific to the type, e.g., `WifiData`) and an `onChange` handler.
2.  **Stateless (Mostly)**: Typically delegates state management to the parent (`InputPanel`) via `useInputLogic` and the centralized registry, though some may handle purely UI-local state (like toggling password visibility or geolocation loading).
3.  **Empty and refused content**: A payload constructor returns `''` until a field it needs is filled (a digit in a phone number, a network name, any email or event field, any contact field), so an empty form shows the sample preview with exports off instead of encoding a skeleton such as `tel:` or `BEGIN:VCARD…END:VCARD` (#1272). A value the form refuses (for example a zero-width character in a WiFi password) is never written to the store; `InputPanel` reports it through `onRefusedChange` instead, and the generator then blanks the preview and turns every export off, the mockup download included, until the field is fixed (#1279).
4.  **Shared Styles**: Uses the shared form fields (`src/components/ui/FormFields.tsx`, `FormBlock`) and style constants from `src/components/ui/styles.ts` to ensure visual consistency.

### Example Structure

```tsx
import React from 'react';
import type { WifiData } from '@/packages/core/types';

interface WifiInputProps {
  data: WifiData;
  onChange: (updates: Partial<WifiData>) => void;
}

export const WifiInput: React.FC<WifiInputProps> = ({ data, onChange }) => {
  return (
    <input
      type="text"
      value={data.ssid}
      onChange={(e) => onChange({ ssid: e.target.value })}
    />
  );
};
```

## Available Components

- `TypeSelector.tsx`: The 12-tile grid of single-code QR types (including `Contact (vCard)` aligned with `GENERATOR_FOOTER_LINKS`). Each type has its own SEO route (`QR_TYPE_ROUTES` in `src/data/navigation.ts`), so the choices are ordinary links inside a labelled `nav` list, with `aria-current="page"` on the current route. There are no tab roles, no roving tabIndex and no arrow-key interception: Tab moves through the links in document order. Choosing a type is a normal navigation; the URL, metadata, selected link and input panel all come from the route. `InputPanel.tsx` renders a compact inline Bulk CSV link (`/bulk-csv-qr-code`) directly below `TypeSelector` on single-code routes so batch generation stays discoverable without adding a fourth desktop grid row. Nothing is cleared before navigation, and QR content is not carried to the next route or persisted (volatile memory guarantee). Appearance-only settings (colours, style, layout; not content or free text such as template headlines) are carried to the next generator route in memory only, via `QRProvider retainAppearance`.
- `retainedDrafts.ts`: Each type's form, kept in volatile memory only, so a later visit to that type restores it; it is never persisted. Content the person opens in the generator (a scan's Edit, or Open in generator on the scanner and checker pages) calls `acceptIncomingContent(type)` first, which drops that type's draft, so the form hydrates from the incoming content and the old draft is not written back over it (#1700). It sits apart from `useInputLogic.ts` so those pages do not load the input registry.
- `UrlInput.tsx`: For `QRType.URL`. Handles URL validation and sanitization.
- `TextInput.tsx`: For `QRType.TEXT`. Includes character counting.
- `WifiInput.tsx`: For `QRType.WIFI`. Handles SSID, password, encryption type (WPA/WPA2, WPA3 Personal SAE, WEP, WPA2-Enterprise, Open), hidden network flags, and (for WPA2-Enterprise) the EAP method (`E:`), phase 2 authentication (`PH2:`) and identity (`I:`) fields.
- `EventInput.tsx`: For `QRType.EVENT`. Builds iCalendar-compatible event payloads (with SSR-safe local IANA timezone detection, full IANA / UTC timezone selection, Floating / Local Time, all-day dates, non-zero blank end-time handling, or RFC 5545 RRULE recurrence frequency and count) and web calendar direct links (Google, Outlook, Office 365, Yahoo). Zoned times are written in UTC with `X-WR-TIMEZONE`, because a `TZID` needs a `VTIMEZONE` block. A notice under the calendar choice says a web calendar link sends the details to that provider.
- `EmailInput.tsx`: For `QRType.EMAIL`. Fields for email address (with `multiple` for comma-separated recipients), CC, BCC, subject, and body, with blur-gated recipient validation that clears immediately once fixed.
- `VCardInput.tsx`: For `QRType.VCARD`. Complex form for contact details supporting vCard 2.1, 3.0, 4.0 (RFC 6350), and MECard formats, with typed phone fields (Mobile, Work, Home, Fax), a 500-character multi-line Note field, profile photo URL support, complete address fields (street, city, state/province, postal code, and country), and social profile fields (X, LinkedIn, Instagram, Facebook, GitHub) in vCard formats only (with a MECard helper note explaining that MECard omits phone type labels).
- `PhoneInput.tsx`: For `QRType.PHONE`. Simple phone number input.
- `SmsInput.tsx`: For `QRType.SMS`. Phone number and message body.
- `PaymentInput.tsx`: For `QRType.PAYMENT`. Driven by `PAYMENT_NETWORK_CAPABILITIES` from `@/packages/qr-payload`; supports Bitcoin, Ethereum (EIP-681 without non-standard label), Solana, Litecoin, SEPA credit transfers (EPC QR with IBAN isolation, optional BIC, purpose code, and remittance reference), UPI (India), PayPal, Venmo (`pay`/`charge` transaction type), and Cash App.
- `LocationInput.tsx`: For `QRType.LOCATION`. Collects latitude and longitude with browser geolocation API support, Output Format selector (defaulting to universal HTTPS Google Maps link with an inline iOS caution when `geo:` URI is selected), optional Place Label for Maps URLs, and automatic format/label preservation when pasting Google Maps links.
- `MeetingInput.tsx`: For `QRType.MEETING`. Handles online meeting links for Zoom, Microsoft Teams, and Google Meet, with automatic parsing.
- `SocialInput.tsx`: For `QRType.SOCIAL`. Configures social media platform username and handle details for Instagram, Twitter / X, TikTok, LinkedIn, YouTube, Facebook, WhatsApp (with multi-line pre-filled message support), GitHub, Threads, Bluesky, and Telegram, with automatic platform switching when pasting a full profile URL.
- `BulkCsvInput.tsx`: For `QRType.BULK_CSV`. Lean orchestrator for client-side main-thread CSV/TXT/XLSX parsing and ZIP generation through `@/packages/bulk-csv` (no third-party libraries). The registry loads it through `LazyBulkCsvInput.tsx` so the code is fetched only on the Bulk CSV type. Delegates file upload validation and lazy `.xlsx` decoding to `src/hooks/useBulkCsvFileLoader.ts`, and batch QR generation (with on-demand dynamic `import('@/packages/qr-export')` so raster/vector encoders stay out of initial hydration) to `src/hooks/useBulkCsvExport.ts`. Supports pre- and post-upload content type selection (`contentType`: links normalised like the Link generator, plain text encoded as typed, or Contact Card synthesizing RFC 6350 vCards), content-type-specific starter CSV template downloads, comma/semicolon/tab delimiters, UTF-8 and UTF-16 files, PNG/SVG/EPS/PDF format selection, PNG width (500px, 1000px, 2000px, 3000px) following the social format, a 500-row batch limit, per-row skipping, progress tracking with Cancel, and zero network calls.
- `BulkCsvDropZone.tsx`: The Bulk CSV form's empty state: what to upload, the pre-upload Content Type selector, the file picker, and the matching starter template download button. `LazyBulkCsvInput.tsx` pre-renders it with dimension-matched skeletons too, so the page's main text paints with the HTML without layout shift.
- `BulkCsvColumnMapping.tsx`: Column mapping section for Bulk CSV Batch with shared `ColumnMappingCard` cards (auto-matched, mapped, and optional badges plus first-row sample cell previews), one-click column swapping, template download button, single-column QR Content + File Name mapping, and fifteen-field `BULK_CONTACT_FIELDS` Contact Card mapping (including Mobile, Work, Home, and Fax phones plus Note) with a collapsible `Postal Address` `AccordionItem`.
- `BulkCsvStatusAlerts.tsx`: Status alert stack for Bulk CSV Batch showing skipped rows (with `ScrollableRegion` and CSV error log export), unusual addresses, malformed CSV parse errors, row-limit truncation warnings, and large-batch (> 100 rows) processing time guidance.
- `BulkCsvProgressModal.tsx`: Progress modal displayed during Bulk CSV ZIP generation with live `aria-live="polite"` status updates, skipped-row count, determinate `Progress` bar, and Cancel support.
- `BulkCsvRowPreview.tsx`: A compact table of the first rows with the mapped content columns (single Content Column or all mapped `BULK_CONTACT_FIELDS` contact columns) and File Name Column, so the mapping can be checked before generating. Content columns are labelled in their headings, not marked by colour alone.
- `BulkCsvPreflightSummary.tsx`: The preflight report before generating: counts of valid, empty and skipped rows, and a badge per row.
- `FieldHints.tsx`: Hints under a field that never block. `LinkHints` flags lookalike, shortened or IP-address links after a pause in typing and loads the link analysis on demand (#1159); `FieldNotes` shows cautions that need no analysis, such as a dialer code in a phone number. Fields point at them with `aria-describedby` (`hintsId`).

## Frame Controls & Call-to-Action Badges

Frame shapes (`frameStyle` from `FRAME_STYLES`), call-to-action text (`frameText`), positions (`framePosition` from `FRAME_POSITIONS`), icons (`frameIcon` from `FRAME_ICONS`), typography font families (`frameFontFamily` from `FRAME_FONT_FAMILIES`), and color selections are configured via `FrameControls.tsx`, while border selectors in `BorderControls.tsx` narrow against `BORDER_STYLES`, `BORDER_TEXT_POSITIONS`, and `BORDER_LOGO_POSITIONS`. The CTA text input is validated against control and BiDi characters via `validateConfig()`, checked for WCAG AA text contrast, and preserved across brand template applications.

## Adding a New Input Type

1.  Define the data structure in `src/packages/qr-payload/lib/types.ts`, export it from `src/packages/qr-payload/index.ts`, and add the type to `QRType` in `src/packages/core/types.ts`. `QRType` and the other fixed value sets are `as const` objects with a type of the same name, not `enum`s: the build runs scripts that import `src/` on Node's own type stripping, which cannot run an `enum` ([ADR 0045](../../../docs/adr/0045-typescript-scripts-on-node-type-stripping.md)). Use `typeof QRType.URL` where a type names one member.
2.  Create the payload generator (construction, hydration, and parsing) in `src/packages/qr-payload/lib/generators/` and register it in `src/packages/qr-payload/lib/registry.ts`. Import generators from `@/packages/qr-payload`; there is no `utils` shim.
3.  Create a new component file in this directory (e.g., `NewTypeInput.tsx`).
4.  Register the component, its initial state, and helpers in `src/components/inputs/InputRegistry.ts`.
5.  Add the new type to the `TypeSelector` options and its route to `QR_TYPE_ROUTES` in `src/data/navigation.ts` (with a matching page under `src/pages/`).
6.  Add its display name to `QR_TYPE_LABELS` in `src/data/qrTypeLabels.ts`. Announcements ("WiFi input loaded"), the scan result sheet and the scan toast use these labels, never raw enum values. The map is typed `Record<QRType, string>`, so `tsc` fails until the new type has a label.

Input data never leaves the browser. None of `src/types.ts`, `src/packages/core/types.ts` and `src/packages/qr-payload/lib/types.ts` has a telemetry or reporting schema, and new input types must not add one (see [the QRCraftly Pledge](../../../docs/PLEDGE.md)).

## Gradient Color Controls

`src/packages/core/types.ts` defines `GradientType` and `ColorStop` interfaces for linear and radial gradient fill settings on QR code modules. Gradient configuration (`gradientType`, `gradientColorStops`, `gradientAngle`) operates purely client-side without storing user payloads.

## Brand Design Templates

`src/types.ts` defines `BrandTemplate` and `BrandTemplateExportPayload` interfaces for visual style templates. Templates store visual properties only (colors, pattern styles, borders, logo formatting) and never contain user QR payload input.

## QR Animation Configurations

The centralized config structure (`QRConfig` in `src/packages/core/types.ts`) has optional fields for `animationValues`, `isAnimating`, and `animationFps` to drive high-performance frame playbacks in the canvas.

## QR Scanner Integration

The "Scan QR Code" button after the inputs opens the scanner (`src/components/QRScanner.tsx`, #1101 and #1102) in a large `Modal` that fills the screen on phones:

1. **Dialog behaviour**: The dialog takes focus when it opens, traps Tab inside, closes on Escape or "Close scanner", and returns focus to the "Scan QR Code" button.
2. **Camera**: The `useQrScanner` hook (`@/packages/optical-scanner/client`) owns the camera through its Camera Session: `start()` and `stop()` open and release the stream, attach it to the hook's `videoRef` and run the Camera Scanner Engine, and `state` reports `requesting`, `streaming`, `denied` or `unavailable`. Both calls are idempotent, so StrictMode and quick remounts never leave a camera running, and the camera is released while the tab is hidden or a result shows. Outside the reticle the video is dimmed; once a code is confirmed the reticle locks onto its corners before the result opens.
3. **Images**: The Image mode is a labelled region with a "Choose image" button and, where the browser allows, "Paste image". Ctrl/Cmd+V pastes a screenshot and an image can be dropped anywhere on the scanner. Errors sit outside the button, linked with `aria-describedby`, and are announced with `role="alert"`.
4. **Result sheet**: `src/components/scanner/ScanResultSheet.tsx` shows the type (`describeScan`), a readable summary, and for a link the real host (Punycode decoded, mixed scripts flagged). Script and data addresses are blocked and offer Copy only. "Edit in generator" calls `InputPanel`'s handler, which replaces the content and offers Undo in a toast when there was content to lose.
5. **Loading**: The scanner is not part of a page's first load (#1041). `InputPanel` loads it with `React.lazy` the first time it is wanted, and starts the download when the button is hovered or focused, so the dialog opens ready. The dialog shows a placeholder while it loads.
6. **Session history**: The last five results stay in module memory for the tab. Nothing is stored.

The standalone `/qr-code-scanner` page uses the same component with the camera off until "Start camera", and opens a result in the generator through `stageGeneratorContent` (`src/context/QRContext.tsx`), an in-memory hand-off that never touches the URL or storage.

## Playable Maze Overlay Configuration

The centralized configuration in `src/packages/core/types.ts` also contains parameters for generating a solvable maze overlay directly on the QR code:

- `isMazeEnabled`: Enables/disables maze overlay rendering.
- `isMazeBridgesEnabled`: Enables scannability-audited bridge channels in maze generation.
- `mazeColor`: Sets maze path color.
- `mazePathWidth`: Controls maze path width.
- `showMazeSolution`: Toggles solved path visibility.
- `quietZoneModules`: Controls the quiet zone margin around the QR matrix in modules (2 to 10, default 4).

These parameters are controlled via `AdvancedControls.tsx`.

## Mosaic QR Configuration

`QRConfig` also carries the Mosaic QR style fields (ADR 0019): `mosaicImageUrl` (the uploaded design as a `data:` URL, or null), `mosaicMode` (`halftone` or `tiles`) and `mosaicContrast` (0..1). They are style fields, not content, and are controlled by `MosaicControls.tsx`.

## Independent Eye Frame and Ball Configuration

`QRConfig` in `src/packages/core/types.ts` includes optional `isCustomEyeColor`, `eyeFrameColor`, and `eyeBallColor` properties. Finder patterns inherit the active foreground color or full-matrix gradient by default (`ColorControls.tsx`), while enabling `isCustomEyeColor` applies distinct solid outer finder frame and inner eyeball hex colors (falling back to `eyeColor` when omitted, and preserving legacy distinct `eyeColor` templates when `isCustomEyeColor` is unset). Optional `eyeFrameShape` and `eyeBallShape` (`EyeShape`: square, rounded, circle or leaf) shape the frame and the eyeball apart from the module pattern; when omitted, the eyes follow `style` exactly as before. They are style fields, controlled by `ColorControls.tsx` and `EyeShapeControls.tsx`.

## Template Export Configuration

Template export options in `QRConfig` include `templateStyle`, optional `templateHeadline`/`templateSubtext`, color overrides (`templateBgColor`, `templateTextColor`), and `templateQrScale`. The Wi-Fi Card style (`TemplateStyle.WIFI_CARD`) is offered only for Wi-Fi codes; it reads the network name and password from the current Wi-Fi payload when it draws, and any other code type falls back to the solid frame.
