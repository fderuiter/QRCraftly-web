/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import StyleControls from './StyleControls';
import { PRESET_LOGOS } from '../constants/presetLogos';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRStyle, QRType, type LogoPaddingStyle, QRErrorCorrectionLevel, type QRConfig, SocialFormat, TemplateStyle } from '@/packages/core/types';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { expandAppearanceSections } from '../../tests/utils/expandAppearanceSections';
import { axe } from '../../tests/utils/axe';
import { QRProvider, useQRStore, useQRStoreSelector } from '../context/QRContext';
import { ToastProvider } from './ui/Toast';
import { isStyleAtBaseline } from '../utils/styleFields';
import * as imageResizeHelper from '../utils/imageResizeHelper';
import userEvent from '@testing-library/user-event';

describe('StyleControls Component', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    mockOnChange.mockClear();
  });

  it('renders pattern options', () => {
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByText(/Standard Industrial/)).toBeInTheDocument();
    expect(screen.getByText(/Modern Soft/)).toBeInTheDocument();
    expect(screen.getByText(/Swiss Dot/)).toBeInTheDocument();
  });

  it('changes pattern style', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    // Clicking the "Swiss Dot" pattern button
    const dotsButton = screen.getByText(/Swiss Dot/);
    await user.click(dotsButton);

    expect(mockOnChange).toHaveBeenCalledWith({ style: QRStyle.SWISS });
  });

  it('renders pattern preview icons for all styles', () => {
     const { container } = render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
     expandAppearanceSections();

     // Starburst should have an SVG
     const starPath = container.querySelector('path[d^="M12 2l3.09 6.26"]');
     expect(starPath).toBeInTheDocument();

     // Hive uses SVG polygon
     const hiveElements = container.querySelectorAll('polygon[points="50,0 100,25 100,75 50,100 0,75 0,25"]');
     expect(hiveElements.length).toBeGreaterThan(0);
  });

  it('updates colors via inputs', () => {
    const { rerender } = render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    const fgInput = screen.getByLabelText('Foreground');
    fireEvent.change(fgInput, { target: { value: '#ff0000' } });
    expect(mockOnChange).toHaveBeenCalledWith({ fgColor: '#ff0000', eyeColor: '#ff0000' });

    const bgInput = screen.getByLabelText('Background');
    fireEvent.change(bgInput, { target: { value: '#00ff00' } });
    expect(mockOnChange).toHaveBeenCalledWith({ bgColor: '#00ff00' });

    fireEvent.click(screen.getByRole('switch', { name: /custom eye colors/i }));
    expect(mockOnChange).toHaveBeenCalledWith({ isCustomEyeColor: true, eyeColor: '#000000' });

    rerender(<StyleControls config={{ ...DEFAULT_CONFIG, isCustomEyeColor: true }} onChange={mockOnChange} />);

    const eyeFrameInput = screen.getByLabelText('Eye Frame');
    fireEvent.change(eyeFrameInput, { target: { value: '#0000ff' } });
    expect(mockOnChange).toHaveBeenCalledWith({ eyeFrameColor: '#0000ff' });

    const eyeBallInput = screen.getByLabelText('Eye Ball');
    fireEvent.change(eyeBallInput, { target: { value: '#00ff00' } });
    expect(mockOnChange).toHaveBeenCalledWith({ eyeBallColor: '#00ff00' });
  });

  it('updates colors via hex text inputs', () => {
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    const fgHexInput = screen.getByLabelText('Foreground Hex Code');
    fireEvent.change(fgHexInput, { target: { value: '#123456' } });
    expect(mockOnChange).toHaveBeenCalledWith({ fgColor: '#123456', eyeColor: '#123456' });

    // Test 3-digit hex expansion (shorthand is taken when the field is left)
    fireEvent.change(fgHexInput, { target: { value: '#abc' } });
    fireEvent.blur(fgHexInput);
    expect(mockOnChange).toHaveBeenCalledWith({ fgColor: '#aabbcc', eyeColor: '#aabbcc' });

    // Test invalid hex (should not trigger onChange)
    mockOnChange.mockClear();
    fireEvent.change(fgHexInput, { target: { value: 'invalid' } });
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  it('updates colors via preset buttons', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    const presetButtons = screen.getAllByRole('radio', { name: /Classic|Slate|Teal Brand|Royal Blue|Midnight|Forest|Rose|Purple|Cyber/i });
    if (presetButtons.length > 0) {
        await user.click(presetButtons[1]);
        expect(mockOnChange).toHaveBeenCalledWith(expect.objectContaining({
            fgColor: expect.any(String),
            bgColor: expect.any(String),
            eyeColor: expect.any(String),
        }));
    }
  });

  it('shows low contrast warning', () => {
    // Low contrast config: white text on white background
    const lowContrastConfig = { ...DEFAULT_CONFIG, fgColor: '#ffffff', bgColor: '#ffffff' };
    render(<StyleControls config={lowContrastConfig} onChange={mockOnChange} />);
    expandAppearanceSections();

    expect(screen.getByText(/Low Contrast/)).toBeInTheDocument();
    
    // Check that an alert exists and contains the warning text
    const alertEl = screen.getByRole('status');
    expect(alertEl).toBeInTheDocument();
    expect(alertEl).toHaveTextContent(/Warning: The contrast ratio is low/);
  });

  it('hides low contrast warning when contrast is good', () => {
    const highContrastConfig = { ...DEFAULT_CONFIG, fgColor: '#000000', bgColor: '#ffffff' };
    render(<StyleControls config={highContrastConfig} onChange={mockOnChange} />);
    expandAppearanceSections();

    expect(screen.queryByText(/Low Contrast/)).not.toBeInTheDocument();
  });

  it('renders logo upload section', async () => {
      render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expandAppearanceSections();
      expect(await screen.findByText('Upload logo')).toBeInTheDocument();
  });

  it('gives the logo and Mosaic QR file inputs distinct accessible names', async () => {
      render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expandAppearanceSections();
      expect(await screen.findByLabelText('Upload logo image')).toHaveAttribute('type', 'file');
      expect(await screen.findByLabelText('Upload mosaic design')).toHaveAttribute('type', 'file');
  });

  it('handles logo upload', async () => {
      const user = userEvent.setup();
      const { container } = render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expandAppearanceSections();

      const file = new File(['(⌐□_□)'], 'chucknorris.png', { type: 'image/png' });
      const fileInput = container.querySelector('input[type="file"]');

      const offThreadSpy = vi.spyOn(imageResizeHelper, 'isOffThreadSupported').mockReturnValue(false);
      const mainThreadSpy = vi.spyOn(imageResizeHelper, 'processImageOnMainThread').mockResolvedValue('data:image/png;base64,mocklogo');

      try {
        if (fileInput) {
            await user.upload(fileInput as HTMLElement, file);
            await waitFor(() => {
                expect(mockOnChange).toHaveBeenCalledWith({ logoUrl: 'data:image/png;base64,mocklogo', errorCorrectionLevel: 'H' });
            });
        } else {
          throw new Error('File input not found');
        }
      } finally {
        offThreadSpy.mockRestore();
        mainThreadSpy.mockRestore();
      }
  });

  it('renders logo settings when logo is present', async () => {
    const user = userEvent.setup();
    const logoConfig = { ...DEFAULT_CONFIG, logoUrl: 'data:image/png;base64,fake' };
    render(<StyleControls config={logoConfig} onChange={mockOnChange} />);
    expandAppearanceSections();

    expect(screen.getByText('Custom Logo')).toBeInTheDocument();

    const removeButton = screen.getByText('Remove');
    await user.click(removeButton);
    expect(mockOnChange).toHaveBeenCalledWith({ logoUrl: null });
  });

  it('changes logo padding style', async () => {
      const user = userEvent.setup();
      const logoConfig = { ...DEFAULT_CONFIG, logoUrl: 'data:image/png;base64,fake', logoPaddingStyle: 'square' as LogoPaddingStyle };
      render(<StyleControls config={logoConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      const circleBtn = screen.getByRole('radio', { name: 'Set logo border style to Circle' });
      await user.click(circleBtn);
      expect(mockOnChange).toHaveBeenCalledWith({ logoPaddingStyle: 'circle' });

      const noneBtn = screen.getByRole('radio', { name: 'Set logo border style to None' });
      await user.click(noneBtn);
      expect(mockOnChange).toHaveBeenCalledWith({ logoPaddingStyle: 'none' });
  });

  it('explains each logo backing and starts the padding at the smallest visible gap (#1355)', () => {
      const logoConfig = { ...DEFAULT_CONFIG, logoUrl: 'data:image/png;base64,fake', logoPaddingStyle: 'square' as LogoPaddingStyle, logoPadding: 0 };
      const { rerender } = render(<StyleControls config={logoConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      expect(screen.getByText(/A square of the backing color sits behind the logo/)).toBeInTheDocument();
      const padding = screen.getByLabelText('Padding');
      expect(padding).toHaveAttribute('min', '0.5');
      expect(padding).toHaveValue('0.5');
      expect(screen.getByRole('radio', { name: 'Set logo border style to None' })).toHaveAttribute('aria-describedby', 'logo-border-style-hint');

      rerender(<StyleControls config={{ ...logoConfig, logoPaddingStyle: 'none' }} onChange={mockOnChange} />);
      expect(screen.getByText('The logo sits straight on the code, with no backing or gap.')).toBeInTheDocument();
      expect(screen.queryByLabelText('Padding')).not.toBeInTheDocument();
  });

  it('updates logo sliders and colors', () => {
      const logoConfig = { ...DEFAULT_CONFIG, logoUrl: 'data:image/png;base64,fake', logoPaddingStyle: 'square' as LogoPaddingStyle };
      render(<StyleControls config={logoConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      const paddingInput = screen.getByLabelText('Padding');
      fireEvent.change(paddingInput, { target: { value: '2' } });
      expect(mockOnChange).toHaveBeenCalledWith({ logoPadding: 2 });

      const sizeInput = screen.getByLabelText('Logo Size');
      fireEvent.change(sizeInput, { target: { value: '0.25' } });
      expect(mockOnChange).toHaveBeenCalledWith({ logoSize: 0.25 });

      const bgInput = screen.getByLabelText('Background Color');
      fireEvent.change(bgInput, { target: { value: '#123456' } });
      expect(mockOnChange).toHaveBeenCalledWith({ logoBackgroundColor: '#123456' });
  });

  it('hides padding and background color controls when logo padding style is none', () => {
      const logoConfig = { ...DEFAULT_CONFIG, logoUrl: 'data:image/png;base64,fake', logoPaddingStyle: 'none' as LogoPaddingStyle };
      render(<StyleControls config={logoConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      expect(screen.queryByLabelText('Padding')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Background Color')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Logo Size')).toBeInTheDocument();
  });

  // --- NEW TESTS FOR IMPROVED COVERAGE ---

  it('toggles advanced mode and changes error correction level', async () => {
      const user = userEvent.setup();
      render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expandAppearanceSections();

      const advancedBtn = screen.getByText('Advanced Mode');
      await user.click(advancedBtn);

      expect(await screen.findByText('Error Correction Level')).toBeInTheDocument();

      const lowLevelBtn = screen.getByText('Low (~7%)');
      await user.click(lowLevelBtn);

      expect(mockOnChange).toHaveBeenCalledWith({ errorCorrectionLevel: QRErrorCorrectionLevel.L });
  });

  it('toggles border visibility', async () => {
      const user = userEvent.setup();
      render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
      expandAppearanceSections();

      const borderCheckbox = screen.getByRole('switch', { name: 'Enable Border' });
      await user.click(borderCheckbox);

      expect(mockOnChange).toHaveBeenCalledWith({ isBorderEnabled: !DEFAULT_CONFIG.isBorderEnabled });
  });

  it('updates border style, width, and color', async () => {
     const borderConfig = { ...DEFAULT_CONFIG, isBorderEnabled: true };
     render(<StyleControls config={borderConfig} onChange={mockOnChange} />);
     expandAppearanceSections();

     const styleSelect = screen.getByLabelText('Style');
     fireEvent.change(styleSelect, { target: { value: 'dashed' } });
     expect(mockOnChange).toHaveBeenCalledWith({ borderStyle: 'dashed' });

     const widthInput = screen.getByLabelText(/Width/);
     fireEvent.change(widthInput, { target: { value: '0.1' } });
     expect(mockOnChange).toHaveBeenCalledWith({ borderSize: 0.1 });

     const colorInput = screen.getByLabelText('Border Color');
     fireEvent.change(colorInput, { target: { value: '#ff00ff' } });
     expect(mockOnChange).toHaveBeenCalledWith({ borderColor: '#ff00ff' });
  });

  it('updates border text configuration', async () => {
      const borderConfig = { ...DEFAULT_CONFIG, isBorderEnabled: true };
      render(<StyleControls config={borderConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      const textInput = screen.getByPlaceholderText('Text on border…');
      fireEvent.change(textInput, { target: { value: 'Scan Me' } });
      expect(mockOnChange).toHaveBeenCalledWith({ borderText: 'Scan Me' });

      // Select for text position (combobox)
      const positionSelect = screen.getAllByRole('combobox').find(e => (e as HTMLSelectElement).value === 'bottom-center' || (e as HTMLSelectElement).value === 'top-center');
      if (positionSelect) {
         fireEvent.change(positionSelect, { target: { value: 'top-center' } });
         expect(mockOnChange).toHaveBeenCalledWith({ borderTextPosition: 'top-center' });
      }

      const textColorInput = screen.getByLabelText('Border Text Color');
      fireEvent.change(textColorInput, { target: { value: '#112233' } });
      expect(mockOnChange).toHaveBeenCalledWith({ borderTextColor: '#112233' });
  });

  it('handles border logo upload and removal', async () => {
      const user = userEvent.setup();
      const borderConfig = { ...DEFAULT_CONFIG, isBorderEnabled: true };
      render(<StyleControls config={borderConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      const offThreadSpy = vi.spyOn(imageResizeHelper, 'isOffThreadSupported').mockReturnValue(false);
      const mainThreadSpy = vi.spyOn(imageResizeHelper, 'processImageOnMainThread').mockResolvedValue('data:image/png;base64,borderlogo');

      try {
        // Click "Add Logo" or "Change" - trigger file input interaction
        // The button clicks the hidden input ref. We can just interact with the input directly for testing.
        const layoutRegion = screen.getByRole('region', { name: 'Layout, Border & Frame' });
        const borderLogoInput = layoutRegion.querySelector('input[type="file"]');
        expect(borderLogoInput).not.toBeNull();

        const file = new File(['foo'], 'border.png', { type: 'image/png' });
        await user.upload(borderLogoInput as HTMLElement, file);

        await waitFor(() => {
            expect(mockOnChange).toHaveBeenCalledWith({ borderLogoUrl: 'data:image/png;base64,borderlogo' });
        });
      } finally {
        offThreadSpy.mockRestore();
        mainThreadSpy.mockRestore();
      }
  });

  it('updates border logo position and removes it', async () => {
      const user = userEvent.setup();
      const borderConfig = { ...DEFAULT_CONFIG, isBorderEnabled: true, borderLogoUrl: 'data:fake' };
      render(<StyleControls config={borderConfig} onChange={mockOnChange} />);
      expandAppearanceSections();

      // Should show 'No secondary logo' text if null, but here it is present
      // Find position select.
      // It appears when logo is present.
      const positionSelects = screen.getAllByRole('combobox');
      // The last one likely, or find by value options
      // option value="bottom-right"
      const borderLogoPosSelect = positionSelects.find(s => s.innerHTML.includes('Bottom Right'));

      if (borderLogoPosSelect) {
         fireEvent.change(borderLogoPosSelect, { target: { value: 'bottom-right' } });
         expect(mockOnChange).toHaveBeenCalledWith({ borderLogoPosition: 'bottom-right' });
      }

      // Remove button (X icon)
      // It's a button with an X icon next to the logo preview
      screen.getAllByRole('button');
      // Find the one that calls onChange({ borderLogoUrl: null })
      // It has className text-rose-700
      // We can just click the one inside the border section
      // The text is visually hidden maybe? No, it has an X icon.
      // Let's rely on class or structure if text is not available.
      // Actually, looking at code: <button ...><X .../></button> inside the border section.
      // There is no text.
      // But there is another remove button for main logo which has "Remove" text.
      // The border one doesn't have text.

      // We can find it by looking for the image alt "Secondary Brand Graphic" and finding the button sibling?
      const borderLogoImg = screen.getByAltText('Secondary Brand Graphic');
      const removeBtn = borderLogoImg.nextElementSibling as HTMLElement;
      if (removeBtn) {
          await user.click(removeBtn);
          expect(mockOnChange).toHaveBeenCalledWith({ borderLogoUrl: null });
      }
  });
});

describe('StyleControls Contrast Check', () => {
  const mockOnChange = vi.fn();

  it('shows contrast warning for border text', async () => {
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      isBorderEnabled: true,
      borderText: 'Low Contrast',
      borderTextColor: '#333333', // Dark Grey
      borderColor: '#303030', // Dark Grey (Low contrast)
    };

    render(<StyleControls config={config} onChange={mockOnChange} />);

    expect(screen.getByText(/Low Contrast \(/)).toBeInTheDocument();
  });

  it('does not show warning for good contrast', async () => {
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      isBorderEnabled: true,
      borderText: 'High Contrast',
      borderTextColor: '#ffffff', // White
      borderColor: '#000000', // Black
    };

    render(<StyleControls config={config} onChange={mockOnChange} />);

    expect(screen.queryByText(/Low Contrast \(/)).not.toBeInTheDocument();
  });

  it('does not show warning if no text', async () => {
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      isBorderEnabled: true,
      borderText: '', // No text
      borderTextColor: '#333333',
      borderColor: '#303030',
    };

    render(<StyleControls config={config} onChange={mockOnChange} />);

    // Might match the other warning (main QR contrast), so we need to be specific or assume standard config has good contrast
    // DEFAULT_CONFIG has good contrast for main QR.
    expect(screen.queryByText(/Low Contrast \(/)).not.toBeInTheDocument();
  });
});

describe('StyleControls Accessibility', () => {
  const mockOnChange = vi.fn();

  it('Advanced Mode toggle should have correct aria attributes', async () => {
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);

    // Find the Advanced Mode toggle button
    const advancedToggle = screen.getByRole('button', { name: /Advanced Mode/i });

    // Initial state: not expanded
    expect(advancedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(advancedToggle).toHaveAttribute('aria-controls', 'advanced-settings-panel');

    // Click to expand
    fireEvent.click(advancedToggle);

    // Expect aria-expanded to be true
    expect(advancedToggle).toHaveAttribute('aria-expanded', 'true');

    // Verify the panel exists and has the correct ID
    const panel = document.getElementById('advanced-settings-panel');
    expect(panel).toBeInTheDocument();

    // Verify content is inside the panel (e.g. Error Correction Level)
    const eccLabel = await screen.findByText('Error Correction Level');
    expect(eccLabel).toBeInTheDocument();
    expect(panel).toContainElement(eccLabel.closest('div')?.parentElement || null);
  });

  it('logo upload trigger is a drop zone with aria-describedby, and handles accessibility correctly', async () => {
    const { container } = render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    // Check if the upload logo button exists and has the correct classes and attributes
    const uploadButton = screen.getByRole('button', { name: /Upload Logo/i });
    expect(uploadButton).toBeInTheDocument();

    // A catalog drop zone (the keyboard focus ring comes from the global :focus-visible style)
    expect(uploadButton).toHaveClass('border-dashed');

    // Initially aria-describedby points to the helper text ID
    expect(uploadButton).toHaveAttribute('aria-describedby', 'logo-upload-help');

    // Try to upload an invalid file type (e.g. .txt)
    const file = new File(['hello world'], 'hello.txt', { type: 'text/plain' });
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).toBeInTheDocument();

    fireEvent.change(fileInput as HTMLElement, { target: { files: [file] } });

    // Verify error is shown with correct ID and aria role="alert"
    const errorMsg = await screen.findByText(/Only JPEG, PNG, WebP, and SVG are allowed/i);
    expect(errorMsg).toBeInTheDocument();
    expect(errorMsg).toHaveAttribute('id', 'logo-upload-error');
    expect(errorMsg).toHaveAttribute('role', 'alert');

    // aria-describedby should now link both help and error IDs
    expect(uploadButton).toHaveAttribute('aria-describedby', 'logo-upload-help logo-upload-error');

    // Verify drag-and-drop marks dragover/drop events as handled so GeneratorCommands
    // does not show the style-file toast when a logo image is dropped on the dropzone.
    const dropFile = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'],
      'drop.svg',
      { type: 'image/svg+xml' }
    );
    const windowDropSpy = vi.fn();
    window.addEventListener('drop', windowDropSpy);
    try {
      const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(dragOverEvent, 'dataTransfer', { value: { dropEffect: '', types: ['Files'], files: [dropFile] } });
      fireEvent(uploadButton, dragOverEvent);
      expect(dragOverEvent.defaultPrevented).toBe(true);
      expect(uploadButton).toHaveAttribute('data-dragover', 'true');

      const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [dropFile] } });
      fireEvent(uploadButton, dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', windowDropSpy);
    }
  });
});

describe('LayoutControls (via StyleControls)', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    mockOnChange.mockClear();
  });

  it('renders the Export Layout section heading', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByText('Export Layout')).toBeInTheDocument();
  });

  it('renders aspect-ratio format buttons', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByRole('radio', { name: 'Square 1:1' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Portrait 4:5' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Story 9:16' })).toBeInTheDocument();
  });

  it('renders card style buttons', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByRole('radio', { name: /None card style/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Minimalist card style/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Gradient card style/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Solid Card card style/i })).toBeInTheDocument();
  });

  it('calls onChange with STORY_9_16 when Story button is clicked', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    await user.click(screen.getByRole('radio', { name: 'Story 9:16' }));
    expect(mockOnChange).toHaveBeenCalledWith({ socialFormat: SocialFormat.STORY_9_16 });
  });

  it('calls onChange with PORTRAIT_4_5 when Portrait button is clicked', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    await user.click(screen.getByRole('radio', { name: 'Portrait 4:5' }));
    expect(mockOnChange).toHaveBeenCalledWith({ socialFormat: SocialFormat.PORTRAIT_4_5 });
  });

  it('calls onChange with MINIMALIST when Minimalist button is clicked', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    await user.click(screen.getByRole('radio', { name: /Minimalist card style/i }));
    expect(mockOnChange).toHaveBeenCalledWith({ templateStyle: TemplateStyle.MINIMALIST });
  });

  it('does NOT show text inputs when templateStyle is NONE', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.queryByRole('textbox', { name: /headline/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /subtext/i })).not.toBeInTheDocument();
  });

  it('shows headline and subtext inputs when a template is active', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByRole('textbox', { name: /headline/i })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /subtext/i })).toBeInTheDocument();
  });

  it('calls onChange with templateHeadline when headline input changes', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateHeadline: '',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const input = screen.getByRole('textbox', { name: /headline/i });
    fireEvent.change(input, { target: { value: 'Hello' } });
    expect(mockOnChange).toHaveBeenCalledWith({ templateHeadline: 'Hello' });
  });

  it('calls onChange with templateSubtext when subtext input changes', async () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.SOLID_FRAME,
      templateSubtext: '',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const input = screen.getByRole('textbox', { name: /subtext/i });
    fireEvent.change(input, { target: { value: '@handle' } });
    expect(mockOnChange).toHaveBeenCalledWith({ templateSubtext: '@handle' });
  });

  it('marks the currently active format as checked', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      socialFormat: SocialFormat.STORY_9_16,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const storyBtn = screen.getByRole('radio', { name: 'Story 9:16' });
    expect(storyBtn).toHaveAttribute('aria-checked', 'true');
  });
});

// ---------------------------------------------------------------------------
// Advanced Template Settings: RangeInput + ColorInput
// ---------------------------------------------------------------------------

describe('Advanced Template Settings (via StyleControls)', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    mockOnChange.mockClear();
  });

  it('does NOT show Advanced Settings section when templateStyle is NONE', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.queryByText('Advanced Settings')).not.toBeInTheDocument();
  });

  it('shows Advanced Settings section when a template is selected', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByText('Advanced Settings')).toBeInTheDocument();
  });

  it('shows the QR Scale range slider when a template is active', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.GRADIENT_BLUR,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(screen.getByLabelText('QR Scale')).toBeInTheDocument();
    expect(screen.getByLabelText('QR Scale')).toHaveAttribute('type', 'range');
  });

  it('calls onChange with templateQrScale when the scale slider changes', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateQrScale: 1.0,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const slider = screen.getByLabelText('QR Scale');
    fireEvent.change(slider, { target: { value: '0.75' } });
    expect(mockOnChange).toHaveBeenCalledWith({ templateQrScale: 0.75 });
  });

  it('shows the Override template background color switch', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.SOLID_FRAME,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(
      screen.getByRole('switch', { name: /Override template background color/i })
    ).toBeInTheDocument();
  });

  it('shows the Override template text color switch', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.SOLID_FRAME,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    expect(
      screen.getByRole('switch', { name: /Override template text color/i })
    ).toBeInTheDocument();
  });

  it('enables background override and calls onChange with bgColor as initial templateBgColor', async () => {
    const user = userEvent.setup();
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      bgColor: '#aabbcc',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const checkbox = screen.getByRole('switch', { name: /Override template background color/i });
    await user.click(checkbox);
    expect(mockOnChange).toHaveBeenCalledWith({ templateBgColor: '#aabbcc' });
  });

  it('disables background override and calls onChange with undefined', async () => {
    const user = userEvent.setup();
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateBgColor: '#1a1a2e',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const checkbox = screen.getByRole('switch', { name: /Override template background color/i });
    // Switch should be checked (override active)
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    expect(mockOnChange).toHaveBeenCalledWith({ templateBgColor: undefined });
  });

  it('shows the custom background ColorInput only when override is active', () => {
    // Without override
    const configNoOverride: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateBgColor: undefined,
    };
    const { rerender } = render(
      <StyleControls config={configNoOverride} onChange={mockOnChange} />
    );
    // templateBgColor ColorInput is identified by id="templateBgColor"
    expect(document.getElementById('templateBgColor')).not.toBeInTheDocument();

    // With override
    const configWithOverride: QRConfig = {
      ...configNoOverride,
      templateBgColor: '#112233',
    };
    rerender(<StyleControls config={configWithOverride} onChange={mockOnChange} />);
    expect(document.getElementById('templateBgColor')).toBeInTheDocument();
  });

  it('shows the custom text ColorInput only when override is active', () => {
    const configNoOverride: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateTextColor: undefined,
    };
    const { rerender } = render(
      <StyleControls config={configNoOverride} onChange={mockOnChange} />
    );
    expect(document.getElementById('templateTextColor')).not.toBeInTheDocument();

    const configWithOverride: QRConfig = {
      ...configNoOverride,
      templateTextColor: '#ff6600',
    };
    rerender(<StyleControls config={configWithOverride} onChange={mockOnChange} />);
    expect(document.getElementById('templateTextColor')).toBeInTheDocument();
  });

  it('calls onChange with new templateBgColor when color input changes', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateBgColor: '#000000',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    // The color input for templateBgColor (type=color)
    const colorInput = document.getElementById('templateBgColor') as HTMLInputElement;
    expect(colorInput).toBeInTheDocument();
    fireEvent.change(colorInput, { target: { value: '#ff0000' } });
    expect(mockOnChange).toHaveBeenCalledWith({ templateBgColor: '#ff0000' });
  });

  it('calls onChange with new templateTextColor when text color input changes', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
      templateTextColor: '#000000',
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const colorInput = document.getElementById('templateTextColor') as HTMLInputElement;
    expect(colorInput).toBeInTheDocument();
    fireEvent.change(colorInput, { target: { value: '#0000ff' } });
    expect(mockOnChange).toHaveBeenCalledWith({ templateTextColor: '#0000ff' });
  });

  it('Advanced Settings section is hidden again when switching back to None', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.MINIMALIST,
    };
    const { rerender } = render(
      <StyleControls config={config} onChange={mockOnChange} />
    );
    expect(screen.getByText('Advanced Settings')).toBeInTheDocument();

    rerender(
      <StyleControls
        config={{ ...config, templateStyle: TemplateStyle.NONE }}
        onChange={mockOnChange}
      />
    );
    expect(screen.queryByText('Advanced Settings')).not.toBeInTheDocument();
  });

  it('QR Scale slider has correct min, max, and step attributes', () => {
    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      templateStyle: TemplateStyle.GRADIENT_BLUR,
    };
    render(<StyleControls config={config} onChange={mockOnChange} />);
    expandAppearanceSections();
    const slider = screen.getByLabelText('QR Scale');
    expect(slider).toHaveAttribute('min', '0.5');
    expect(slider).toHaveAttribute('max', '1.5');
    expect(slider).toHaveAttribute('step', '0.05');
  });
});

describe('Appearance sections remember their state during the visit (#802)', () => {
  it('keeps a section expanded or collapsed after StyleControls remounts, e.g. on QR type change', () => {
    const first = render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={vi.fn()} />);
    const toggle = screen.getByRole('button', { name: 'Layout, Border & Frame' });
    if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    first.unmount();

    const second = render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={vi.fn()} />);
    const remounted = screen.getByRole('button', { name: 'Layout, Border & Frame' });
    expect(remounted).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(remounted);
    second.unmount();

    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Layout, Border & Frame' })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Consolidated Appearance accordions and unified Pattern & Colors', () => {
  it('renders six distinct non-overlapping sections without a standalone Style Gallery accordion', () => {
    render(<StyleControls config={DEFAULT_CONFIG as QRConfig} onChange={vi.fn()} />);
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual([
      'Brand Templates',
      'Pattern & Colors',
      'Logo',
      'Mosaic Image',
      'Layout, Border & Frame',
      'Advanced Mode',
    ]);
    expect(screen.queryByRole('button', { name: 'Style Gallery' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Surprise me/ })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Live QR thumbnails' })).not.toBeChecked();
  });
});

describe('Preset Logo Gallery', () => {
  const mockOnChange = vi.fn();

  beforeEach(() => {
    mockOnChange.mockClear();
  });

  it('renders preset category filter tabs and preset brand logos', () => {
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    // Check category tabs
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Social' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Messaging' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Payment' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'General' })).toBeInTheDocument();

    // Check preset buttons
    expect(screen.getByRole('button', { name: 'Select Network logo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select Chat logo' })).toBeInTheDocument();
  });

  it('ships only generic preset marks, never third-party brand lookalikes (#1368)', () => {
    const brands = /instagram|twitter|facebook|linkedin|youtube|tiktok|github|whatsapp|telegram|messenger|discord|paypal/i;
    for (const preset of PRESET_LOGOS) {
      expect(preset.id).not.toMatch(brands);
      expect(preset.label).not.toMatch(brands);
    }
  });

  it('filters preset icons when clicking category tabs', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    // Click "Messaging" tab
    await user.click(screen.getByRole('tab', { name: 'Messaging' }));

    // Messaging icons should be present
    expect(screen.getByRole('button', { name: 'Select Chat logo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select Send logo' })).toBeInTheDocument();

    // Social icons should be hidden
    expect(screen.queryByRole('button', { name: 'Select Network logo' })).not.toBeInTheDocument();
  });

  it('selects a preset logo when clicked', async () => {
    const user = userEvent.setup();
    render(<StyleControls config={DEFAULT_CONFIG} onChange={mockOnChange} />);
    expandAppearanceSections();

    const networkBtn = screen.getByRole('button', { name: 'Select Network logo' });
    await user.click(networkBtn);

    expect(mockOnChange).toHaveBeenCalledWith({
      logoUrl: expect.stringContaining('data:image/svg+xml'),
      errorCorrectionLevel: 'H',
    });
  });

  it('displays preset logo name and highlights selected preset icon when logo is active', () => {
    // Import PRESET_LOGOS to get the Network preset's dataUrl
    const networkPreset = PRESET_LOGOS.find((p) => p.id === 'network');
    const networkConfig = { ...DEFAULT_CONFIG, logoUrl: networkPreset!.dataUrl };

    render(<StyleControls config={networkConfig} onChange={mockOnChange} />);
    expandAppearanceSections();

    // Preset button should be pressed/selected
    const networkBtn = screen.getByRole('button', { name: 'Select Network logo' });
    expect(networkBtn).toHaveAttribute('aria-pressed', 'true');

    // Logo card should reflect preset label
    expect(screen.getByText('Network Logo')).toBeInTheDocument();
  });

  it('removes selected preset logo when Remove is clicked', async () => {
    const user = userEvent.setup();
    const networkPreset = PRESET_LOGOS.find((p) => p.id === 'network');
    const networkConfig = { ...DEFAULT_CONFIG, logoUrl: networkPreset!.dataUrl };

    render(<StyleControls config={networkConfig} onChange={mockOnChange} />);
    expandAppearanceSections();

    const removeBtn = screen.getByRole('button', { name: /Remove/i });
    await user.click(removeBtn);

    expect(mockOnChange).toHaveBeenCalledWith({ logoUrl: null });
  });
});

describe('Appearance recovery toolbar', () => {
  function StudioHarness({
    initialConfig,
    onStore,
  }: {
    initialConfig?: Partial<QRConfig>;
    onStore?: (store: ReturnType<typeof useQRStore>) => void;
  }) {
    function Inner() {
      const store = useQRStore();
      const config = useQRStoreSelector((s) => s.config);
      onStore?.(store);
      return <StyleControls config={config} onChange={store.updateConfig} />;
    }

    return (
      <ToastProvider>
        <QRProvider initialConfig={initialConfig}>
          <Inner />
        </QRProvider>
      </ToastProvider>
    );
  }

  it('renders Undo, Redo, and Reset style above all accordions with live thumbnails off by default', async () => {
    const { container } = render(<StudioHarness />);
    const toolbar = screen.getByRole('group', { name: 'Appearance actions' });
    expect(within(toolbar).getByRole('button', { name: 'Undo style change' })).toBeDisabled();
    expect(within(toolbar).getByRole('button', { name: 'Redo style change' })).toBeDisabled();
    expect(within(toolbar).getByRole('button', { name: 'Reset style' })).toBeDisabled();

    // Live QR thumbnails start off and unloaded
    expect(screen.getByRole('switch', { name: 'Live QR thumbnails' })).not.toBeChecked();
    const patternColorsRegion = screen.getByRole('region', { name: 'Pattern & Colors' });
    expect(patternColorsRegion.querySelectorAll('img')).toHaveLength(0);

    // Toolbar sits before the first accordion heading in DOM order
    const templatesToggle = screen.getByRole('button', { name: 'Brand Templates' });
    expect(toolbar.compareDocumentPosition(templatesToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('steps Undo and Redo and resets all customized style fields, media, and frame text in one undoable step while preserving QR content', async () => {
    const user = userEvent.setup();
    let store!: ReturnType<typeof useQRStore>;
    render(
      <StudioHarness
        initialConfig={{
          type: QRType.WIFI,
          value: 'WIFI:T:WPA;S:StudioGuest;P:pass1234;;',
          borderText: 'Guest Wi-Fi',
          templateHeadline: 'Welcome',
          templateSubtext: 'Scan to join',
        }}
        onStore={(s) => {
          store = s;
        }}
      />
    );

    const toolbar = screen.getByRole('group', { name: 'Appearance actions' });
    const undoBtn = within(toolbar).getByRole('button', { name: 'Undo style change' });
    const redoBtn = within(toolbar).getByRole('button', { name: 'Redo style change' });
    const resetBtn = within(toolbar).getByRole('button', { name: 'Reset style' });

    // Custom content alone leaves Reset style disabled
    expect(resetBtn).toBeDisabled();

    // Apply rich visual customizations including gradients, logos, images, and frame text
    act(() => {
      store.updateConfig({
        style: QRStyle.SWISS,
        fgColor: '#334155',
        bgColor: '#f8fafc',
        gradientType: 'linear',
        gradientColorStops: [
          { offset: 0, color: '#334155' },
          { offset: 1, color: '#0ea5e9' },
        ],
        isBorderEnabled: true,
        socialFormat: SocialFormat.STORY_9_16,
        templateStyle: TemplateStyle.MINIMALIST,
        logoUrl: 'data:image/png;base64,LOGO',
        borderLogoUrl: 'data:image/png;base64,BORDER',
        backgroundImageUrl: 'data:image/png;base64,BG',
        mosaicImageUrl: 'data:image/png;base64,MOSAIC',
        frameStyle: 'pill',
        frameText: 'SCAN ME',
      });
    });

    expect(undoBtn).toBeEnabled();
    expect(redoBtn).toBeDisabled();
    expect(resetBtn).toBeEnabled();

    await user.click(resetBtn);

    const afterReset = store.getState().config;
    expect(isStyleAtBaseline(afterReset)).toBe(true);
    expect(afterReset.logoUrl).toBeNull();
    expect(afterReset.borderLogoUrl).toBeNull();
    expect(afterReset.backgroundImageUrl).toBeNull();
    expect(afterReset.mosaicImageUrl).toBeNull();
    expect(afterReset.frameText).toBe('');
    expect(afterReset.gradientType).toBe('none');
    expect(afterReset.gradientColorStops).toBeUndefined();

    // QR payload and free-text content fields remain untouched
    expect(afterReset.type).toBe(QRType.WIFI);
    expect(afterReset.value).toBe('WIFI:T:WPA;S:StudioGuest;P:pass1234;;');
    expect(afterReset.borderText).toBe('Guest Wi-Fi');
    expect(afterReset.templateHeadline).toBe('Welcome');
    expect(afterReset.templateSubtext).toBe('Scan to join');

    // Reset style disables itself at baseline and shows the undo toast
    expect(resetBtn).toBeDisabled();
    expect(await screen.findByText('Style reset')).toBeInTheDocument();

    // Clicking Undo restores the customized style in a single step, and Redo re-applies the reset
    await user.click(undoBtn);
    expect(store.getState().config.style).toBe(QRStyle.SWISS);
    expect(store.getState().config.logoUrl).toBe('data:image/png;base64,LOGO');
    expect(store.getState().config.frameText).toBe('SCAN ME');
    expect(redoBtn).toBeEnabled();
    expect(resetBtn).toBeEnabled();

    await user.click(redoBtn);
    expect(isStyleAtBaseline(store.getState().config)).toBe(true);
    expect(resetBtn).toBeDisabled();
  });
});

describe('Logo and Mosaic Image accordion guards and direct primary action', () => {
  it('loads LogoControls only when Logo opens and MosaicControls only when Mosaic Image opens', async () => {
    vi.resetModules();
    const { default: FreshStyleControls } = await import('./StyleControls');

    render(<FreshStyleControls config={DEFAULT_CONFIG} onChange={vi.fn()} />);

    const logoToggle = screen.getByRole('button', { name: 'Logo' });
    const mosaicToggle = screen.getByRole('button', { name: 'Mosaic Image' });
    expect(logoToggle).toHaveAttribute('aria-expanded', 'false');
    expect(mosaicToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Upload logo image')).not.toBeInTheDocument();
    expect(document.getElementById('mosaic-upload-button')).not.toBeInTheDocument();

    fireEvent.click(logoToggle);
    expect(logoToggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByLabelText('Upload logo image')).toBeInTheDocument();
    // MosaicControls stays unloaded while Mosaic Image is collapsed
    expect(document.getElementById('mosaic-upload-button')).not.toBeInTheDocument();

    fireEvent.click(mosaicToggle);
    expect(mosaicToggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByLabelText('Upload mosaic design')).toBeInTheDocument();
    expect(document.getElementById('mosaic-upload-button')).toBeInTheDocument();
  });

  it('focuses #mosaic-upload-button without scrolling when PresetPrimaryAction is clicked before MosaicControls resolves', async () => {
    vi.resetModules();
    let resolveMosaic!: (mod: { MosaicControls: React.FC<{ config: QRConfig; onChange: (u: Partial<QRConfig>) => void }> }) => void;
    const mosaicPromise = new Promise<{ MosaicControls: React.FC<{ config: QRConfig; onChange: (u: Partial<QRConfig>) => void }> }>((resolve) => {
      resolveMosaic = resolve;
    });
    vi.doMock('./style-controls/MosaicControls', () => mosaicPromise);

    const { default: FreshStyleControls, PresetOpenSections, PresetPrimaryAction } = await import('./StyleControls');
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    try {
      render(
        <PresetOpenSections.Provider value={['Mosaic Image']}>
          <PresetPrimaryAction.Provider
            value={{
              label: 'Add your picture',
              section: 'Mosaic Image',
              focusId: 'mosaic-upload-button',
              triggerInputId: 'mosaic-file-input',
            }}
          >
            <FreshStyleControls config={DEFAULT_CONFIG} onChange={vi.fn()} />
          </PresetPrimaryAction.Provider>
        </PresetOpenSections.Provider>
      );

      // Click CTA before the lazy MosaicControls chunk resolves.
      fireEvent.click(screen.getByRole('button', { name: 'Add your picture' }));
      expect(document.getElementById('mosaic-upload-button')).not.toBeInTheDocument();

      await act(async () => {
        resolveMosaic({
          MosaicControls: () => <button id="mosaic-upload-button" type="button">Upload mosaic design</button>,
        });
      });

      const uploadButton = await screen.findByRole('button', { name: 'Upload mosaic design' });
      await waitFor(() => {
        expect(uploadButton).toHaveFocus();
      });
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('./style-controls/MosaicControls');
    }
  });
});



