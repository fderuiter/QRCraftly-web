import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { BrandTemplateGallery } from './BrandTemplateGallery';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { EyeShape } from '@/packages/core/types';
import { BRAND_TEMPLATES_STORAGE_KEY, MAX_TEMPLATE_FILE_BYTES, saveCustomTemplate } from '../../utils/brandTemplateManager';
import { STYLE_FILE_FORMAT, STYLE_FILE_VERSION } from '../../utils/styleFile';

describe('BrandTemplateGallery Component', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    mockOnChange.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders pre-built gallery presets by default', () => {
    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    expect(screen.getByText('Classic Slate')).toBeInTheDocument();
    expect(screen.getByText('Modern Teal')).toBeInTheDocument();
    expect(screen.getByText('Save as template')).toBeInTheDocument();
    expect(screen.getByText('Import JSON')).toBeInTheDocument();
  });

  it('applies a preset template when Apply button is clicked', () => {
    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    const applyButtons = screen.getAllByRole('button', { name: /apply/i });
    expect(applyButtons.length).toBeGreaterThan(0);

    fireEvent.click(applyButtons[0]);

    expect(mockOnChange).toHaveBeenCalled();
    const calls = mockOnChange.mock.calls[0][0];
    expect(calls.fgColor).toBeDefined();
    expect(calls.bgColor).toBeDefined();
    // Non-style fields must not be present
    expect(calls.value).toBeUndefined();
    expect(calls.type).toBeUndefined();
  });

  it('allows saving current visual settings as a custom brand template', async () => {
    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    // Click "Save as template"
    const saveModalButton = screen.getByRole('button', { name: 'Save as template' });
    expect(saveModalButton).toHaveAccessibleName('Save as template');
    expect(screen.getByRole('button', { name: 'Import JSON' })).toHaveAccessibleName('Import JSON');
    fireEvent.click(saveModalButton);

    // Modal opens
    const input = screen.getByLabelText(/template name/i);
    fireEvent.change(input, { target: { value: 'My Brand Dark' } });

    const submitButton = screen.getByRole('button', { name: /^save template$/i });
    fireEvent.click(submitButton);

    // Custom tab should now display the newly saved template
    await waitFor(() => {
      expect(screen.getByText('My Brand Dark')).toBeInTheDocument();
    });

    const stored = JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]');
    expect(stored.length).toBe(1);
    expect(stored[0].name).toBe('My Brand Dark');
  });

  it('switches between the ready-made and my templates tabs', () => {
    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    const myTemplatesTab = screen.getByRole('tab', { name: /my templates/i });
    fireEvent.click(myTemplatesTab);

    expect(screen.getByText(/no custom templates saved yet/i)).toBeInTheDocument();

    const presetsTab = screen.getByRole('tab', { name: /ready-made/i });
    fireEvent.click(presetsTab);

    expect(screen.getByText('Classic Slate')).toBeInTheDocument();
  });

  it('stays usable with a note when the browser blocks site storage', () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    try {
      render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expect(screen.getByText('Classic Slate')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /my templates/i }));
      expect(screen.getByText('Custom templates are unavailable.')).toBeInTheDocument();
    } finally {
      getter.mockRestore();
    }
  });

  it('imports a valid template file at the exact MAX_TEMPLATE_FILE_BYTES limit', async () => {
    let fileInput: HTMLInputElement | null = null;
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (this.type === 'file') {
        fileInput = this;
      }
    });
    const readAsTextSpy = vi.spyOn(FileReader.prototype, 'readAsText');

    try {
      render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

      fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
      expect(fileInput).not.toBeNull();

      const baseJson = JSON.stringify({
        name: 'Exact Limit Template',
        config: { fgColor: '#112233', bgColor: '#ffffff' },
      });
      const paddedJson = baseJson.padEnd(MAX_TEMPLATE_FILE_BYTES, ' ');
      const file = new File([paddedJson], 'exact-limit.qrcraftly.json', { type: 'application/json' });
      expect(file.size).toBe(MAX_TEMPLATE_FILE_BYTES);

      Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true });
      fireEvent.change(fileInput!);

      await waitFor(() => {
        expect(screen.getByText('Exact Limit Template')).toBeInTheDocument();
      });

      expect(readAsTextSpy).toHaveBeenCalledTimes(1);
      const stored = JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]');
      expect(stored).toHaveLength(1);
      expect(stored[0].name).toBe('Exact Limit Template');
    } finally {
      clickSpy.mockRestore();
      readAsTextSpy.mockRestore();
    }
  });

  it('rejects a template file larger than MAX_TEMPLATE_FILE_BYTES without reading it', () => {
    let fileInput: HTMLInputElement | null = null;
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (this.type === 'file') {
        fileInput = this;
      }
    });
    const readAsTextSpy = vi.spyOn(FileReader.prototype, 'readAsText');

    try {
      render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

      fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
      expect(fileInput).not.toBeNull();

      const oversizedContent = ' '.repeat(MAX_TEMPLATE_FILE_BYTES + 1);
      const file = new File([oversizedContent], 'oversized.qrcraftly.json', { type: 'application/json' });
      expect(file.size).toBe(MAX_TEMPLATE_FILE_BYTES + 1);

      Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true });
      fireEvent.change(fileInput!);

      expect(readAsTextSpy).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent(/too large/i);
      expect(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY)).toBeNull();
    } finally {
      clickSpy.mockRestore();
      readAsTextSpy.mockRestore();
    }
  });

  it('imports a qrcraftly-style v1 file and derives a clean name from the filename', async () => {
    let fileInput: HTMLInputElement | null = null;
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (this.type === 'file') {
        fileInput = this;
      }
    });

    try {
      render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

      fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
      expect(fileInput).not.toBeNull();

      const styleJson = JSON.stringify({
        format: STYLE_FILE_FORMAT,
        version: STYLE_FILE_VERSION,
        style: { fgColor: '#0f766e', bgColor: '#f0fdf4' },
      });
      const file = new File([styleJson], 'acme-corporate-teal.qrcraftly.json', { type: 'application/json' });

      Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true });
      fireEvent.change(fileInput!);

      await waitFor(() => {
        expect(screen.getByText('Acme Corporate Teal')).toBeInTheDocument();
      });

      const stored = JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]');
      expect(stored).toHaveLength(1);
      expect(stored[0].name).toBe('Acme Corporate Teal');
      expect(stored[0].config.fgColor).toBe('#0f766e');
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('requires confirmation before deleting a custom template and preserves it on cancel', async () => {
    saveCustomTemplate('Event Badge Dark', 'High-contrast monochrome', { ...DEFAULT_CONFIG, fgColor: '#111827' });

    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    fireEvent.click(screen.getByRole('tab', { name: /my templates/i }));
    expect(screen.getByText('Event Badge Dark')).toBeInTheDocument();

    // First click opens confirmation modal without deleting
    fireEvent.click(screen.getByRole('button', { name: 'Delete Event Badge Dark' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete brand template?' });
    expect(dialog).toHaveTextContent('Event Badge Dark');
    expect(JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]')).toHaveLength(1);

    // Cancelling closes modal and keeps the template
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete brand template?' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('Event Badge Dark')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]')).toHaveLength(1);

    // Re-open and confirm deletion
    fireEvent.click(screen.getByRole('button', { name: 'Delete Event Badge Dark' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete template' }));

    await waitFor(() => {
      expect(screen.queryByText('Event Badge Dark')).not.toBeInTheDocument();
    });
    expect(JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]')).toHaveLength(0);
  });

  it('updates a custom template in place with the active generator style', () => {
    saveCustomTemplate('Acme Corporate Teal', undefined, {
      ...DEFAULT_CONFIG,
      fgColor: '#0f766e',
      eyeFrameShape: EyeShape.LEAF,
    });

    const updatedConfig = {
      ...DEFAULT_CONFIG,
      fgColor: '#dc2626',
      bgColor: '#fef2f2',
      eyeFrameShape: undefined,
    };

    render(<BrandTemplateGallery config={updatedConfig} onChange={mockOnChange} />);
    fireEvent.click(screen.getByRole('tab', { name: /my templates/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Update Acme Corporate Teal with current style' }));

    const stored = JSON.parse(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY) || '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0].config.fgColor).toBe('#dc2626');
    expect(stored[0].config.bgColor).toBe('#fef2f2');
    expect(stored[0].config.eyeFrameShape).toBeUndefined();
    expect(screen.getByRole('status')).toHaveTextContent(/Updated "Acme Corporate Teal"/);
  });

  it('moves focus to the next card, previous card, and finally Save as template when deleting custom templates', async () => {
    saveCustomTemplate('First Template', undefined, { ...DEFAULT_CONFIG, fgColor: '#111111' });
    saveCustomTemplate('Second Template', undefined, { ...DEFAULT_CONFIG, fgColor: '#222222' });
    saveCustomTemplate('Third Template', undefined, { ...DEFAULT_CONFIG, fgColor: '#333333' });

    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    fireEvent.click(screen.getByRole('tab', { name: /my templates/i }));

    // 1. Delete the first card -> focus moves to the next surviving card ("Second Template")
    const deleteFirstBtn = screen.getByRole('button', { name: 'Delete First Template' });
    deleteFirstBtn.focus();
    fireEvent.click(deleteFirstBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Delete template' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Apply Second Template template' }));
    });
    expect(document.activeElement).not.toBe(document.body);

    // 2. Delete the last card ("Third Template") -> focus moves to the previous surviving card ("Second Template")
    const deleteThirdBtn = screen.getByRole('button', { name: 'Delete Third Template' });
    deleteThirdBtn.focus();
    fireEvent.click(deleteThirdBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Delete template' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Apply Second Template template' }));
    });
    expect(document.activeElement).not.toBe(document.body);

    // 3. Delete the sole remaining card ("Second Template") -> focus moves to "Save as template"
    const deleteSecondBtn = screen.getByRole('button', { name: 'Delete Second Template' });
    deleteSecondBtn.focus();
    fireEvent.click(deleteSecondBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Delete template' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save as template' }));
    });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('renders malformed JSON import errors in a persistent inline role="alert" with manual dismiss', async () => {
    vi.useFakeTimers();
    let fileInput: HTMLInputElement | null = null;
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (this.type === 'file') {
        fileInput = this;
      }
    });
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      if (this.onload) {
        this.onload({ target: { result: '{not valid json' } } as ProgressEvent<FileReader>);
      }
    });

    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
    const file = new File(['{not valid json'], 'broken.json', { type: 'application/json' });
    Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true });
    fireEvent.change(fileInput!);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/could not parse json file/i);

    // Remains visible past 10 seconds with no auto-dismiss
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/could not parse json file/i);

    // Explicit dismiss button removes the alert
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('cancels an active success timer when an error occurs within 2 seconds so the error stays visible', () => {
    vi.useFakeTimers();
    let fileInput: HTMLInputElement | null = null;
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (this.type === 'file') {
        fileInput = this;
      }
    });

    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    // 1. Trigger a success banner (starts 4s auto-dismiss timer)
    fireEvent.click(screen.getAllByRole('button', { name: /apply/i })[0]);
    expect(screen.getByRole('status')).toHaveTextContent(/applied the/i);

    // 2. Advance 2 seconds, then trigger an error (oversized file)
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
    const oversizedFile = new File([' '.repeat(MAX_TEMPLATE_FILE_BYTES + 1)], 'huge.json', { type: 'application/json' });
    Object.defineProperty(fileInput!, 'files', { value: [oversizedFile], configurable: true });
    fireEvent.change(fileInput!);

    expect(screen.getByRole('alert')).toHaveTextContent(/too large/i);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // 3. Advance well past the original 4s timer and past 10s -> error alert must still be visible
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/too large/i);
  });

  it('allows manually dismissing the success status banner and auto-dismisses it after 4 seconds', () => {
    vi.useFakeTimers();
    render(<BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    fireEvent.click(screen.getAllByRole('button', { name: /apply/i })[0]);
    expect(screen.getByRole('status')).toBeInTheDocument();

    // Manual dismiss
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // Trigger again and verify 4s auto-dismiss
    fireEvent.click(screen.getAllByRole('button', { name: /apply/i })[0]);
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders the Save Brand Template modal with accessible TextAreaField and passes axe checks', async () => {
    const { container } = render(
      <main>
        <BrandTemplateGallery config={DEFAULT_CONFIG} onChange={mockOnChange} />
      </main>
    );

    expect(await axe(container)).toHaveNoViolations();

    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    const descriptionField = screen.getByLabelText('Description (Optional)');
    expect(descriptionField.tagName).toBe('TEXTAREA');
    expect(descriptionField).toHaveAttribute('rows', '2');
    expect(descriptionField).toHaveAttribute('maxlength', '200');
    expect(descriptionField).toHaveAttribute('placeholder', 'e.g. Official brand colors for marketing campaigns');

    expect(await axe(document.body)).toHaveNoViolations();
  });
});
