import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { type QRConfig, type LogoPaddingStyle, QRErrorCorrectionLevel } from '@/packages/core/types';
import { Upload, X, Square, Circle, Minus } from 'lucide-react';
import { ColorInput } from '../ui/ColorInput';
import { RangeInput } from '../ui/RangeInput';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { useFileDrop } from '../../hooks/useFileDrop';
import { useImageUpload } from '../../hooks/useImageUpload';
import { IMAGE_UPLOAD_LIMITS, formatSupportedImageFormats } from '@/packages/core/security';
import { SYSTEM_LIMITS } from '@/packages/scannability/policy';
import { MIN_LOGO_BACKING_PADDING, getLogoMetrics } from '@/packages/qr-matrix';
import { PRESET_LOGOS, PRESET_LOGO_CATEGORIES, type PresetCategory } from '../../constants/presetLogos';
import { SegmentedControl } from '../ui/SegmentedControl';
import { combineIds } from '../../utils/a11y';
import { useUndoToast } from '../../hooks/useUndoToast';
import { useOptionalQRStoreSelector } from '../../context/QRContext';

const LOGO_BORDER_STYLES: { id: LogoPaddingStyle; icon: typeof Square; label: string }[] = [
  { id: 'square', icon: Square, label: 'Square' },
  { id: 'circle', icon: Circle, label: 'Circle' },
  { id: 'none', icon: Minus, label: 'None' },
];

/** What each backing does, shown under the choice. */
const LOGO_BORDER_HINTS: Record<LogoPaddingStyle, string> = {
  square: 'A square of the backing color sits behind the logo, with a gap you set below.',
  circle: 'A circle of the backing color sits behind the logo, with a gap you set below.',
  none: 'The logo sits straight on the code, with no backing or gap.',
};

/** Preset categories as tabs over the logo grid. */
const CATEGORY_OPTIONS = PRESET_LOGO_CATEGORIES.map((category) => ({ value: category.id, label: category.label }));
const ACCEPT_FORMATS = IMAGE_UPLOAD_LIMITS.SUPPORTED_IMAGE_FORMATS.join(',');
const SUPPORTED_FORMATS_LABEL = formatSupportedImageFormats();
const CLAMP_EPSILON = 0.001;

function getLogoClampingHint(config: QRConfig, moduleCount: number): string | null {
  if (!config.logoUrl || moduleCount <= 0) return null;
  const metrics = getLogoMetrics(config, moduleCount, 1);
  const effectiveSizeRatio = metrics.effectiveLogoSizeModules / moduleCount;
  const requestedPadding =
    config.logoPaddingStyle !== 'none' ? Math.max(MIN_LOGO_BACKING_PADDING, config.logoPadding) : 0;
  const isSizeClamped = config.logoSize - effectiveSizeRatio > CLAMP_EPSILON;
  const isPaddingClamped =
    config.logoPaddingStyle !== 'none' && requestedPadding - metrics.effectivePaddingModules > CLAMP_EPSILON;
  if (!isSizeClamped && !isPaddingClamped) return null;
  const effectiveSizeText = `${Number((effectiveSizeRatio * 100).toFixed(1))}%`;
  if (isPaddingClamped) {
    const effectivePaddingText = `${Number(metrics.effectivePaddingModules.toFixed(1))}`;
    return `Shown at ${effectiveSizeText} size and ${effectivePaddingText} mod padding to fit the Level ${config.errorCorrectionLevel} error-correction safe area.`;
  }
  return `Shown at ${effectiveSizeText} size to fit the Level ${config.errorCorrectionLevel} error-correction safe area.`;
}

interface LogoControlsProps {
  config: QRConfig;
  onChange: (updates: Partial<QRConfig>) => void;
}

export const LogoControls: React.FC<LogoControlsProps> = ({ config, onChange }) => {
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const prevLogoUrlRef = useRef<string | null>(config.logoUrl);
  const moduleCount = useOptionalQRStoreSelector((s) => s.moduleCount) ?? 0;
  const { error, handleFile, setError } = useImageUpload();
  const notifyUndo = useUndoToast();
  const [selectedCategory, setSelectedCategory] = useState<PresetCategory>('all');

  const onLogoFiles = useCallback(
    (files: File[]) => {
      handleFile(files[0], (dataUrl) => onChange({ logoUrl: dataUrl, errorCorrectionLevel: QRErrorCorrectionLevel.H }));
    },
    [handleFile, onChange]
  );

  const { isDragging, inputRef: fileInputRef, dropProps, inputProps } = useFileDrop({
    accept: ACCEPT_FORMATS,
    onFiles: onLogoFiles,
  });

  useEffect(() => {
    if (prevLogoUrlRef.current && !config.logoUrl) {
      setTimeout(() => {
        uploadButtonRef.current?.focus();
      }, 50);
    }
    prevLogoUrlRef.current = config.logoUrl;
  }, [config.logoUrl]);

  const activePreset = PRESET_LOGOS.find((p) => p.dataUrl === config.logoUrl);
  const filteredPresets = PRESET_LOGOS.filter(
    (p) => selectedCategory === 'all' || p.category === selectedCategory
  );
  const resolvedLogoBg = config.logoBackgroundColor || config.bgColor;
  const isLogoBgTransparent = resolvedLogoBg === 'transparent';
  const clampedHint = getLogoClampingHint(config, moduleCount);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-sm font-semibold text-fg-soft">Logo</h4>
        {config.logoUrl && (
          <Button variant="error" size="xs" onClick={() => { onChange({ logoUrl: null }); setError(null); notifyUndo('Logo removed'); }}>
            <X className="size-3.5" aria-hidden="true" /> Remove
          </Button>
        )}
      </div>

      {/* Preset Logo Gallery */}
      <div className="mb-4">
        <SegmentedControl
          kind="tablist"
          label="Preset logo categories"
          options={CATEGORY_OPTIONS}
          value={selectedCategory}
          onChange={setSelectedCategory}
          tabId={(id) => `logo-category-tab-${id}`}
          controls={() => 'logo-category-panel'}
          className="mb-2.5"
        />

        <div
          id="logo-category-panel"
          role="tabpanel"
          aria-labelledby={`logo-category-tab-${selectedCategory}`}
          className="grid grid-cols-5 gap-2 sm:grid-cols-6"
        >
          {filteredPresets.map((preset) => {
            const isSelected = config.logoUrl === preset.dataUrl;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onChange({ logoUrl: preset.dataUrl, errorCorrectionLevel: QRErrorCorrectionLevel.H });
                  setError(null);
                }}
                aria-label={`Select ${preset.label} logo`}
                aria-pressed={isSelected}
                title={preset.label}
                className={`group relative flex size-11 items-center justify-center rounded-lg border transition-all ${
                  isSelected
                    ? 'border-accent bg-accent-soft shadow-raised ring-2 ring-accent'
                    : 'border-line bg-surface-raised hover:border-line-strong'
                }`}
              >
                <img
                  src={preset.dataUrl}
                  alt=""
                  width={24}
                  height={24}
                  className="size-6 object-contain transition-transform group-hover:scale-110"
                />
              </button>
            );
          })}
        </div>
      </div>

      {!config.logoUrl ? (
        <>
          <div className="my-3 flex items-center gap-2">
            <div className="bg-border-subtle h-px flex-1" />
            <span className="text-xs font-medium text-fg-muted">Or upload custom image</span>
            <div className="bg-border-subtle h-px flex-1" />
          </div>
          <Button
            ref={uploadButtonRef}
            variant="dropzone"
            data-dragover={isDragging || undefined}
            onClick={() => fileInputRef.current?.click()}
            {...dropProps}
            className="group"
            aria-describedby={combineIds('logo-upload-help', error && 'logo-upload-error')}
          >
            <span className="mb-2 flex size-10 items-center justify-center rounded-full bg-surface-hover transition-colors group-hover:bg-accent-soft">
              <Upload className="size-5" aria-hidden="true" />
            </span>
            <span className="text-sm font-medium">Upload logo</span>
            <span id="logo-upload-help" className="mt-1 text-xs text-fg-muted">{SUPPORTED_FORMATS_LABEL} (Square recommended)</span>
            {error && <span id="logo-upload-error" role="alert" className="mt-2 text-xs text-danger">{error}</span>}
          </Button>
        </>
      ) : (
        <div
          {...dropProps}
          data-dragover={isDragging || undefined}
          className="rounded-xl transition-colors data-dragover:ring-2 data-dragover:ring-accent"
        >
          <Card variant="control" className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <img
                  src={config.logoUrl}
                  alt={activePreset ? `${activePreset.label} logo preview` : 'Custom logo preview'}
                  width={48}
                  height={48}
                  className="size-12 shrink-0 rounded-md border border-line bg-surface-raised object-contain shadow-raised"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-fg-soft">{activePreset ? `${activePreset.label} Logo` : 'Custom Logo'}</p>
                  <p className="text-xs text-fg-muted">Embedded in center</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby={combineIds('logo-upload-help', error && 'logo-upload-error')}
                >
                  <Upload className="size-3.5" aria-hidden="true" />
                  Change
                </Button>
              </div>
              <p id="logo-upload-help" className="text-xs text-fg-muted">{SUPPORTED_FORMATS_LABEL} (Square recommended)</p>
              {error && <p id="logo-upload-error" role="alert" className="text-xs text-danger">{error}</p>}
            </div>

          {/* Logo Border Styles */}
          <div>
            <span id="logo-border-style-label" className="mb-2 block text-sm font-medium text-fg-muted">Border Style</span>
            <SegmentedControl<LogoPaddingStyle>
              labelledBy="logo-border-style-label"
              value={config.logoPaddingStyle}
              onChange={(logoPaddingStyle) => onChange({ logoPaddingStyle })}
              options={LOGO_BORDER_STYLES.map((style) => ({
                value: style.id,
                ariaLabel: `Set logo border style to ${style.label}`,
                describedBy: 'logo-border-style-hint',
                label: (
                  <>
                    <style.icon className="size-4" aria-hidden="true" />
                    {style.label}
                  </>
                ),
              }))}
            />
            <p id="logo-border-style-hint" className="mt-2 text-xs text-fg-muted">
              {LOGO_BORDER_HINTS[config.logoPaddingStyle]}
            </p>
          </div>

          {/* Conditional Controls for Border */}
          {config.logoPaddingStyle !== 'none' && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <RangeInput
                  id="logo-padding"
                  label="Padding"
                  min={MIN_LOGO_BACKING_PADDING}
                  max={4}
                  step={0.5}
                  value={Math.max(MIN_LOGO_BACKING_PADDING, config.logoPadding)}
                  onChange={(val) => onChange({ logoPadding: val })}
                />
              </div>
              <div className="space-y-2">
                <ColorInput
                  id="logo-bg-color"
                  label="Background Color"
                  value={isLogoBgTransparent ? '#ffffff' : resolvedLogoBg}
                  onChange={(val) => onChange({ logoBackgroundColor: val })}
                  displayValue={isLogoBgTransparent ? undefined : (config.logoBackgroundColor || 'Auto')}
                  sizeClass="w-8 h-8"
                  disabled={isLogoBgTransparent}
                />
                <ToggleSwitch
                  id="transparent-logo-bg"
                  label="Transparent Backing"
                  checked={isLogoBgTransparent}
                  onChange={(checked) =>
                    onChange({
                      logoBackgroundColor: checked
                        ? 'transparent'
                        : config.bgColor === 'transparent'
                          ? '#ffffff'
                          : '',
                    })
                  }
                  labelClassName="text-xs font-medium text-fg-muted"
                />
              </div>
            </div>
          )}

          <div>
            <RangeInput
              id="logo-size"
              label="Logo Size"
              min={0.1}
              max={SYSTEM_LIMITS.MAX_LOGO_SIZE}
              step={0.01}
              value={config.logoSize}
              onChange={(val) => onChange({ logoSize: val })}
              formatValue={(val) => `${(val * 100).toFixed(0)}%`}
            />
            {clampedHint && (
              <p id="logo-clamping-hint" className="mt-1.5 text-xs text-fg-muted">
                {clampedHint}
              </p>
            )}
          </div>
        </Card>
        </div>
      )}
      <input
        ref={fileInputRef}
        {...inputProps}
        aria-label="Upload logo image"
        className="hidden"
      />
    </div>
  );
};

