import React, { useMemo } from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { hasCustomEyeColor } from '@/packages/core/config';
import type { GradientType, QRConfig } from '@/packages/core/types';
import { PRESET_COLORS, MIN_CONTRAST_THRESHOLD, buildPresetColorPatch, DEFAULT_GRADIENT_END_COLOR } from '../../constants';
import { getContrastRatio } from '@/packages/core/encoding';
import { announcePolitely } from '../../utils/a11y';
import { styleScanTone } from '../../utils/styleGallery';
import { ColorInput } from '../ui/ColorInput';
import { RangeInput } from '../ui/RangeInput';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { ContrastBadge, ContrastBanner } from './ContrastWarning';

interface ColorControlsProps {
  config: QRConfig;
  onChange: (updates: Partial<QRConfig>) => void;
  /** Committed configuration used to keep the checked preset stable during mouse hover previews. */
  displayConfig?: QRConfig;
  /** Whether live QR thumbnails and scan outlook indicators are enabled. */
  showLiveThumbnails?: boolean;
  /** Generated thumbnail SVG data URLs keyed by `color:<label>`. */
  thumbnails?: Readonly<Record<string, string>>;
}

/** The background colour, with a switch for a transparent background. */
const BackgroundColorField: React.FC<ColorControlsProps> = ({ config, onChange }) => {
  const isTransparent = config.bgColor === 'transparent';
  return (
    <div className="space-y-2">
      <ColorInput
        id="bg-color"
        label="Background"
        value={isTransparent ? '#ffffff' : config.bgColor}
        onChange={(val) => onChange({ bgColor: val })}
        disabled={isTransparent}
      />
      <ToggleSwitch
        id="transparent-bg"
        label="Transparent Background"
        checked={isTransparent}
        onChange={(checked) => onChange({ bgColor: checked ? 'transparent' : '#ffffff' })}
        labelClassName="text-xs font-medium text-fg-muted"
      />
    </div>
  );
};

const STATIC_PRESET_OPTIONS = PRESET_COLORS.map((preset) => ({
  value: preset.label,
  ariaLabel: `Select ${preset.label} theme`,
  label: (
    <span data-choice={`color:${preset.label}`} className="flex w-full flex-col items-center gap-1">
      {/* Use SVG presentation attributes instead of inline styles for CSP compliance */}
      <svg viewBox="0 0 40 40" className="size-7 shrink-0 rounded ring-1 ring-line-strong" aria-hidden="true">
        <rect width="40" height="40" fill={preset.bg} />
        <rect x="6" y="6" width="28" height="28" rx="2" fill="none" stroke={preset.fg} strokeWidth="6" />
        <rect x="11" y="11" width="18" height="18" rx="1" fill={preset.eye} />
      </svg>
      <span className="min-w-0 leading-tight">{preset.label}</span>
    </span>
  ),
}));

const FILL_MODE_OPTIONS: Array<{ value: GradientType; label: string }> = [
  { value: 'none', label: 'Solid' },
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
];

export const ColorControls: React.FC<ColorControlsProps> = ({
  config,
  onChange,
  displayConfig,
  showLiveThumbnails = false,
  thumbnails,
}) => {
  const selectionConfig = displayConfig ?? config;
  const selectionGradientType: GradientType = selectionConfig.gradientType || 'none';
  const selectionHasCustomEyes = hasCustomEyeColor(selectionConfig);

  const activeGradientType: GradientType = config.gradientType || 'none';
  const colorStops = (config.gradientColorStops && config.gradientColorStops.length > 0)
    ? config.gradientColorStops
    : [
        { offset: 0, color: config.fgColor || '#000000' },
        { offset: 1, color: DEFAULT_GRADIENT_END_COLOR },
      ];

  const stop0Color = colorStops[0]?.color ?? config.fgColor;
  const stop1Color = colorStops[colorStops.length - 1]?.color ?? DEFAULT_GRADIENT_END_COLOR;
  const stopColors = colorStops.map((stop) => stop.color).join(',');

  const isCustomEyes = hasCustomEyeColor(config);
  const staleEyeOverrides = !isCustomEyes && (config.eyeFrameColor !== undefined || config.eyeBallColor !== undefined)
    ? { eyeFrameColor: undefined, eyeBallColor: undefined }
    : {};

  const contrastRatios = useMemo(() => {
    const bgForContrast = config.bgColor === 'transparent' ? '#ffffff' : config.bgColor;
    // A gradient is only as scannable as its weakest stop, so every stop is checked (an imported style can have more than two).
    const moduleColors = activeGradientType !== 'none' ? stopColors.split(',') : [config.fgColor];
    const fgContrast = Math.min(...moduleColors.map((color) => getContrastRatio(color, bgForContrast)));
    const eyeFrameContrast = isCustomEyes
      ? getContrastRatio(config.eyeFrameColor || config.eyeColor || config.fgColor, bgForContrast)
      : fgContrast;
    const eyeBallContrast = isCustomEyes
      ? getContrastRatio(config.eyeBallColor || config.eyeColor || config.fgColor, bgForContrast)
      : fgContrast;
    return { fg: fgContrast, eyeFrame: eyeFrameContrast, eyeBall: eyeBallContrast };
  }, [activeGradientType, stopColors, config.fgColor, config.bgColor, config.eyeColor, config.eyeFrameColor, config.eyeBallColor, isCustomEyes]);

  const isLowContrast =
    contrastRatios.fg < MIN_CONTRAST_THRESHOLD ||
    contrastRatios.eyeFrame < MIN_CONTRAST_THRESHOLD ||
    contrastRatios.eyeBall < MIN_CONTRAST_THRESHOLD;
  const worstContrast = Math.min(contrastRatios.fg, contrastRatios.eyeFrame, contrastRatios.eyeBall);
  const selectedPreset = selectionGradientType === 'none'
    ? PRESET_COLORS.find((preset) => {
        const presetHasCustomEyes = preset.eye.toLowerCase() !== preset.fg.toLowerCase();
        if (selectionConfig.fgColor !== preset.fg || selectionConfig.bgColor !== preset.bg || selectionHasCustomEyes !== presetHasCustomEyes) {
          return false;
        }
        if (!selectionHasCustomEyes) {
          return true;
        }
        return (
          (selectionConfig.eyeFrameColor || selectionConfig.eyeColor) === preset.eye &&
          (selectionConfig.eyeBallColor || selectionConfig.eyeColor) === preset.eye
        );
      })
    : undefined;

  const presetOptions = useMemo(() => {
    if (!showLiveThumbnails) return STATIC_PRESET_OPTIONS;
    return PRESET_COLORS.map((preset) => {
      const tileId = `color:${preset.label}`;
      const tone = styleScanTone({
        style: selectionConfig.style,
        fgColor: preset.fg,
        bgColor: preset.bg,
        eyeColor: preset.eye,
      });
      const src = thumbnails?.[tileId];
      return {
        value: preset.label,
        ariaLabel: `Select ${preset.label} theme, ${tone === 'good' ? 'expected to scan' : 'test before printing'}`,
        label: (
          <span data-choice={tileId} className="flex w-full flex-col items-center gap-1">
            <span className="relative block size-16 overflow-hidden rounded-md bg-surface-sunken ring-1 ring-line">
              {src && <img src={src} alt="" width={64} height={64} className="size-full" draggable={false} />}
            </span>
            <span className="flex items-center gap-1 text-center leading-tight">
              {tone === 'good' ? (
                <CircleCheck className="size-3 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <TriangleAlert className="size-3 shrink-0 text-warning" aria-hidden="true" />
              )}
              {preset.label}
            </span>
          </span>
        ),
      };
    });
  }, [showLiveThumbnails, selectionConfig.style, thumbnails]);

  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between">
        <h4 className="text-sm font-semibold text-fg-soft">Colors</h4>
        <ContrastBadge isVisible={isLowContrast} contrastRatio={worstContrast} decimalPrecision={1} announce={false} />
      </div>

      <SegmentedControl<string>
        appearance="tiles"
        label="Color Presets"
        className={showLiveThumbnails ? 'mb-5 grid-cols-3 text-xs' : 'mb-5 grid-cols-3'}
        value={selectedPreset?.label ?? ''}
        onChange={(label) => {
          const preset = PRESET_COLORS.find((p) => p.label === label);
          if (preset) {
            onChange(buildPresetColorPatch(preset, selectionConfig));
          }
        }}
        options={presetOptions}
      />

      <div className="mb-4">
        <span className="mb-1.5 block text-xs font-medium text-fg-muted">
          Fill Mode
        </span>
        <SegmentedControl<GradientType>
          appearance="track"
          label="Fill Mode"
          value={activeGradientType}
          onChange={(type) => {
            if (type === 'none') {
              onChange({ gradientType: 'none' });
            } else {
              const updatedStops = [
                { offset: 0, color: config.fgColor },
                { offset: 1, color: stop1Color },
              ];
              onChange({
                gradientType: type,
                gradientColorStops: updatedStops,
                gradientAngle: config.gradientAngle ?? 0,
              });
            }
          }}
          options={FILL_MODE_OPTIONS}
        />
      </div>

      {activeGradientType === 'none' ? (
        <div className="grid grid-cols-2 gap-4">
          <ColorInput
            id="fg-color"
            label="Foreground"
            value={config.fgColor}
            onChange={(val) =>
              onChange(isCustomEyes ? { fgColor: val } : { fgColor: val, eyeColor: val, ...staleEyeOverrides })
            }
          />
          <BackgroundColorField config={config} onChange={onChange} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <ColorInput
            id="gradient-start-color"
            label="Start Color"
            value={stop0Color}
            onChange={(val) => {
              const newStops = [
                { offset: 0, color: val },
                { offset: 1, color: stop1Color },
              ];
              onChange(
                isCustomEyes
                  ? { fgColor: val, gradientColorStops: newStops }
                  : { fgColor: val, eyeColor: val, gradientColorStops: newStops, ...staleEyeOverrides }
              );
            }}
          />
          <ColorInput
            id="gradient-end-color"
            label="End Color"
            value={stop1Color}
            onChange={(val) => {
              const newStops = [
                { offset: 0, color: stop0Color },
                { offset: 1, color: val },
              ];
              onChange({ gradientColorStops: newStops });
            }}
          />
          {activeGradientType === 'linear' && (
            <div className="col-span-2">
              <RangeInput
                id="gradient-angle"
                label="Gradient Angle"
                value={config.gradientAngle ?? 0}
                min={0}
                max={360}
                step={15}
                formatValue={(val) => `${val}°`}
                onChange={(val) => onChange({ gradientAngle: val })}
              />
            </div>
          )}
          <BackgroundColorField config={config} onChange={onChange} />
        </div>
      )}

      <div className="mt-4 space-y-3 border-t border-line pt-4">
        <ToggleSwitch
          id="custom-eye-colors"
          label="Custom Eye Colors"
          checked={isCustomEyes}
          onChange={(checked) => {
            if (checked) {
              onChange({
                isCustomEyeColor: true,
                eyeColor: config.eyeColor || config.fgColor,
              });
            } else {
              onChange({
                isCustomEyeColor: false,
                eyeColor: config.fgColor,
                eyeFrameColor: undefined,
                eyeBallColor: undefined,
              });
            }
          }}
          labelClassName="text-xs font-medium text-fg-muted"
        />
        {isCustomEyes && (
          <div className="grid grid-cols-2 gap-4">
            <ColorInput
              id="eye-frame-color"
              label="Eye Frame"
              value={config.eyeFrameColor || config.eyeColor || config.fgColor}
              onChange={(val) => onChange({ eyeFrameColor: val })}
            />
            <ColorInput
              id="eye-ball-color"
              label="Eye Ball"
              value={config.eyeBallColor || config.eyeColor || config.fgColor}
              onChange={(val) => onChange({ eyeBallColor: val })}
            />
          </div>
        )}
      </div>

      <ContrastBanner
        isVisible={isLowContrast}
        contrastRatio={worstContrast}
        messageType="color"
        className="mt-3"
        decimalPrecision={2}
        onAutoFix={() => {
          void import('../../utils/contrastAutoFix')
            .then(({ calculateAutoFixColorPatch }) => {
              onChange(calculateAutoFixColorPatch(config));
              announcePolitely('Contrast adjusted to meet WCAG standards');
              requestAnimationFrame(() => {
                (document.getElementById('fg-color') || document.getElementById('gradient-start-color') || document.getElementById('bg-color'))?.focus();
              });
            })
            .catch((err) => {
              console.error('Failed to load contrast auto-fix module:', err);
              announcePolitely('Failed to auto-fix contrast. Please try again.');
            });
        }}
      />
    </div>
  );
};
