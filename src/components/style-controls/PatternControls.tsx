import React, { Suspense, lazy, useEffect, useState } from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import type { QRConfig, QRStyle } from '@/packages/core/types';
import { PATTERNS } from '../../constants';
import { LOW_RELIABILITY_PATTERNS } from '@/packages/scannability/policy';
import { styleScanTone } from '../../utils/styleGallery';
import { PatternModule } from '../ui/PatternModule';
import { Alert } from '../ui/Alert';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';

// Code-split and drawn after hydration: the eye shape tiles would otherwise add their markup and
// script to every generator page's first load, which sits at the per-page budget.
const EyeShapeControls = lazy(() => import('./EyeShapeControls').then((module) => ({ default: module.EyeShapeControls })));

/** A stand-in the height of the eye shape section, so the panel does not jump when it loads. */
const EyeShapePlaceholder = () => <Skeleton className="mt-5 h-52 w-full" />;

interface PatternControlsProps {
  config: QRConfig;
  onChange: (updates: Partial<QRConfig>) => void;
  /** Committed style shown as checked while another tile is hover-previewed. */
  selectedStyle?: QRStyle;
  /** Whether live QR thumbnails and scan outlook indicators are enabled. */
  showLiveThumbnails?: boolean;
  /** Generated thumbnail SVG data URLs keyed by `pattern:<id>`. */
  thumbnails?: Readonly<Record<string, string>>;
}

export const PatternControls: React.FC<PatternControlsProps> = ({
  config,
  onChange,
  selectedStyle,
  showLiveThumbnails = false,
  thumbnails,
}) => {
  const activeStyle = selectedStyle ?? config.style;
  const isLowReliability = LOW_RELIABILITY_PATTERNS.includes(config.style);
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => {
    setIsMounted(true);
  }, []);

  return (
    <div>
      <h4 className="mb-3 text-sm font-semibold text-fg-soft">Pattern Style</h4>
      
      {isLowReliability && (
        <div className="mb-4" data-testid="pattern-warning-slot">
          <Alert variant="error" title="Scannability Warning" role="note">
            The selected pattern ("{PATTERNS.find(p => p.id === config.style)?.label || ''}") is complex and may reduce scannability on older mobile devices or in poor lighting. Consider testing thoroughly before printing.
          </Alert>
        </div>
      )}

      <SegmentedControl<QRStyle>
        appearance="tiles"
        label="Pattern Style"
        className={showLiveThumbnails ? 'grid-cols-3 text-xs' : 'grid-cols-4'}
        value={activeStyle}
        onChange={(style) => onChange({ style })}
        options={PATTERNS.map((pattern) => {
          const tileId = `pattern:${pattern.id}`;
          const tone = styleScanTone({
            style: pattern.id,
            fgColor: config.fgColor,
            bgColor: config.bgColor,
            eyeColor: config.eyeColor,
          });
          const src = thumbnails?.[tileId];
          return {
            value: pattern.id,
            ariaLabel: showLiveThumbnails
              ? `Select ${pattern.label} pattern, ${tone === 'good' ? 'expected to scan' : 'test before printing'}`
              : `Select ${pattern.label} pattern`,
            label: showLiveThumbnails ? (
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
                  {pattern.label}
                </span>
              </span>
            ) : (
              <span data-choice={tileId} className="flex w-full flex-col items-center gap-1">
                <span className="grid size-8 grid-cols-2 gap-0.5 p-1" aria-hidden="true">
                  {[1, 2, 3, 4].map((i) => (
                    <PatternModule key={i} style={pattern.id} />
                  ))}
                </span>
                <span className="leading-tight">{pattern.label}</span>
              </span>
            ),
          };
        })}
      />

      {isMounted ? (
        <Suspense fallback={<EyeShapePlaceholder />}>
          <EyeShapeControls config={config} onChange={onChange} />
        </Suspense>
      ) : (
        <EyeShapePlaceholder />
      )}
    </div>
  );
};
