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


import React, { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Dices, Redo2, RotateCcw, Undo2 } from 'lucide-react';
import type { QRConfig } from '@/packages/core/types';
import { PATTERNS, PRESET_COLORS, buildPresetColorPatch } from '../constants';
import type { LandingPrimaryAction } from '../data/landingPages';
import { useOptionalQRStore, useOptionalQRStoreSelector } from '../context/QRContext';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { useUndoToast } from '../hooks/useUndoToast';
import { isStyleAtBaseline, resetStylePatch } from '../utils/styleFields';
import { surpriseStyle, type StyleChoice } from '../utils/styleGallery';
import { PatternControls } from './style-controls/PatternControls';
import { ColorControls } from './style-controls/ColorControls';
import { Accordion, AccordionItem } from './ui/Accordion';
import { Button } from './ui/Button';
import { Skeleton } from './ui/Skeleton';
import { ToggleSwitch } from './ui/ToggleSwitch';
import { Tooltip } from './ui/Tooltip';

// Live QR thumbnails draw the person's QR code for every pattern and preset, so they load only
// when the person toggles them on inside Pattern & Colors.
const LiveStyleThumbnails = lazy(() => import('./style-controls/LiveStyleThumbnails'));

// No landing page opens Layout, Border & Frame, so its three panels load once it is first opened
// and stay out of every page's first load (#1465).
const LayoutControls = lazy(() => import('./style-controls/LayoutControls').then((module) => ({ default: module.LayoutControls })));
const BorderControls = lazy(() => import('./style-controls/BorderControls').then((module) => ({ default: module.BorderControls })));
const FrameControls = lazy(() => import('./style-controls/FrameControls').then((module) => ({ default: module.FrameControls })));

// Logo and Mosaic Image each load lazily when their respective section opens or is requested by a
// landing preset, keeping both out of every page's first load (#1554).
const LogoControls = lazy(() => import('./style-controls/LogoControls').then((module) => ({ default: module.LogoControls })));
const MosaicControls = lazy(() => import('./style-controls/MosaicControls').then((module) => ({ default: module.MosaicControls })));

// Brand Templates starts closed on every page, so its gallery loads when the section is first opened.
const BrandTemplateGallery = lazy(() => import('./style-controls/BrandTemplateGallery').then((module) => ({ default: module.BrandTemplateGallery })));

// Advanced Mode starts closed on every page, so its controls load when the section is first opened.
const AdvancedControls = lazy(() => import('./style-controls/AdvancedControls').then((module) => ({ default: module.AdvancedControls })));

/**
 * Appearance sections the person has expanded or collapsed during this visit. Held in memory
 * only (never persisted), so the open sections survive switching QR type without a reload.
 */
const sectionOpenState = new Map<string, boolean>([
  ['Brand Templates', false],
  ['Pattern & Colors', true]
]);

/**
 * Appearance sections a landing page asks to start expanded (for example Logo on the logo
 * page or Mosaic Image on the mosaic page). A section the person already opened or closed this
 * visit keeps that choice.
 */
export const PresetOpenSections = createContext<readonly string[]>([]);

/**
 * The call to action a landing page shows above its controls, or null. Clicking it opens the
 * section and triggers its file input or focuses its control.
 */
export const PresetPrimaryAction = createContext<LandingPrimaryAction | null>(null);

/**
 * Remembers a section's expanded state for the rest of the visit.
 * @param title - Section title.
 * @returns Toggle handler for the section.
 */
const rememberSection = (title: string) => (open: boolean) => {
  sectionOpenState.set(title, open);
};

const choiceOf = (config: QRConfig): StyleChoice => ({
  style: config.style,
  fgColor: config.fgColor,
  bgColor: config.bgColor,
  eyeColor: config.eyeColor,
  eyeFrameColor: config.eyeFrameColor,
  eyeBallColor: config.eyeBallColor,
  isCustomEyeColor: config.isCustomEyeColor,
  gradientType: config.gradientType,
  gradientColorStops: config.gradientColorStops,
});

/**
 * Props for the StyleControls component.
 */
interface StyleControlsProps {
  /** The current QR code configuration. */
  config: QRConfig;
  /** Callback to update the configuration. */
  onChange: (updates: Partial<QRConfig>) => void;
}

/**
 * A component providing UI controls for styling the QR code.
 * Allows users to change patterns, colors, logos, mosaic images, layouts, borders, and frames.
 * Also checks and warns about low contrast ratios.
 * @param props - The component props.
 * @param props.config - The current configuration.
 * @param props.onChange - Callback to update configuration.
 * @returns The StyleControls component.
 */
const StyleControls: React.FC<StyleControlsProps> = ({ config, onChange }) => {
  const store = useOptionalQRStore();
  const canUndo = useOptionalQRStoreSelector((s) => s.canUndo) ?? false;
  const canRedo = useOptionalQRStoreSelector((s) => s.canRedo) ?? false;
  const notifyUndo = useUndoToast();
  const isAtBaseline = isStyleAtBaseline(config);
  const presetOpen = useContext(PresetOpenSections);
  const primaryAction = useContext(PresetPrimaryAction);
  const reduceMotion = usePrefersReducedMotion();

  const [showLiveThumbnails, setShowLiveThumbnails] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  // While a tile is hover-previewed, keep the underlying committed style so checked state and thumbnails stay stable.
  const [baseChoice, setBaseChoice] = useState<StyleChoice | null>(null);
  const committedConfig = useMemo<QRConfig>(() => (baseChoice ? { ...config, ...baseChoice } : config), [config, baseChoice]);

  const [templatesOpened, setTemplatesOpened] = useState(sectionOpenState.get('Brand Templates') ?? false);
  const layoutOpenAtStart = sectionOpenState.get('Layout, Border & Frame') ?? presetOpen.includes('Layout, Border & Frame');
  const [layoutOpened, setLayoutOpened] = useState(layoutOpenAtStart);
  const logoOpenAtStart = sectionOpenState.get('Logo') ?? presetOpen.includes('Logo');
  const [logoOpened, setLogoOpened] = useState(logoOpenAtStart);
  const mosaicOpenAtStart = sectionOpenState.get('Mosaic Image') ?? presetOpen.includes('Mosaic Image');
  const [mosaicOpened, setMosaicOpened] = useState(mosaicOpenAtStart);
  const advancedOpenAtStart = presetOpen.includes('Advanced Mode');
  const [advancedOpened, setAdvancedOpened] = useState(advancedOpenAtStart);
  const containerRef = useRef<HTMLDivElement>(null);
  // Each press of the call to action counts up, so the section reopens even after the person closed it.
  const [openRequest, setOpenRequest] = useState<{ section: string; count: number; triggeredInput: boolean } | null>(null);
  const requestFor = (title: string) => (openRequest?.section === title ? openRequest.count : undefined);

  const handleThumbnails = useCallback((updates: Record<string, string>) => {
    setThumbnails((prev) => ({ ...prev, ...updates }));
  }, []);

  const endPreview = useCallback(() => {
    store?.preview(null);
    setBaseChoice(null);
  }, [store]);

  useEffect(() => () => store?.preview(null), [store]);

  const handleStyleChange = useCallback(
    (updates: Partial<QRConfig>) => {
      endPreview();
      onChange(updates);
    },
    [endPreview, onChange]
  );

  const handleTilePointerOver = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!store || event.pointerType !== 'mouse') return;
    if (!(event.target instanceof Element)) return;
    const choiceId = event.target.closest('[role="radio"]')?.querySelector('[data-choice]')?.getAttribute('data-choice');
    if (!choiceId) {
      endPreview();
      return;
    }
    if (choiceId.startsWith('pattern:')) {
      const patternId = choiceId.slice('pattern:'.length);
      const pattern = PATTERNS.find((p) => p.id === patternId);
      if (!pattern) {
        endPreview();
        return;
      }
      setBaseChoice((current) => current ?? choiceOf(config));
      store.preview({ style: pattern.id });
      return;
    }
    if (choiceId.startsWith('color:')) {
      const presetLabel = choiceId.slice('color:'.length);
      const preset = PRESET_COLORS.find((c) => c.label === presetLabel);
      if (!preset) {
        endPreview();
        return;
      }
      setBaseChoice((current) => current ?? choiceOf(config));
      store.preview(buildPresetColorPatch(preset, committedConfig));
    }
  };

  const handleSurpriseMe = () => {
    endPreview();
    onChange(surpriseStyle(Math.random, choiceOf(config)));
    notifyUndo('New style applied');
  };

  const handleResetStyle = () => {
    if (isAtBaseline) return;
    endPreview();
    onChange(resetStylePatch());
    notifyUndo('Style reset');
  };

  const handlePrimaryActionClick = () => {
    if (!primaryAction) return;
    // Trigger hidden file inputs synchronously inside the click handler so browsers keep user activation
    // and open the native file dialog on the first click without scrolling Live Preview off-screen.
    let triggeredInput = false;
    if (primaryAction.triggerInputId) {
      const fileInput = document.getElementById(primaryAction.triggerInputId);
      if (fileInput instanceof HTMLInputElement) {
        fileInput.click();
        triggeredInput = true;
      }
    }
    setOpenRequest((prev) => ({
      section: primaryAction.section,
      count: (prev?.count ?? 0) + 1,
      triggeredInput,
    }));
  };

  // Runs after the section has opened (its request renders first), so the control is visible.
  // When a primary action already triggered a file input synchronously, skip scrolling so Live Preview
  // stays visible at the top of the workspace. If a lazy panel is still resolving, observe until it mounts.
  useEffect(() => {
    if (!openRequest || !primaryAction) return;
    if (openRequest.triggeredInput) return;
    const shouldScroll = !primaryAction.triggerInputId;
    const focusTarget = () => {
      const target = document.getElementById(primaryAction.focusId);
      if (!target || target.closest('[hidden]')) return false;
      if (shouldScroll) {
        target.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      }
      target.focus({ preventScroll: true });
      return true;
    };
    if (focusTarget()) return;
    const root = containerRef.current ?? document.body;
    const observer = new MutationObserver(() => {
      if (focusTarget()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [openRequest, primaryAction, reduceMotion]);

  return (
    <div ref={containerRef}>
      <Accordion>
      <div
        role="group"
        aria-label="Appearance actions"
        className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-raised px-3 py-2"
      >
        <div className="flex items-center gap-1">
          <Tooltip content="Undo">
            <Button
              variant="ghost"
              iconOnly
              size="sm"
              aria-label="Undo style change"
              disabled={!canUndo}
              onClick={() => void store?.undo()}
            >
              <Undo2 className="size-4" aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content="Redo">
            <Button
              variant="ghost"
              iconOnly
              size="sm"
              aria-label="Redo style change"
              disabled={!canRedo}
              onClick={() => void store?.redo()}
            >
              <Redo2 className="size-4" aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <Tooltip content="Restore default appearance">
          <Button
            variant="outline"
            size="sm"
            disabled={isAtBaseline}
            onClick={handleResetStyle}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            Reset style
          </Button>
        </Tooltip>
      </div>

      {primaryAction && (
        <div className="mb-4">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={handlePrimaryActionClick}
          >
            {primaryAction.label}
          </Button>
        </div>
      )}

      {/* 1. Brand Templates */}
      <AccordionItem
        title="Brand Templates"
        headingLevel={3}
        defaultOpen={sectionOpenState.get('Brand Templates') ?? presetOpen.includes('Brand Templates')}
        onOpenChange={(open) => {
          rememberSection('Brand Templates')(open);
          if (open) setTemplatesOpened(true);
        }}
        openRequest={requestFor('Brand Templates')}
      >
        <div className="pt-1">
          {templatesOpened && (
            <Suspense fallback={<Skeleton className="h-40 w-full" />}>
              <BrandTemplateGallery config={config} onChange={onChange} />
            </Suspense>
          )}
        </div>
      </AccordionItem>

      {/* 2. Pattern & Colors: expanded by default, with unified Surprise me, hover preview, and optional live QR thumbnails. */}
      <AccordionItem
        title="Pattern & Colors"
        headingLevel={3}
        defaultOpen={sectionOpenState.get('Pattern & Colors') ?? presetOpen.includes('Pattern & Colors')}
        onOpenChange={rememberSection('Pattern & Colors')}
        openRequest={requestFor('Pattern & Colors')}
      >
        <div className="space-y-6 pt-1" onPointerOver={handleTilePointerOver} onPointerLeave={endPreview}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" size="sm" onClick={handleSurpriseMe}>
              <Dices className="size-4" aria-hidden="true" />
              Surprise me
            </Button>
            <ToggleSwitch
              id="live-style-thumbnails"
              label="Live QR thumbnails"
              checked={showLiveThumbnails}
              onChange={setShowLiveThumbnails}
              labelClassName="text-xs font-medium text-fg-muted"
            />
          </div>

          <PatternControls
            config={config}
            onChange={handleStyleChange}
            selectedStyle={committedConfig.style}
            showLiveThumbnails={showLiveThumbnails}
            thumbnails={thumbnails}
          />

          <div className="border-t border-line pt-5">
            <ColorControls
              config={config}
              onChange={handleStyleChange}
              displayConfig={committedConfig}
              showLiveThumbnails={showLiveThumbnails}
              thumbnails={thumbnails}
            />
          </div>

          {showLiveThumbnails && (
            <Suspense fallback={<Skeleton className="h-10 w-full" />}>
              <LiveStyleThumbnails config={committedConfig} onThumbnails={handleThumbnails} />
            </Suspense>
          )}
        </div>
      </AccordionItem>

      {/* 3. Logo */}
      <AccordionItem
        title="Logo"
        headingLevel={3}
        defaultOpen={logoOpenAtStart}
        onOpenChange={(open) => {
          rememberSection('Logo')(open);
          if (open) setLogoOpened(true);
        }}
        openRequest={requestFor('Logo')}
      >
        {logoOpened && (
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <div className="pt-1">
              <LogoControls config={config} onChange={onChange} />
            </div>
          </Suspense>
        )}
      </AccordionItem>

      {/* 4. Mosaic Image */}
      <AccordionItem
        title="Mosaic Image"
        headingLevel={3}
        defaultOpen={mosaicOpenAtStart}
        onOpenChange={(open) => {
          rememberSection('Mosaic Image')(open);
          if (open) setMosaicOpened(true);
        }}
        openRequest={requestFor('Mosaic Image')}
      >
        {mosaicOpened && (
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <div className="pt-1">
              <MosaicControls config={config} onChange={onChange} />
            </div>
          </Suspense>
        )}
      </AccordionItem>

      {/* 5. Layout, Border & Frame */}
      <AccordionItem
        title="Layout, Border & Frame"
        headingLevel={3}
        defaultOpen={layoutOpenAtStart}
        onOpenChange={(open) => {
          rememberSection('Layout, Border & Frame')(open);
          if (open) setLayoutOpened(true);
        }}
        openRequest={requestFor('Layout, Border & Frame')}
      >
        {layoutOpened && (
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <div className="space-y-6 pt-1">
              <LayoutControls config={config} onChange={onChange} />
              <div className="border-t border-line pt-5">
                <BorderControls config={config} onChange={onChange} />
              </div>
              <div className="border-t border-line pt-5">
                <FrameControls config={config} onChange={onChange} />
              </div>
            </div>
          </Suspense>
        )}
      </AccordionItem>

      {/* 6. Advanced Mode (error correction, quiet zone margin) */}
      <AccordionItem
        title="Advanced Mode"
        headingLevel={3}
        panelId="advanced-settings-panel"
        defaultOpen={advancedOpenAtStart}
        onOpenChange={(open) => {
          if (open) setAdvancedOpened(true);
        }}
        openRequest={requestFor('Advanced Mode')}
      >
        {advancedOpened && (
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <AdvancedControls config={config} onChange={onChange} />
          </Suspense>
        )}
      </AccordionItem>
      </Accordion>
    </div>
  );
};

/**
 * Comparison function for React.memo.
 * Returns true if the next props are equivalent to the previous props (skipping re-render).
 * It ignores changes to 'value' and 'type' as they don't affect visual style controls.
 */
function arePropsEqual(prev: StyleControlsProps, next: StyleControlsProps) {
  // If the onChange handler changed, we must re-render
  if (prev.onChange !== next.onChange) return false;

  // Check referential equality first
  if (prev.config === next.config) return true;

  // Compare all config properties except 'value' and 'type'
  const prevEntries: Record<string, unknown> = { ...prev.config };
  const nextEntries: Record<string, unknown> = { ...next.config };
  const keys = new Set([...Object.keys(prevEntries), ...Object.keys(nextEntries)]);

  for (const key of keys) {
    // Skip content-related properties
    if (key === 'value' || key === 'type') continue;

    // If any style property differs, re-render
    if (prevEntries[key] !== nextEntries[key]) {
      return false;
    }
  }

  return true;
}

export default React.memo(StyleControls, arePropsEqual);
