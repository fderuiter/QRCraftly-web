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

import { useEffect, useId, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { QrEncodeError, QrSymbolEncoder } from '@/packages/qr-matrix/encoder';
import { Button } from '@/components/ui/Button';
import { TextAreaField } from '@/components/ui/FormFields';
import { TEXT_FIELD_CLASSES } from '@/components/ui/styles';
import { RangeInput } from '@/components/ui/RangeInput';
import { ScrollableRegion } from '@/components/ui/ScrollableRegion';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { QRErrorCorrectionLevel } from '@/packages/core/types';
import { formatDistance, formatDistanceBoth, formatWidth, getPrintGuidance, MIN_MODULE_MM, widthForDistance } from '@/utils/printGuidance';

/** What the calculator starts with: a typical short link. */
export const SAMPLE_CONTENT = 'https://example.com/menu';

/** Precomputed encoder output for {@link SAMPLE_CONTENT} across all error correction levels. */
export const SAMPLE_METRICS: Record<QRErrorCorrectionLevel, { version: number; moduleCount: number }> = {
  [QRErrorCorrectionLevel.L]: { version: 2, moduleCount: 25 },
  [QRErrorCorrectionLevel.M]: { version: 2, moduleCount: 25 },
  [QRErrorCorrectionLevel.Q]: { version: 3, moduleCount: 29 },
  [QRErrorCorrectionLevel.H]: { version: 3, moduleCount: 29 },
};
/** Centimetres in an inch. */
const CM_PER_INCH = 2.54;
/** Centimetres in a foot. */
const CM_PER_FOOT = CM_PER_INCH * 12;

const MIN_DISTANCE_CM = 10;
const MAX_DISTANCE_CM = 1000;
const MIN_WIDTH_CM = 1;
const MAX_WIDTH_CM = 100;

type CalculatorMode = 'forward' | 'reverse';
type UnitSystem = 'metric' | 'imperial';

/** Printed widths people commonly ask about, in centimetres: stickers, business cards, flyers, posters. */
export const COMMON_WIDTHS_CM: readonly number[] = [2, 2.5, 3.5, 5, 10, 20, 50, 100];

const MODE_OPTIONS: readonly SegmentedOption<CalculatorMode>[] = [
  { value: 'forward', label: 'From scan distance' },
  { value: 'reverse', label: 'From available width' },
];

const UNIT_OPTIONS: readonly SegmentedOption<UnitSystem>[] = [
  { value: 'metric', label: 'Metric (cm / m)' },
  { value: 'imperial', label: 'Imperial (in / ft)' },
];

const LEVEL_OPTIONS: readonly SegmentedOption<QRErrorCorrectionLevel>[] = [
  { value: QRErrorCorrectionLevel.L, label: 'L', ariaLabel: 'Low (L)' },
  { value: QRErrorCorrectionLevel.M, label: 'M', ariaLabel: 'Medium (M)' },
  { value: QRErrorCorrectionLevel.Q, label: 'Q', ariaLabel: 'Quartile (Q)' },
  { value: QRErrorCorrectionLevel.H, label: 'H', ariaLabel: 'High (H)' },
];

interface QRSizeCalculatorProps {
  /** Opens the measured content and error correction level in the generator via volatile memory. */
  onOpenInGenerator?: (content: string, errorCorrectionLevel: QRErrorCorrectionLevel) => void;
}

/** The code the content makes, or why it makes none. */
type Measured = { kind: 'ok'; moduleCount: number; version: number } | { kind: 'empty' } | { kind: 'too-long' } | { kind: 'loading' } | { kind: 'failed' };

/** The calculator's state when the encoder could not load. */
const FAILED: Measured = { kind: 'failed' };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatWidthForUnit(cm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'metric') return formatWidth(cm);
  const inches = Math.ceil((cm / CM_PER_INCH) * 10) / 10;
  const metric = Math.ceil(cm * 10) / 10;
  return `${inches} in (${metric} cm)`;
}

function formatDistanceForUnit(cm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'metric') return formatDistanceBoth(cm);
  const feet = (cm / CM_PER_FOOT).toFixed(1);
  return `${feet} ft (${formatDistance(cm)})`;
}

interface LoadedEncoder {
  encoder: QrSymbolEncoder;
  QrEncodeError: typeof QrEncodeError;
}

/**
 * Measures the code the content would make, with the same encoder the generator uses.
 * Uses precomputed metrics for {@link SAMPLE_CONTENT} so initial load fetches zero WebAssembly.
 * @param loaded - The loaded encoder and error class, or null while it loads.
 * @param content - What the code holds.
 * @param level - Error correction level.
 * @returns The module count and version, or why there is none.
 */
function measure(loaded: LoadedEncoder | null, content: string, level: QRErrorCorrectionLevel): Measured {
  if (content === SAMPLE_CONTENT) {
    const sample = SAMPLE_METRICS[level];
    return { kind: 'ok', moduleCount: sample.moduleCount, version: sample.version };
  }
  if (content.length === 0) return { kind: 'empty' };
  if (!loaded) return { kind: 'loading' };
  try {
    const symbol = loaded.encoder.create(content, { errorCorrectionLevel: level });
    return { kind: 'ok', moduleCount: symbol.modules.size, version: symbol.version };
  } catch (error) {
    if (error instanceof loaded.QrEncodeError && error.kind === 'too-long') return { kind: 'too-long' };
    return { kind: 'failed' };
  }
}

/**
 * Works out how big to print a QR code for a chosen distance, or how far a given printed width
 * scans, from the real code the content makes. Everything runs in the browser; the content is
 * never sent anywhere.
 * @param props - Component properties.
 * @param props.onOpenInGenerator - Optional volatile-memory handoff callback to open in the generator.
 * @returns The calculator.
 */
export function QRSizeCalculator({ onOpenInGenerator }: QRSizeCalculatorProps = {}) {
  const [loadedEncoder, setLoadedEncoder] = useState<LoadedEncoder | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [content, setContent] = useState(SAMPLE_CONTENT);
  const [level, setLevel] = useState<QRErrorCorrectionLevel>(QRErrorCorrectionLevel.M);
  const [mode, setMode] = useState<CalculatorMode>('forward');
  const [unitSystem, setUnitSystem] = useState<UnitSystem>('metric');
  const [distanceCm, setDistanceCm] = useState(100);
  const [availableWidthCm, setAvailableWidthCm] = useState(5);
  const modeLabelId = useId();
  const unitLabelId = useId();
  const levelLabelId = useId();
  const exactInputId = useId();
  const resultTitleId = useId();
  const tableCaptionId = useId();

  const needsEncoder = content !== SAMPLE_CONTENT && content.length > 0;

  useEffect(() => {
    if (!needsEncoder || loadedEncoder || loadFailed) return;
    let active = true;
    void import('@/packages/qr-matrix/encoder')
      .then(async (mod) => {
        const encoder = await mod.loadQrEncoder();
        if (active) setLoadedEncoder({ encoder, QrEncodeError: mod.QrEncodeError });
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [needsEncoder, loadedEncoder, loadFailed]);

  const measured = needsEncoder && loadFailed ? FAILED : measure(loadedEncoder, content, level);

  const isForward = mode === 'forward';
  const isMetric = unitSystem === 'metric';

  // Display values & bounds for the active measurement input (synchronized between slider and number input).
  const displayDistance = isMetric ? Math.round(distanceCm) : roundTo(distanceCm / CM_PER_FOOT, 1);
  const displayWidth = isMetric ? roundTo(availableWidthCm, 1) : roundTo(availableWidthCm / CM_PER_INCH, 2);

  const handleExactDistanceChange = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    const nextCm = isMetric ? parsed : parsed * CM_PER_FOOT;
    setDistanceCm(clamp(nextCm, MIN_DISTANCE_CM, MAX_DISTANCE_CM));
  };

  const handleExactWidthChange = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return;
    const nextCm = isMetric ? parsed : parsed * CM_PER_INCH;
    setAvailableWidthCm(clamp(nextCm, MIN_WIDTH_CM, MAX_WIDTH_CM));
  };

  return (
    <div className="flex flex-col gap-6" data-testid="qr-size-calculator">
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4">
        <div className="grid grid-cols-1 gap-4">
          <div>
            <p id={modeLabelId} className="mb-1 block text-xs font-medium text-fg-muted">
              Sizing mode
            </p>
            <SegmentedControl labelledBy={modeLabelId} options={MODE_OPTIONS} value={mode} onChange={setMode} />
          </div>
          <div>
            <p id={unitLabelId} className="mb-1 block text-xs font-medium text-fg-muted">
              Units
            </p>
            <SegmentedControl labelledBy={unitLabelId} options={UNIT_OPTIONS} value={unitSystem} onChange={setUnitSystem} />
          </div>
        </div>

        <TextAreaField
          label="What the code will hold"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          rows={3}
          spellCheck={false}
          aria-describedby={`${levelLabelId}-hint`}
        />
        <p id={`${levelLabelId}-hint`} className="-mt-3 text-xs text-fg-muted">
          Paste the link or text you will encode. Longer content makes a denser code that needs more room. It stays on this device.
        </p>

        <div>
          <p id={levelLabelId} className="mb-1 block text-xs font-medium text-fg-muted">
            Error correction
          </p>
          <SegmentedControl labelledBy={levelLabelId} options={LEVEL_OPTIONS} value={level} onChange={setLevel} />
        </div>

        {isForward ? (
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <RangeInput
                id="scan-distance"
                label="Scan distance"
                value={distanceCm}
                onChange={setDistanceCm}
                min={MIN_DISTANCE_CM}
                max={MAX_DISTANCE_CM}
                step={10}
                formatValue={(value) => formatDistanceForUnit(value, unitSystem)}
              />
            </div>
            <div>
              <label htmlFor={exactInputId} className="mb-1 block text-xs font-medium text-fg-muted">
                {isMetric ? 'Exact distance (cm)' : 'Exact distance (ft)'}
              </label>
              <input
                id={exactInputId}
                type="number"
                inputMode="decimal"
                min={isMetric ? MIN_DISTANCE_CM : roundTo(MIN_DISTANCE_CM / CM_PER_FOOT, 1)}
                max={isMetric ? MAX_DISTANCE_CM : roundTo(MAX_DISTANCE_CM / CM_PER_FOOT, 1)}
                step={isMetric ? 1 : 0.1}
                value={displayDistance}
                onChange={(event) => handleExactDistanceChange(event.target.value)}
                className={TEXT_FIELD_CLASSES}
                data-testid="exact-distance-input"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <RangeInput
                id="available-width"
                label="Available width"
                value={availableWidthCm}
                onChange={setAvailableWidthCm}
                min={MIN_WIDTH_CM}
                max={MAX_WIDTH_CM}
                step={0.5}
                formatValue={(value) => formatWidthForUnit(value, unitSystem)}
              />
            </div>
            <div>
              <label htmlFor={exactInputId} className="mb-1 block text-xs font-medium text-fg-muted">
                {isMetric ? 'Exact width (cm)' : 'Exact width (in)'}
              </label>
              <input
                id={exactInputId}
                type="number"
                inputMode="decimal"
                min={isMetric ? MIN_WIDTH_CM : roundTo(MIN_WIDTH_CM / CM_PER_INCH, 2)}
                max={isMetric ? MAX_WIDTH_CM : roundTo(MAX_WIDTH_CM / CM_PER_INCH, 2)}
                step={isMetric ? 0.5 : 0.1}
                value={displayWidth}
                onChange={(event) => handleExactWidthChange(event.target.value)}
                className={TEXT_FIELD_CLASSES}
                data-testid="exact-width-input"
              />
            </div>
          </div>
        )}
      </div>

      <section aria-labelledby={resultTitleId} aria-live="polite" className="rounded-xl border border-line bg-surface p-4">
        <h2 id={resultTitleId} className="mb-2 text-lg font-semibold text-fg">
          {isForward ? 'Print it at least this wide' : 'Maximum scan distance'}
        </h2>
        <Result
          measured={measured}
          level={level}
          mode={mode}
          unitSystem={unitSystem}
          distanceCm={distanceCm}
          availableWidthCm={availableWidthCm}
        />
        {onOpenInGenerator && measured.kind === 'ok' && (
          <div className="mt-4">
            <Button variant="primary" onClick={() => onOpenInGenerator(content, level)}>
              Open in generator
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        )}
      </section>

      {measured.kind === 'ok' && (
        <ScrollableRegion aria-labelledby={tableCaptionId} className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm" aria-describedby={tableCaptionId}>
            <caption id={tableCaptionId} className="p-4 pb-2 text-left text-base font-semibold text-fg">
              How far this code scans at common sizes
            </caption>
            <thead>
              <tr className="border-b border-line text-fg-muted">
                <th scope="col" className="px-4 py-2 font-medium">
                  Printed width
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Scans from about
                </th>
              </tr>
            </thead>
            <tbody>
              {COMMON_WIDTHS_CM.map((width) => {
                const guidance = getPrintGuidance(width, measured.moduleCount, level);
                return (
                  <tr key={width} className="border-b border-line last:border-b-0">
                    <td className="px-4 py-2 text-fg">{formatWidthForUnit(width, unitSystem)}</td>
                    <td className="px-4 py-2 text-fg-soft">
                      {guidance.tooSmall ? 'Too small to print reliably' : formatDistanceForUnit(guidance.distanceCm, unitSystem)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollableRegion>
      )}
    </div>
  );
}

/**
 * The recommended width (forward mode) or maximum scan distance (reverse mode) for the measured code.
 */
function Result({
  measured,
  level,
  mode,
  unitSystem,
  distanceCm,
  availableWidthCm,
}: {
  measured: Measured;
  level: QRErrorCorrectionLevel;
  mode: CalculatorMode;
  unitSystem: UnitSystem;
  distanceCm: number;
  availableWidthCm: number;
}) {
  switch (measured.kind) {
    case 'loading':
      return <p className="text-sm text-fg-muted">Working it out...</p>;
    case 'failed':
      return <p className="text-sm text-danger">The calculator could not start in this browser. Reload the page to try again.</p>;
    case 'empty':
      return <p className="text-sm text-fg-muted">Type or paste what the code will hold to see its size.</p>;
    case 'too-long':
      return <p className="text-sm text-danger">This is more than one QR code can hold. Shorten it, or link to a page that holds it instead.</p>;
    case 'ok': {
      if (mode === 'reverse') {
        const guidance = getPrintGuidance(availableWidthCm, measured.moduleCount, level);
        return (
          <>
            <p className="text-3xl font-bold text-fg" data-testid="max-scan-distance">
              {guidance.tooSmall ? 'Too small to print reliably' : formatDistanceForUnit(guidance.distanceCm, unitSystem)}
            </p>
            <p className="mt-2 text-sm text-fg-soft">
              At {formatWidthForUnit(availableWidthCm, unitSystem)} wide (white margin included), this content makes a version {measured.version}{' '}
              code, {measured.moduleCount} squares across, so each square prints {guidance.moduleMm.toFixed(2)} mm wide.
            </p>
            {guidance.tooSmall && (
              <p className="mt-2 text-sm text-warning" data-testid="reverse-too-small">
                Squares smaller than {MIN_MODULE_MM} mm blur together on most printers. Increase the width to at least{' '}
                {formatWidthForUnit(guidance.minWidthCm, unitSystem)}, or shorten what the code holds.
              </p>
            )}
          </>
        );
      }

      const width = widthForDistance(distanceCm, measured.moduleCount, level);
      const guidance = getPrintGuidance(width, measured.moduleCount, level);
      const limitedByPrint = guidance.moduleMm <= MIN_MODULE_MM + 1e-9;
      return (
        <>
          <p className="text-3xl font-bold text-fg" data-testid="recommended-width">
            {formatWidthForUnit(width, unitSystem)}
          </p>
          <p className="mt-2 text-sm text-fg-soft">
            That is the whole printed square, white margin included, for a phone {formatDistanceForUnit(distanceCm, unitSystem)} away. This
            content makes a version {measured.version} code, {measured.moduleCount} squares across, so each square prints{' '}
            {guidance.moduleMm.toFixed(2)} mm wide.
          </p>
          {limitedByPrint && (
            <p className="mt-2 text-sm text-fg-soft">
              At this distance the size is set by the printer, not the camera: squares smaller than {MIN_MODULE_MM} mm blur together on most
              printers.
            </p>
          )}
        </>
      );
    }
  }
}
