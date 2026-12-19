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

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QRProvider } from '@/context/QRContext';
import { QRErrorCorrectionLevel, QRStyle, QRType } from '@/packages/core/types';
import { clearStagedArcadeTarget, stageArcadeTarget } from '@/packages/arcade/handoff';
import { getQrCanvasRuntime, setQrCanvasRuntime } from '@/utils/qrCanvasRuntime';
import { axe } from '../../../tests/utils/axe';
import { ArcadeApp } from './ArcadeApp';
import { SimulatorMode } from './SimulatorMode';
import { blankTargetMatrix } from '@/packages/arcade';

vi.mock('vike/client/router', () => ({ navigate: vi.fn(() => Promise.resolve()) }));

const ARENA_RECT = { left: 0, top: 0, width: 600, height: 720, right: 600, bottom: 720, x: 0, y: 0, toJSON: () => ({}) };
const BOARD_RECT = { ...ARENA_RECT, width: 512, height: 512, right: 512, bottom: 512 };

function stubMatchMedia(matches: (query: string) => boolean) {
  const lists = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
  window.matchMedia = vi.fn((query: string) => {
    if (!lists.has(query)) lists.set(query, { matches: matches(query), listeners: new Set() });
    const entry = lists.get(query)!;
    return {
      get matches() {
        return entry.matches;
      },
      media: query,
      addEventListener: (_: string, cb: () => void) => entry.listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => entry.listeners.delete(cb),
    } as unknown as MediaQueryList;
  });
  return (query: string, value: boolean) => {
    const entry = lists.get(query);
    if (!entry) return;
    entry.matches = value;
    entry.listeners.forEach((cb) => cb());
  };
}

function stubDetector(values: string[][]) {
  const detect = vi.fn(async () => (values.length > 1 ? values.shift()! : values[0]).map((rawValue) => ({ rawValue })));
  (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
    detect = detect;
  };
  return detect;
}

/**
 * A lightweight 2D context: the shared jsdom canvas mock records every painted pixel, which is
 * far too slow for a 60 FPS game loop. Rendering is not asserted here, only observable state.
 */
function fastContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const target: Record<string | symbol, unknown> = {
    canvas,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
  };
  return new Proxy(target, {
    get: (obj, key) => (key in obj ? obj[key] : () => undefined),
    set: (obj, key, value) => {
      obj[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/arcade');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return fastContext(this);
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  // Default scanner: a detector that decodes nothing (tests that need a verdict override it).
  stubDetector([[]]);
  clearStagedArcadeTarget();
  stubMatchMedia(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLCanvasElement) {
    return (this.dataset.testid === 'arcade-simulator-canvas' ? BOARD_RECT : ARENA_RECT) as DOMRect;
  });
});

afterEach(() => {
  delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  vi.restoreAllMocks();
});

const payloadField = () => screen.getByLabelText('Target QR content') as HTMLInputElement;

describe('Arcade hub: modes and generator sync (#922)', () => {
  it('switches between Arcade Blaster and Damage Simulator tabs and keeps ?mode= in sync', () => {
    render(<ArcadeApp />);
    const tabs = screen.getByRole('tablist', { name: 'Arcade mode' });
    const blaster = within(tabs).getByRole('tab', { name: 'Arcade Blaster' });
    const simulator = within(tabs).getByRole('tab', { name: 'Damage Simulator' });
    expect(blaster).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('arcade-blaster-canvas')).toBeInTheDocument();

    fireEvent.click(simulator);
    expect(simulator).toHaveAttribute('aria-selected', 'true');
    expect(window.location.search).toBe('?mode=simulator');
    expect(screen.getByTestId('arcade-simulator-canvas')).toBeInTheDocument();
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', simulator.id);

    // Arrow keys move between tabs (roving tab stop).
    fireEvent.keyDown(simulator, { key: 'ArrowLeft' });
    expect(blaster).toHaveAttribute('aria-selected', 'true');
    expect(blaster).toHaveFocus();
    expect(window.location.search).toBe('?mode=blaster');
  });

  it('opens the mode named in the URL', () => {
    window.history.replaceState(null, '', '/arcade?mode=simulator');
    render(<ArcadeApp />);
    expect(screen.getByRole('tab', { name: 'Damage Simulator' })).toHaveAttribute('aria-selected', 'true');
  });

  it('inherits the active generator configuration from QRContext', () => {
    render(
      <QRProvider initialConfig={{ type: QRType.TEXT, value: 'Generator payload', errorCorrectionLevel: QRErrorCorrectionLevel.M, fgColor: '#123456' }}>
        <ArcadeApp />
      </QRProvider>
    );
    expect(payloadField().value).toBe('Generator payload');
    expect(screen.getByRole('radio', { name: /Level M/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('inherits a design staged by "Stress Test in Arcade" and resets back to it', () => {
    stageArcadeTarget({ payload: 'Staged design', ecc: 'L', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    render(<ArcadeApp />);
    expect(payloadField().value).toBe('Staged design');

    fireEvent.change(payloadField(), { target: { value: 'Experiment' } });
    fireEvent.click(screen.getByRole('radio', { name: /Level H/ }));
    expect(payloadField().value).toBe('Experiment');

    fireEvent.click(screen.getByRole('button', { name: 'Use my generator design' }));
    expect(payloadField().value).toBe('Staged design');
    expect(screen.getByRole('radio', { name: /Level L/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('Target reset to the generator QR.');
  });

  it('falls back to high-contrast defaults without a generator design', () => {
    render(<ArcadeApp />);
    expect(payloadField().value).toMatch(/^https?:\/\//);
    expect(screen.getByRole('radio', { name: /Level H/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText("No design yet? You'll get a plain black-and-white code.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Secret text' }));
    expect(payloadField().value).toBe('PROMO_CODE_BLASTED_SURVIVAL');
  });
});

describe('Matrix fallback state propagation', () => {
  it('surfaces validation error, settings callout, and HUD fallback badge for empty or unencodable input and recovers when valid', () => {
    render(<ArcadeApp />);
    expect(screen.queryByTestId('arcade-fallback-callout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('arcade-hud-fallback-badge')).not.toBeInTheDocument();

    // Set empty input
    fireEvent.change(payloadField(), { target: { value: '' } });

    expect(payloadField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Payload cannot be encoded in a QR code. Showing default target.')).toBeInTheDocument();
    expect(screen.getByTestId('arcade-fallback-callout')).toHaveTextContent('https://qrcraftly.com');
    expect(screen.getByTestId('arcade-hud-fallback-badge')).toHaveTextContent('https://qrcraftly.com');

    // Input recovery: set valid text
    fireEvent.change(payloadField(), { target: { value: 'https://example.com' } });

    expect(payloadField()).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByTestId('arcade-fallback-callout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('arcade-hud-fallback-badge')).not.toBeInTheDocument();
  });

  it('triggers fallback UI when payload exceeds QR capacity', () => {
    render(<ArcadeApp />);
    const oversizedPayload = 'X'.repeat(5000);
    fireEvent.change(payloadField(), { target: { value: oversizedPayload } });

    expect(payloadField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('arcade-fallback-callout')).toBeInTheDocument();
    expect(screen.getByTestId('arcade-hud-fallback-badge')).toBeInTheDocument();
  });
});

describe('Arcade Blaster (#923)', () => {
  const arsenal = () => screen.getByRole('radiogroup', { name: 'Blaster weapons' });

  it('selects weapons with buttons and 1, 2, 3 only while the arena canvas has focus', () => {
    render(<ArcadeApp />);
    const canvas = screen.getByTestId('arcade-blaster-canvas');
    const summary = screen.getByText('What is this?');
    const plasmaRadio = within(arsenal()).getByRole('radio', { name: '1 Plasma Blaster' });

    expect(plasmaRadio).toHaveAttribute('aria-checked', 'true');
    expect(plasmaRadio).toHaveAccessibleDescription('Fast energy bolts that chip single micro-cells.');
    fireEvent.click(within(arsenal()).getByRole('radio', { name: '3 Antimatter Rocket' }));
    expect(within(arsenal()).getByRole('radio', { name: '3 Antimatter Rocket' })).toHaveAttribute('aria-checked', 'true');

    // Keys outside canvas focus (body, input, radio button, summary disclosure) are ignored.
    fireEvent.keyDown(document.body, { key: '2' });
    fireEvent.keyDown(payloadField(), { key: '2' });
    fireEvent.keyDown(plasmaRadio, { key: '2' });
    fireEvent.keyDown(summary, { key: '2' });
    expect(within(arsenal()).getByRole('radio', { name: '3 Antimatter Rocket' })).toHaveAttribute('aria-checked', 'true');

    // Focusing the arena canvas enables 1, 2, 3 weapon switching.
    canvas.focus();
    fireEvent.keyDown(canvas, { key: '2' });
    expect(within(arsenal()).getByRole('radio', { name: '2 Thermal Laser' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('Thermal Laser equipped.');
    fireEvent.keyDown(canvas, { key: '1' });
    expect(within(arsenal()).getByRole('radio', { name: '1 Plasma Blaster' })).toHaveAttribute('aria-checked', 'true');
  });

  it('does not intercept Space on body, input, weapon radios, or the ScanHud summary disclosure', () => {
    render(<ArcadeApp />);
    const summary = screen.getByText('What is this?');
    const plasmaRadio = within(arsenal()).getByRole('radio', { name: '1 Plasma Blaster' });

    for (const target of [document.body, payloadField(), plasmaRadio, summary]) {
      const event = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(screen.getByTestId('arcade-blasted')).toHaveTextContent('0');
  });

  it('toggles rapid auto-fire', () => {
    render(<ArcadeApp />);
    const toggle = screen.getByRole('switch', { name: 'Rapid Auto-Fire (plasma)' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
  });

  it('focuses the canvas without scrolling on pointer down, chips micro-cells under the laser, and heals', async () => {
    render(<ArcadeApp />);
    const canvas = screen.getByTestId('arcade-blaster-canvas');
    expect(canvas).toHaveStyle({ touchAction: 'none' });
    const focusSpy = vi.spyOn(canvas, 'focus');
    const [intactBefore, total] = screen.getByTestId('arcade-intact').textContent!.split(' / ').map(Number);
    expect(intactBefore).toBe(total);
    expect(screen.getByTestId('arcade-blasted')).toHaveTextContent('0');

    // Clicking the arena focuses it with preventScroll: true so keyboard shortcuts work immediately.
    fireEvent.pointerDown(canvas, { clientX: 104, clientY: 64, pointerId: 1, button: 0, pointerType: 'mouse' });
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(canvas).toHaveFocus();
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    fireEvent.keyDown(canvas, { key: '2' });
    expect(within(arsenal()).getByRole('radio', { name: '2 Thermal Laser' })).toHaveAttribute('aria-checked', 'true');

    // Aim at the top-left finder (always dark) and hold the laser.
    fireEvent.pointerDown(canvas, { clientX: 104, clientY: 64, pointerId: 1, button: 0, pointerType: 'mouse' });
    await waitFor(() => expect(Number(screen.getByTestId('arcade-blasted').textContent)).toBeGreaterThan(0), { timeout: 3000 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    const blasted = Number(screen.getByTestId('arcade-blasted').textContent);
    const intactAfter = Number(screen.getByTestId('arcade-intact').textContent!.split(' / ')[0]);
    expect(intactAfter + blasted).toBe(total);
    expect(Number(screen.getByTestId('arcade-durability').textContent!.replace('%', ''))).toBe(Math.round((intactAfter / total) * 100));

    fireEvent.click(screen.getByRole('button', { name: 'Heal QR Code' }));
    expect(screen.getByTestId('arcade-blasted')).toHaveTextContent('0');
    expect(screen.getByTestId('arcade-durability')).toHaveTextContent('100%');
  });

  it('is an interactive arena with its instructions, and reports hits (#1593)', async () => {
    render(<ArcadeApp />);
    const canvas = screen.getByTestId('arcade-blaster-canvas');
    expect(canvas).toHaveAttribute('role', 'application');
    expect(canvas).toHaveAccessibleName('Arcade blaster arena');
    expect(canvas).toHaveAccessibleDescription(/When the arena has focus, aim with the arrow keys, fire with Space or Enter, and switch weapons with keys 1, 2 and 3/);

    canvas.focus();
    fireEvent.pointerMove(canvas, { clientX: 104, clientY: 64 });
    fireEvent.keyDown(canvas, { key: ' ', code: 'Space' });
    fireEvent.keyUp(canvas, { key: ' ', code: 'Space' });
    await waitFor(() => expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('Plasma Blaster hit: 1 micro-cell destroyed.'), { timeout: 4000 });
  });

  it('fires plasma bolts with Space and Enter when focused', async () => {
    render(<ArcadeApp />);
    const canvas = screen.getByTestId('arcade-blaster-canvas');
    canvas.focus();
    fireEvent.pointerMove(canvas, { clientX: 104, clientY: 64 });
    fireEvent.keyDown(canvas, { key: ' ', code: 'Space' });
    fireEvent.keyUp(canvas, { key: ' ', code: 'Space' });
    await waitFor(() => expect(Number(screen.getByTestId('arcade-blasted').textContent)).toBe(1), { timeout: 4000 });

    fireEvent.keyDown(canvas, { key: 'Enter' });
    fireEvent.keyUp(canvas, { key: 'Enter' });
    await waitFor(() => expect(Number(screen.getByTestId('arcade-blasted').textContent)).toBe(2), { timeout: 4000 });
  });

  it('holds the thermal laser on Space keydown and stops immediately on blur', async () => {
    render(<ArcadeApp />);
    const canvas = screen.getByTestId('arcade-blaster-canvas');
    canvas.focus();
    fireEvent.keyDown(canvas, { key: '2' });
    fireEvent.pointerMove(canvas, { clientX: 104, clientY: 64 });

    fireEvent.keyDown(canvas, { key: ' ', code: 'Space' });
    await waitFor(() => expect(Number(screen.getByTestId('arcade-blasted').textContent)).toBeGreaterThan(0), { timeout: 3000 });

    // Moving focus away releases the held laser without needing a keyup event.
    fireEvent.blur(canvas);
    const afterBlur = Number(screen.getByTestId('arcade-blasted').textContent);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(Number(screen.getByTestId('arcade-blasted').textContent)).toBe(afterBlur);
  });
});

describe('Damage Simulator (#924)', () => {
  const openSimulator = () => {
    window.history.replaceState(null, '', '/arcade?mode=simulator');
    stageArcadeTarget({ payload: 'ARCADE', ecc: 'H', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    render(<ArcadeApp />);
    return screen.getByTestId('arcade-simulator-canvas');
  };
  const destroyed = () => Number(screen.getByTestId('arcade-damaged-modules').textContent!.split(' / ')[0]);

  it('strikes modules with the selected weapon radius', () => {
    const canvas = openSimulator();
    const arsenal = screen.getByRole('radiogroup', { name: 'Blast weapon' });
    fireEvent.pointerDown(canvas, { clientX: 256, clientY: 256, pointerId: 1, button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    expect(destroyed()).toBe(1);

    fireEvent.click(within(arsenal).getByRole('radio', { name: /Plasma Charge/ }));
    expect(within(arsenal).getByRole('radio', { name: /Plasma Charge/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 400, pointerId: 1, button: 0, pointerType: 'mouse' });
    expect(destroyed()).toBe(10);

    // Dragging keeps striking along the path.
    fireEvent.pointerMove(canvas, { clientX: 400, clientY: 300, pointerId: 1 });
    expect(destroyed()).toBeGreaterThan(10);
    fireEvent.pointerUp(canvas, { pointerId: 1 });
  });

  it('launches an artillery barrage and resets the grid', () => {
    openSimulator();
    const reset = screen.getByRole('button', { name: 'Reset Grid' });
    expect(reset).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Artillery Barrage' }));
    expect(destroyed()).toBeGreaterThan(0);
    expect(reset).toBeEnabled();
    fireEvent.click(reset);
    expect(destroyed()).toBe(0);
  });

  it('takes the finder subsystem offline past 20% damage and offers a rebuild', async () => {
    const canvas = openSimulator();
    const board = BOARD_RECT.width;
    const size = 21;
    const cell = board / size;
    // Pinpoint strikes on 10 of the 49 top-left finder modules (20.4%).
    for (let i = 0; i < 10; i++) {
      const row = Math.floor(i / 7);
      const col = i % 7;
      fireEvent.pointerDown(canvas, { clientX: (col + 0.5) * cell, clientY: (row + 0.5) * cell, pointerId: 1, button: 0, pointerType: 'mouse' });
      fireEvent.pointerUp(canvas, { pointerId: 1 });
    }
    expect(screen.getByTestId('arcade-health-percent')).toHaveTextContent('0%');
    const dialog = await screen.findByRole('dialog', { name: 'QR code defeated: Finder Subsystem Offline' });
    expect(within(dialog).getByTestId('arcade-defeat-diagnostic')).toHaveTextContent(/finder pattern/);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rebuild / Try Again' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(destroyed()).toBe(0);
    expect(screen.getByTestId('arcade-health-percent')).toHaveTextContent('100%');
  });

  it('strikes from the keyboard', () => {
    const canvas = openSimulator();
    canvas.focus();
    fireEvent.keyDown(canvas, { key: 'ArrowRight' });
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(destroyed()).toBe(1);
  });

  it('is an interactive board with its instructions, and says what each strike hit (#1593)', () => {
    const canvas = openSimulator();
    expect(canvas).toHaveAttribute('role', 'application');
    expect(canvas).toHaveAccessibleName('Damage simulator board, 21 by 21 modules');
    expect(canvas).toHaveAccessibleDescription(/move with the arrow keys and strike with Enter or Space/);

    canvas.focus();
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('Pinpoint Laser strike at row 11, column 11: 1 module destroyed.');
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('row 11, column 11: no new modules hit.');
  });
});

describe('Plain-language arcade copy', () => {
  it('explains error correction behind a native disclosure', () => {
    render(<ArcadeApp />);
    const summary = screen.getByText('What is this?');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.closest('details')).not.toBeNull();
    expect(screen.queryByText(/Reed-Solomon/)).toBeNull();
  });

  it('shows the touch hint on coarse pointers and the keyboard hint otherwise', () => {
    stubMatchMedia((query) => query === '(pointer: coarse)');
    const { unmount } = render(<ArcadeApp />);
    expect(screen.getByText('Tap to aim and fire · tap a weapon to switch')).toBeInTheDocument();
    expect(screen.queryByText(/arrow keys aim/)).toBeNull();
    unmount();

    stubMatchMedia(() => false);
    render(<ArcadeApp />);
    expect(screen.getByText(/Move the pointer to aim/)).toBeInTheDocument();
    expect(screen.queryByText(/Tap to aim/)).toBeNull();
  });
});

describe('Dual-layer scannability HUD (#925)', () => {
  it('shows SCANNABLE with the decoded payload from the native detector', async () => {
    stubDetector([['ARCADE']]);
    stageArcadeTarget({ payload: 'ARCADE', ecc: 'H', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    render(<ArcadeApp />);
    await waitFor(() => expect(screen.getByText('Still scans')).toBeInTheDocument());
    expect(screen.getByTestId('arcade-readout')).toHaveTextContent('ARCADE');
    expect(screen.getByRole('meter', { name: 'Damage it can still survive' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText(/native BarcodeDetector/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('arcade-announcer')).toHaveTextContent('Live scanner: scannable.'));
  });

  it('shows CORRUPTED with no data once the scanner fails, in either mode', async () => {
    const scanResults = [['ARCADE']];
    stubDetector(scanResults);
    window.history.replaceState(null, '', '/arcade?mode=simulator');
    stageArcadeTarget({ payload: 'ARCADE', ecc: 'H', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    render(<ArcadeApp />);
    await waitFor(() => expect(screen.getByText('Still scans')).toBeInTheDocument());
    scanResults[0] = []; // the damaged board no longer decodes
    fireEvent.click(screen.getByRole('button', { name: 'Artillery Barrage' }));
    await waitFor(() => expect(screen.getByText('No longer scans')).toBeInTheDocument());
    expect(screen.getByTestId('arcade-readout')).toHaveTextContent('[No data decoded]');
  });
});

describe('Responsive ergonomics (#926)', () => {
  it('uses the stacked layout with a collapsible settings drawer below 1024px', () => {
    render(<ArcadeApp />);
    const layout = document.querySelector('[data-layout]')!;
    expect(layout).toHaveAttribute('data-layout', 'stacked');
    const drawerButton = screen.getByRole('button', { name: /Target and stats/ });
    const panel = screen.getByTestId('arcade-settings-panel');
    expect(drawerButton).toHaveAttribute('aria-expanded', 'false');
    expect(drawerButton).toHaveAttribute('aria-controls', panel.id);
    expect(panel.className).toMatch(/(^| )hidden( |$)/);
    fireEvent.click(drawerButton);
    expect(drawerButton).toHaveAttribute('aria-expanded', 'true');
    expect(panel.className).not.toMatch(/(^| )hidden( |$)/);
    // The quick weapon bar sits directly under the canvas, inside the arena pane.
    const arena = screen.getByRole('region', { name: 'Arena' });
    expect(within(arena).getByRole('radiogroup', { name: 'Weapon' })).toBeInTheDocument();
    expect(arena.firstElementChild?.querySelector('canvas')).not.toBeNull();
  });

  it('switches to the three-pane cockpit at 1024px and back', () => {
    const setMatch = stubMatchMedia((query) => query === '(min-width: 1024px)');
    render(<ArcadeApp />);
    const layout = document.querySelector('[data-layout]')!;
    expect(layout).toHaveAttribute('data-layout', 'cockpit');
    expect(screen.queryByRole('button', { name: /Target and stats/ })).not.toBeInTheDocument();

    const targetPane = screen.getByRole('complementary', { name: 'Target and arsenal' });
    const arenaPane = screen.getByRole('region', { name: 'Arena' });
    const verificationPane = screen.getByRole('complementary', { name: 'Live verification' });
    expect(targetPane).toBeInTheDocument();
    expect(verificationPane).toBeInTheDocument();

    // Desktop renders Target and arsenal -> Arena -> Live verification in natural left-to-right DOM order.
    expect(targetPane.compareDocumentPosition(arenaPane) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(arenaPane.compareDocumentPosition(verificationPane) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(targetPane.className).not.toContain('lg:col-start-');
    expect(arenaPane.className).not.toContain('lg:col-start-');
    expect(verificationPane.className).not.toContain('lg:col-start-');

    // Target state survives crossing the 1024px breakpoint.
    fireEvent.change(payloadField(), { target: { value: 'Kept across resize' } });

    act(() => setMatch('(min-width: 1024px)', false));
    expect(document.querySelector('[data-layout]')).toHaveAttribute('data-layout', 'stacked');
    expect(screen.getByRole('button', { name: /Target and stats/ })).toBeInTheDocument();
    expect(payloadField().value).toBe('Kept across resize');

    // Mobile keeps Arena first in DOM order ahead of Live verification and Target and arsenal.
    const mobileArena = screen.getByRole('region', { name: 'Arena' });
    const mobileVerification = screen.getByRole('complementary', { name: 'Live verification' });
    const mobileTarget = screen.getByTestId('arcade-settings-panel');
    expect(mobileArena.compareDocumentPosition(mobileVerification) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mobileVerification.compareDocumentPosition(mobileTarget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('arena canvas across the 1024px switch', () => {
    let painted: Set<HTMLCanvasElement>;

    beforeEach(() => {
      Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
      painted = new Set();
      // Every paint goes through the arena's draw helper, which sets the transform first.
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        const ctx = fastContext(this);
        ctx.setTransform = () => {
          painted.add(this);
        };
        return ctx;
      } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    });

    afterEach(() => {
      Reflect.deleteProperty(window, 'devicePixelRatio');
    });

    it.each([
      ['simulator', 'arcade-simulator-canvas', BOARD_RECT],
      ['blaster', 'arcade-blaster-canvas', ARENA_RECT],
    ] as const)('sizes, paints and keeps focus on the rebuilt %s board', (mode, testId, rect) => {
      window.history.replaceState(null, '', `/arcade?mode=${mode}`);
      const setMatch = stubMatchMedia((query) => query === '(min-width: 1024px)');
      render(<ArcadeApp />);

      const before = screen.getByTestId(testId) as HTMLCanvasElement;
      expect(before.width).toBe(rect.width * 2);
      before.focus();

      act(() => setMatch('(min-width: 1024px)', false));
      const after = screen.getByTestId(testId) as HTMLCanvasElement;
      // The two layouts are separate trees, so the arena canvas is a new element.
      expect(after).not.toBe(before);
      expect(after.width).toBe(rect.width * 2);
      expect(after.height).toBe(rect.height * 2);
      if (mode === 'simulator') expect(painted.has(after)).toBe(true);
      expect(after).toHaveFocus();

      act(() => setMatch('(min-width: 1024px)', true));
      const back = screen.getByTestId(testId) as HTMLCanvasElement;
      expect(back.width).toBe(rect.width * 2);
      if (mode === 'simulator') expect(painted.has(back)).toBe(true);
      expect(back).toHaveFocus();
    });

    it('does not take focus from another control when the layout switches', () => {
      const setMatch = stubMatchMedia((query) => query === '(min-width: 1024px)');
      render(<ArcadeApp />);
      payloadField().focus();
      act(() => setMatch('(min-width: 1024px)', false));
      expect(screen.getByTestId('arcade-blaster-canvas')).not.toHaveFocus();
    });
  });

  it('locks touch gestures on both arenas', () => {
    render(<ArcadeApp />);
    expect(screen.getByTestId('arcade-blaster-canvas').style.touchAction).toBe('none');
    fireEvent.click(screen.getByRole('tab', { name: 'Damage Simulator' }));
    expect(screen.getByTestId('arcade-simulator-canvas').style.touchAction).toBe('none');
  });
});

describe('Encoder that fails to load (#1711)', () => {
  it('shows an accessible error with Try again instead of a board that stays busy, and recovers on retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const realEncoder = getQrCanvasRuntime().loadEncoder();
    let attempts = 0;
    let fail = true;
    const restore = setQrCanvasRuntime({
      loadEncoder: () => {
        attempts += 1;
        return fail ? Promise.reject(new Error('wasm failed')) : Promise.resolve(realEncoder);
      },
    });
    try {
      const { container } = render(<ArcadeApp />);
      fireEvent.change(payloadField(), { target: { value: 'Chosen target' } });

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('The QR encoder did not load');
      const board = screen.getByTestId('arcade-loading');
      expect(board).toHaveAttribute('aria-busy', 'false');
      expect(board).toHaveAttribute('inert');
      expect(await axe(container)).toHaveNoViolations();

      // Nothing asks again on its own.
      const failedAttempts = attempts;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(attempts).toBe(failedAttempts);

      fail = false;
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByTestId('arcade-loading')).not.toBeInTheDocument());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(attempts).toBe(failedAttempts + 1);
      // The target chosen before the retry is kept.
      expect(payloadField().value).toBe('Chosen target');
    } finally {
      restore();
    }
  });

  it('marks the board busy while the encoder is still loading', () => {
    const restore = setQrCanvasRuntime({ loadEncoder: () => new Promise(() => undefined) });
    try {
      render(<ArcadeApp />);
      expect(screen.getByTestId('arcade-loading')).toHaveAttribute('aria-busy', 'true');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('triggers a fresh empirical scan when the encoder finishes loading', async () => {
    const detect = stubDetector([['ARCADE']]);
    stageArcadeTarget({ payload: 'ARCADE', ecc: 'H', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    const realEncoder = await Promise.resolve(getQrCanvasRuntime().loadEncoder());
    let resolveEncoder!: (encoder: typeof realEncoder) => void;
    const pendingEncoder = new Promise<typeof realEncoder>((resolve) => {
      resolveEncoder = resolve;
    });
    const restore = setQrCanvasRuntime({ loadEncoder: () => pendingEncoder });
    try {
      render(<ArcadeApp />);
      expect(screen.getByTestId('arcade-loading')).toHaveAttribute('aria-busy', 'true');
      const callsWhileBlank = detect.mock.calls.length;

      await act(async () => {
        resolveEncoder(realEncoder);
        await pendingEncoder;
      });

      await waitFor(() => expect(screen.queryByTestId('arcade-loading')).not.toBeInTheDocument());
      await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(callsWhileBlank));
      await waitFor(() => expect(screen.getByText('Still scans')).toBeInTheDocument());
      expect(screen.getByTestId('arcade-readout')).toHaveTextContent('ARCADE');
    } finally {
      restore();
    }
  });
});

describe('Shared matrix memoization and StatsCard', () => {
  it('encodes the target matrix once per target update across both modes', async () => {
    const realEncoder = await Promise.resolve(getQrCanvasRuntime().loadEncoder());
    const createSpy = vi.fn((...args: Parameters<typeof realEncoder.create>) => realEncoder.create(...args));
    const spiedEncoder = { ...realEncoder, create: createSpy };
    const restore = setQrCanvasRuntime({ loadEncoder: () => spiedEncoder });
    try {
      render(<ArcadeApp />);
      expect(createSpy).toHaveBeenCalledTimes(1);

      fireEvent.change(payloadField(), { target: { value: 'SINGLE_ENCODE' } });
      expect(createSpy).toHaveBeenCalledTimes(2);

      fireEvent.click(screen.getByRole('radio', { name: /Level M/ }));
      expect(createSpy).toHaveBeenCalledTimes(3);

      // Switching modes reuses the memoized matrix without re-encoding.
      fireEvent.click(screen.getByRole('tab', { name: 'Damage Simulator' }));
      expect(createSpy).toHaveBeenCalledTimes(3);

      fireEvent.change(payloadField(), { target: { value: 'SIMULATOR_UPDATE' } });
      expect(createSpy).toHaveBeenCalledTimes(4);
    } finally {
      restore();
    }
  });

  it('renders all Stats items in both BlasterMode and SimulatorMode', () => {
    stageArcadeTarget({ payload: 'ARCADE', ecc: 'H', fgColor: '#000000', bgColor: '#ffffff', eyeColor: '#000000' });
    render(<ArcadeApp />);

    const verification = screen.getByRole('complementary', { name: 'Live verification' });
    const blasterStats = within(verification).getByRole('heading', { level: 2, name: 'Stats' }).parentElement!;
    expect(within(blasterStats).getByText('QR grid')).toBeInTheDocument();
    expect(within(blasterStats).getByText('Cell grid')).toBeInTheDocument();
    expect(within(blasterStats).getByText('Damaged modules')).toBeInTheDocument();
    expect(within(blasterStats).getByText('Decoder')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Damage Simulator' }));
    const simulatorVerification = screen.getByRole('complementary', { name: 'Live verification' });
    const simulatorStats = within(simulatorVerification).getByRole('heading', { level: 2, name: 'Stats' }).parentElement!;
    expect(within(simulatorStats).getByText('QR grid')).toBeInTheDocument();
    expect(within(simulatorStats).getByText('Total modules')).toBeInTheDocument();
    expect(within(simulatorStats).getByText('Damage budget')).toBeInTheDocument();
    expect(within(simulatorStats).getByText('Destroyed')).toBeInTheDocument();
    expect(within(simulatorStats).getByText('Block damage')).toBeInTheDocument();
    expect(within(simulatorStats).getByText('Blast math')).toBeInTheDocument();
  });
});

describe('Generator style display and maze re-scan triggers', () => {
  it('displays the active generator style label and scope clarification in TargetSettings', () => {
    stageArcadeTarget({
      payload: 'STYLE_TEST',
      ecc: 'H',
      fgColor: '#111827',
      bgColor: '#ffffff',
      eyeColor: '#0f766e',
      style: QRStyle.FLUID,
    });
    render(<ArcadeApp />);

    expect(screen.getByTestId('arcade-active-style')).toHaveTextContent('Active style');
    expect(screen.getByTestId('arcade-active-style')).toHaveTextContent('Fluid Ink');
    expect(
      screen.getByText('Logos, gradients, and outer frames are excluded from arcade durability testing.')
    ).toBeInTheDocument();
  });

  it.each([
    ['Arcade Blaster', 'blaster'],
    ['Damage Simulator', 'simulator'],
  ] as const)('triggers fresh empirical scans on every maze control change in %s', async (_label, mode) => {
    const detect = stubDetector([['MAZE_SCAN']]);
    stageArcadeTarget({
      payload: 'MAZE_SCAN',
      ecc: 'H',
      fgColor: '#000000',
      bgColor: '#ffffff',
      eyeColor: '#000000',
      style: QRStyle.MODERN,
    });
    window.history.replaceState(null, '', `/arcade?mode=${mode}`);
    render(<ArcadeApp />);

    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThanOrEqual(1));
    let prevCalls = detect.mock.calls.length;

    // 1. Enable Playable Maze Overlay
    fireEvent.click(screen.getByRole('switch', { name: 'Playable Maze Overlay' }));
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(prevCalls));
    prevCalls = detect.mock.calls.length;

    // 2. Toggle Finder Pattern Bridges
    fireEvent.click(screen.getByRole('switch', { name: 'Finder Pattern Bridges' }));
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(prevCalls));
    prevCalls = detect.mock.calls.length;

    // 3. Change Maze Path Width
    fireEvent.change(screen.getByLabelText('Maze Path Width'), { target: { value: '0.40' } });
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(prevCalls));
    prevCalls = detect.mock.calls.length;

    // 4. Change Maze Path Color
    const colorInputs = screen.getAllByLabelText('Maze Path Color');
    fireEvent.change(colorInputs[0], { target: { value: '#10b981' } });
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(prevCalls));
    prevCalls = detect.mock.calls.length;

    // 5. Toggle Show Maze Solution
    fireEvent.click(screen.getByRole('switch', { name: 'Show Maze Solution' }));
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(prevCalls));
  });

  it('repaints SimulatorMode canvas when mazeRevision increments after optional engine loads', () => {
    const fillRectCalls: unknown[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const ctx = fastContext(this);
      const originalFillRect = ctx.fillRect.bind(ctx);
      return new Proxy(ctx, {
        get: (obj, key) => {
          if (key === 'fillRect') {
            return (...args: unknown[]) => {
              if (this.dataset.testid === 'arcade-simulator-canvas') {
                fillRectCalls.push(args);
              }
              return originalFillRect(...(args as [number, number, number, number]));
            };
          }
          return Reflect.get(obj, key);
        },
      });
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const target = {
      payload: 'FLUID_SIM_TEST',
      ecc: 'M' as const,
      fgColor: '#000000',
      bgColor: '#ffffff',
      eyeColor: '#000000',
      style: QRStyle.FLUID,
      isMazeEnabled: false,
    };
    const matrix = blankTargetMatrix(target.payload, target.ecc);

    const { rerender } = render(
      <SimulatorMode
        target={target}
        matrix={matrix}
        isEncoderReady={true}
        mazeData={null}
        mazeRevision={0}
        settings={null}
        announce={vi.fn()}
      />
    );

    const drawsBefore = fillRectCalls.length;
    expect(drawsBefore).toBeGreaterThan(0);

    rerender(
      <SimulatorMode
        target={target}
        matrix={matrix}
        isEncoderReady={true}
        mazeData={null}
        mazeRevision={1}
        settings={null}
        announce={vi.fn()}
      />
    );

    expect(fillRectCalls.length).toBeGreaterThan(drawsBefore);
  });
});
