import { renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGeneratorShortcuts, type ShortcutHandlers } from './useGeneratorShortcuts';

function setup(overrides: Partial<ShortcutHandlers> = {}) {
  const handlers: ShortcutHandlers = {
    undo: vi.fn(),
    redo: vi.fn(),
    download: vi.fn(),
    copyImage: vi.fn(),
    togglePalette: vi.fn(),
    showHelp: vi.fn(),
    paletteOpen: false,
    ...overrides,
  };
  renderHook(() => useGeneratorShortcuts(handlers));
  return handlers;
}

describe('useGeneratorShortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('maps the Ctrl shortcuts', async () => {
    const h = setup();
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.keyboard('{Control>}z{/Control}');
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await userEvent.keyboard('{Control>}y{/Control}');
    await userEvent.keyboard('{Control>}s{/Control}');
    await userEvent.keyboard('{Control>}/{/Control}');
    expect(h.togglePalette).toHaveBeenCalledTimes(1);
    expect(h.undo).toHaveBeenCalledTimes(1);
    expect(h.redo).toHaveBeenCalledTimes(2);
    expect(h.download).toHaveBeenCalledTimes(1);
    expect(h.showHelp).toHaveBeenCalledTimes(1);
  });

  it('ignores bare ? and / everywhere, accepts Ctrl+Shift+/ (Ctrl+?), and respects Alt', async () => {
    const h = setup();
    await userEvent.keyboard('?/');
    expect(h.showHelp).not.toHaveBeenCalled();

    await userEvent.keyboard('{Control>}{Alt>}/{/Alt}{/Control}');
    expect(h.showHelp).not.toHaveBeenCalled();

    // Non-US layouts may require Shift to type '/', producing '?' with the modifier held.
    await userEvent.keyboard('{Control>}?{/Control}');
    expect(h.showHelp).toHaveBeenCalledTimes(1);
  });

  it('uses Meta+/ on Apple platforms and ignores Ctrl+/', async () => {
    const uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    try {
      const h = setup();
      await userEvent.keyboard('{Control>}/{/Control}');
      expect(h.showHelp).not.toHaveBeenCalled();
      await userEvent.keyboard('{Meta>}/{/Meta}');
      expect(h.showHelp).toHaveBeenCalledTimes(1);
    } finally {
      uaSpy.mockRestore();
    }
  });

  it('leaves undo and redo to text fields while bare ? stays inert', async () => {
    const h = setup();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    await userEvent.keyboard('{Control>}z{/Control}?');
    expect(h.undo).not.toHaveBeenCalled();
    expect(h.showHelp).not.toHaveBeenCalled();
    // The palette, download, and help keys still work with their modifier while typing.
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.keyboard('{Control>}/{/Control}');
    expect(h.togglePalette).toHaveBeenCalledTimes(1);
    expect(h.showHelp).toHaveBeenCalledTimes(1);
  });

  it('copies the image only from inside the preview', async () => {
    const h = setup();
    const outside = document.createElement('button');
    const stage = document.createElement('div');
    stage.setAttribute('data-testid', 'qr-stage');
    const inside = document.createElement('button');
    stage.appendChild(inside);
    document.body.append(outside, stage);
    outside.focus();
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(h.copyImage).not.toHaveBeenCalled();
    inside.focus();
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(h.copyImage).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while another dialog is open, except to close the palette', async () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    const closed = setup();
    await userEvent.keyboard('{Control>}s{/Control}{Control>}k{/Control}{Control>}/{/Control}');
    expect(closed.download).not.toHaveBeenCalled();
    expect(closed.togglePalette).not.toHaveBeenCalled();
    expect(closed.showHelp).not.toHaveBeenCalled();
    const open = setup({ paletteOpen: true });
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(open.togglePalette).toHaveBeenCalledTimes(1);
  });

  it('leaves Ctrl+S and Ctrl+C unintercepted when download and copyImage are omitted', () => {
    setup({ download: undefined, copyImage: undefined });
    const stage = document.createElement('div');
    stage.setAttribute('data-testid', 'qr-stage');
    document.body.appendChild(stage);

    const saveEvent = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true, bubbles: true });
    document.dispatchEvent(saveEvent);
    expect(saveEvent.defaultPrevented).toBe(false);

    const copyEvent = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    stage.dispatchEvent(copyEvent);
    expect(copyEvent.defaultPrevented).toBe(false);
  });
});
