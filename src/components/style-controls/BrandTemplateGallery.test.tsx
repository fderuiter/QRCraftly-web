import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BrandTemplateGallery } from './BrandTemplateGallery';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { BRAND_TEMPLATES_STORAGE_KEY, MAX_TEMPLATE_FILE_BYTES } from '../../utils/brandTemplateManager';

describe('BrandTemplateGallery Component', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    mockOnChange.mockReset();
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
      expect(screen.getByRole('status')).toHaveTextContent(/too large/i);
      expect(localStorage.getItem(BRAND_TEMPLATES_STORAGE_KEY)).toBeNull();
    } finally {
      clickSpy.mockRestore();
      readAsTextSpy.mockRestore();
    }
  });
});
