# Accessibility Statement

QRCraftly aims to conform to the Web Content Accessibility Guidelines (WCAG) 2.1 Level AA across all pages, generators, scanners, and interactive tools on [qrcraftly.com](https://qrcraftly.com).

## Core practices

- **Keyboard navigation and focus management:** All interactive controls, modals, accordions, and dialogs are reachable and operable by keyboard. Focus indicators remain visible against both light and dark surfaces, and overlays manage focus trapping and Escape dismissal.
- **Screen-reader support:** Interactive controls include accessible names, landmark regions, and persistent ARIA live regions for status updates and actionable toasts. Validation errors wait until input is complete instead of interrupting while a person is typing.
- **Themes and motion preferences:** Light and dark colour themes are supported, and animations respect the `prefers-reduced-motion` media query.

## Automated accessibility testing

Accessibility checks run in static analysis, unit tests, and end-to-end browser tests:

- **Static linting:** `eslint-plugin-jsx-a11y` (declared in `package.json`) checks JSX semantics, labels, roles, and keyboard handlers during `pnpm run lint`.
- **Unit and component tests:** `axe-core` runs in Vitest via the queued helper in `tests/utils/axe.ts` (`expect(await axe(container)).toHaveNoViolations()`), with the `label-content-name-mismatch` rule enabled.
- **End-to-end browser tests:** `@axe-core/playwright` runs in `e2e/accessibility.spec.ts` against rendered pages using the `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, and `wcag22aa` rule tags, including dynamic states such as expanded accordions and contrast warnings.

## Contrast verification

- **UI palette and tokens:** `scripts/contrast_check.js` runs as part of `pnpm run lint` and verifies WCAG 2.1 AA text contrast and SC 1.4.11 non-text contrast across light and dark mode UI elements, buttons, form controls, toggles, and focus rings.
- **Generated QR codes:** The live scannability worker audits module-to-background contrast as you edit and warns before you export a low-contrast code, with an auto-fix option to restore scannable contrast.

## Photosensitivity safeguards

The animated QR file transfer feature displays rapid frame sequences for another device's camera. To align with WCAG 2.3.1 (Three Flashes or Below Threshold):

- The file transfer sender displays a flashing-light warning before a transfer starts so users can opt out before animation begins.
- Experimental optical channel probe flicker patterns use colour pairs chosen to stay below the general flash threshold and remain off until explicitly enabled by the user. See the Photosensitivity section in [docs/OPTICAL_RESEARCH.md](docs/OPTICAL_RESEARCH.md#photosensitivity) for details.

## Reporting an accessibility barrier

If you encounter an accessibility barrier on [qrcraftly.com](https://qrcraftly.com) or in the source repository, please open an issue on [GitHub Issues](https://github.com/fderuiter/QRCraftly-web/issues). Helpful details include:

1. The page URL or route where the barrier occurred.
2. The browser, operating system, and any assistive technology (such as NVDA, VoiceOver, or TalkBack) in use.
3. Steps to reproduce the issue and the expected behaviour.

For general questions or suggestions about accessibility improvements, you can also start a thread in [GitHub Discussions](https://github.com/fderuiter/QRCraftly-web/discussions).
