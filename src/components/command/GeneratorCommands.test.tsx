import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { GeneratorCommands, GeneratorCommandTriggers, type GeneratorCommandPanel } from './GeneratorCommands';
import { buildCommands, type GeneratorActions } from './commands';
import { QRProvider, useQRStore } from '@/context/QRContext';
import { ToastProvider } from '@/components/ui/Toast';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { STYLE_FILE_FORMAT } from '@/utils/styleFile';

vi.mock('./commands', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./commands')>();
  return { ...actual, buildCommands: vi.fn(actual.buildCommands) };
});

function setup() {
  const actions = { download: vi.fn(), copyImage: vi.fn(), copySvg: vi.fn(), jumpToPreview: vi.fn() };
  const onDownload = vi.fn();
  let store!: ReturnType<typeof useQRStore>;
  const Grab = () => {
    store = useQRStore();
    return null;
  };
  const tree = (nextActions: GeneratorActions) => (
    <ToastProvider>
      <QRProvider>
        <Grab />
        <GeneratorCommands actions={nextActions} onDownload={onDownload} />
      </QRProvider>
    </ToastProvider>
  );
  const { rerender } = render(tree(actions));
  return { actions, onDownload, store: () => store, rerender: (nextActions: GeneratorActions) => rerender(tree(nextActions)) };
}

const styleFile = (style: Record<string, unknown>) =>
  new File([JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style })], 'brand.qrcraftly.json', { type: 'application/json' });

/** A style file whose text() the test settles by hand, so reads can finish out of order (#1705). */
const pendingStyleFile = (style: Record<string, unknown>) => {
  const text = JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style });
  let settle!: (value: string) => void;
  let fail!: (reason: unknown) => void;
  const pending = new Promise<string>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  const file = styleFile(style);
  const read = vi.fn(() => pending);
  file.text = read;
  return { file, read, settle: () => settle(text), fail: () => fail(new Error('read failed')) };
};

/** Lets pending dynamic imports and file reads settle without any timers. */
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {});
  }
};

describe('GeneratorCommands', () => {
  it('opens the command palette with Ctrl+K and runs a command', async () => {
    const { actions } = setup();
    await userEvent.keyboard('{Control>}k{/Control}');
    const combobox = await screen.findByRole('combobox', { name: 'Type a command' });
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThanOrEqual(25));
    await userEvent.type(combobox, 'download svg');
    await userEvent.keyboard('{Enter}');
    expect(actions.download).toHaveBeenCalledWith('svg');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('builds the palette commands once per opening, not on every re-render', async () => {
    vi.mocked(buildCommands).mockClear();
    const { rerender, store } = setup();
    await userEvent.keyboard('{Control>}k{/Control}');
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThanOrEqual(25));
    expect(buildCommands).toHaveBeenCalledTimes(1);

    // New props and a store change re-render the component while the palette stays open.
    rerender({ download: vi.fn(), copyImage: vi.fn(), copySvg: vi.fn(), jumpToPreview: vi.fn() });
    act(() => store().updateConfig({ fgColor: '#222222' }));
    expect(buildCommands).toHaveBeenCalledTimes(1);

    // Closing and opening the palette again builds the list once more.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.keyboard('{Control>}k{/Control}');
    await waitFor(() => expect(buildCommands).toHaveBeenCalledTimes(2));
  });

  it('ignores bare ? and shows the cheat sheet with Ctrl+/', async () => {
    setup();
    await userEvent.keyboard('?');
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();

    await userEvent.keyboard('{Control>}/{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog).toBeInTheDocument();
    const showListRow = screen.getByText('Show this list').closest('div');
    expect(showListRow).toHaveTextContent('Ctrl');
    expect(showListRow).toHaveTextContent('/');
  });

  it('undoes and redoes from the keyboard', async () => {
    const { store } = setup();
    act(() => store().updateConfig({ fgColor: '#123456' }));
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(store().getState().config.fgColor).toBe(DEFAULT_CONFIG.fgColor);
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(store().getState().config.fgColor).toBe('#123456');
  });

  it('loads a style file dropped on the page and leaves content alone', async () => {
    const { store } = setup();
    act(() => store().updateConfig({ value: 'https://keep.example' }));
    const file = styleFile({ fgColor: '#112233', value: 'https://evil.example' });
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } });
    await waitFor(() => expect(store().getState().config.fgColor).toBe('#112233'));
    expect(store().getState().config.value).toBe('https://keep.example');
    expect(await screen.findByText('Style loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(store().getState().config.fgColor).toBe(DEFAULT_CONFIG.fgColor);
  });

  it('explains a file that is not a style file', async () => {
    const { store } = setup();
    const file = new File(['{"hello":1}'], 'other.json', { type: 'application/json' });
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(await screen.findByText('That is not a QRCraftly style file.')).toBeInTheDocument();
    expect(store().getState().canUndo).toBe(false);
  });

  it('loads a style from the file input', async () => {
    const { store } = setup();
    await userEvent.upload(screen.getByLabelText('Load style file'), styleFile({ bgColor: '#fafafa' }));
    await waitFor(() => expect(store().getState().config.bgColor).toBe('#fafafa'));
  });

  it('saves a style file without content', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const create = vi.fn(() => 'blob:style');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const { store } = setup();
    act(() => store().updateConfig({ value: 'https://private.example' }));
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.type(await screen.findByRole('combobox'), 'save style');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(create).toHaveBeenCalled());
    const blob = create.mock.calls[0] as unknown as [Blob];
    expect(await blob[0].text()).not.toContain('private.example');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it('applies only the newest style file when an older read finishes last (#1705)', async () => {
    const { store } = setup();
    const older = pendingStyleFile({ fgColor: '#aa0000' });
    const newer = styleFile({ fgColor: '#00bb00' });
    const input = screen.getByLabelText('Load style file');
    fireEvent.change(input, { target: { files: [older.file] } });
    await waitFor(() => expect(older.read).toHaveBeenCalled());
    fireEvent.change(input, { target: { files: [newer] } });
    await waitFor(() => expect(store().getState().config.fgColor).toBe('#00bb00'));

    older.settle();
    await flush();

    expect(store().getState().config.fgColor).toBe('#00bb00');
    expect(screen.getAllByText('Style loaded')).toHaveLength(1);
  });

  it('shows no error toast when an older style file fails after a newer one loaded (#1705)', async () => {
    const { store } = setup();
    const older = pendingStyleFile({ fgColor: '#aa0000' });
    const newer = styleFile({ fgColor: '#00bb00' });
    const input = screen.getByLabelText('Load style file');
    fireEvent.change(input, { target: { files: [older.file] } });
    await waitFor(() => expect(older.read).toHaveBeenCalled());
    fireEvent.change(input, { target: { files: [newer] } });
    await waitFor(() => expect(store().getState().config.fgColor).toBe('#00bb00'));

    older.fail();
    await flush();

    expect(screen.queryByText(/could not be read/i)).not.toBeInTheDocument();
    expect(store().getState().config.fgColor).toBe('#00bb00');
  });

  it('opens the command palette and keyboard shortcuts dialog from the visible header triggers', async () => {
    const actions = { download: vi.fn(), copyImage: vi.fn(), copySvg: vi.fn(), jumpToPreview: vi.fn() };
    function Harness() {
      const [panel, setPanel] = useState<GeneratorCommandPanel>('closed');
      return (
        <ToastProvider>
          <QRProvider>
            <GeneratorCommandTriggers
              onOpenPalette={() => setPanel('palette')}
              onOpenShortcuts={() => setPanel('help')}
            />
            <GeneratorCommands actions={actions} onDownload={vi.fn()} panel={panel} onPanelChange={setPanel} />
          </QRProvider>
        </ToastProvider>
      );
    }

    render(<Harness />);

    const commandsButton = screen.getByRole('button', { name: 'Commands' });
    expect(commandsButton).toBeInTheDocument();
    await userEvent.click(commandsButton);
    expect(await screen.findByRole('combobox', { name: 'Type a command' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const shortcutsButton = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    await userEvent.click(shortcutsButton);
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('omits single-QR download and copy commands and shortcuts in batch mode', async () => {
    render(
      <ToastProvider>
        <QRProvider>
          <GeneratorCommands actions={{ jumpToPreview: vi.fn() }} />
        </QRProvider>
      </ToastProvider>,
    );

    await userEvent.keyboard('{Control>}k{/Control}');
    await screen.findByRole('combobox', { name: 'Type a command' });
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    expect(screen.queryByRole('option', { name: /Download PNG/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Copy image/i })).not.toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.keyboard('{Control>}/{/Control}');
    const helpDialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(helpDialog).not.toHaveTextContent(/Download in the last chosen format/i);
    expect(helpDialog).not.toHaveTextContent(/Copy the image/i);
    expect(helpDialog).toHaveTextContent(/Undo the last appearance change/i);
  });
});
