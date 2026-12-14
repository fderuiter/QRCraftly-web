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


import React, { createContext, lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Redo2, RotateCcw, Undo2 } from 'lucide-react';
import type { QRConfig } from '@/packages/core/types';
import type { LandingPrimaryAction } from '../data/landingPages';
import { useOptionalQRStore, useOptionalQRStoreSelector } from '../context/QRContext';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { useUndoToast } from '../hooks/useUndoToast';
import { isStyleAtBaseline, resetStylePatch } from '../utils/styleFields';
import { PatternControls } from './style-controls/PatternControls';
import { ColorControls } from './style-controls/ColorControls';
import { AdvancedControls } from './style-controls/AdvancedControls';
import { Accordion, AccordionItem } from './ui/Accordion';
import { Button } from './ui/Button';
import { Skeleton } from './ui/Skeleton';
import { Tooltip } from './ui/Tooltip';

// The gallery draws a thumbnail of the person's QR for every look, so it loads (and draws)
// only once its section is first opened.
const StyleGallery = lazy(() => import('./style-controls/StyleGallery'));

// No landing page opens Layout & Border, so its three panels load once it is first opened and stay
// out of every page's first load (#1465).
const LayoutControls = lazy(() => import('./style-controls/LayoutControls').then((module) => ({ default: module.LayoutControls })));
const BorderControls = lazy(() => import('./style-controls/BorderControls').then((module) => ({ default: module.BorderControls })));
const FrameControls = lazy(() => import('./style-controls/FrameControls').then((module) => ({ default: module.FrameControls })));

// The logo panel carries the preset marks' markup and MosaicControls, so both load with the Logo
// section rather than with every page (#1554).
const LogoControls = lazy(() => import('./style-controls/LogoControls').then((module) => ({ default: module.LogoControls })));
const MosaicControls = lazy(() => import('./style-controls/MosaicControls').then((module) => ({ default: module.MosaicControls })));

// Templates starts closed on every page, so its gallery loads when the section is first opened.
const BrandTemplateGallery = lazy(() => import('./style-controls/BrandTemplateGallery').then((module) => ({ default: module.BrandTemplateGallery })));

/**
 * Appearance sections the person has expanded or collapsed during this visit. Held in memory
 * only (never persisted), so the open sections survive switching QR type without a reload.
 */
const sectionOpenState = new Map<string, boolean>([
  ['Templates', false],
  ['Pattern & Colors', true]
]);

/**
 * Appearance sections a landing page asks to start expanded (for example Logo on the logo
 * page). A section the person already opened or closed this visit keeps that choice.
 */
export const PresetOpenSections = createContext<readonly string[]>([]);

/**
 * The call to action a landing page shows above its controls, or null. Clicking it opens the
 * section, scrolls to the control and focuses it.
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
 * Allows users to change patterns, colors, and upload logos.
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
  const [galleryOpened, setGalleryOpened] = useState(false);
  const [templatesOpened, setTemplatesOpened] = useState(sectionOpenState.get('Templates') ?? false);
  const layoutOpenAtStart = sectionOpenState.get('Layout & Border') ?? presetOpen.includes('Layout & Border');
  const [layoutOpened, setLayoutOpened] = useState(layoutOpenAtStart);
  const logoOpenAtStart = sectionOpenState.get('Logo') ?? presetOpen.includes('Logo');
  const [logoOpened, setLogoOpened] = useState(logoOpenAtStart);
  const containerRef = useRef<HTMLDivElement>(null);
  // Each press of the call to action counts up, so the section reopens even after the person closed it.
  const [openRequest, setOpenRequest] = useState<{ section: string; count: number } | null>(null);
  const requestFor = (title: string) => (openRequest?.section === title ? openRequest.count : undefined);

  const handleResetStyle = () => {
    if (isAtBaseline) return;
    onChange(resetStylePatch());
    notifyUndo('Style reset');
  };

  // Runs after the section has opened (its request renders first), so the control is visible.
  // If the target lives inside a lazy panel that is still resolving (e.g. MosaicControls),
  // observe the container until the element mounts and then scroll and focus it.
  useEffect(() => {
    if (!openRequest || !primaryAction) return;
    const focusTarget = () => {
      const target = document.getElementById(primaryAction.focusId);
      if (!target || target.closest('[hidden]')) return false;
      target.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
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
            onClick={() =>
              setOpenRequest((prev) => ({ section: primaryAction.section, count: (prev?.count ?? 0) + 1 }))
            }
          >
            {primaryAction.label}
          </Button>
        </div>
      )}

      {/* Brand Template Gallery */}
      <AccordionItem
        title="Templates"
        headingLevel={3}
        defaultOpen={sectionOpenState.get('Templates') ?? false}
        onOpenChange={(open) => {
          rememberSection('Templates')(open);
          if (open) setTemplatesOpened(true);
        }}
        openRequest={requestFor('Templates')}
      >
        <div className="pt-1">
          {templatesOpened && (
            <Suspense fallback={<Skeleton className="h-40 w-full" />}>
              <BrandTemplateGallery config={config} onChange={onChange} />
            </Suspense>
          )}
        </div>
      </AccordionItem>

      {/* Live gallery: pattern and colour looks on the person's own QR code, loaded when first opened. */}
      <AccordionItem title="Style Gallery" headingLevel={3} defaultOpen={false} onOpenChange={(open) => open && setGalleryOpened(true)}>
        <div className="pt-1">
          {galleryOpened && (
            <Suspense fallback={<Skeleton className="h-40 w-full" />}>
              <StyleGallery config={config} onChange={onChange} />
            </Suspense>
          )}
        </div>
      </AccordionItem>

      {/* Primary appearance controls: expanded by default. */}
      <AccordionItem title="Pattern & Colors" headingLevel={3} defaultOpen={sectionOpenState.get('Pattern & Colors') ?? presetOpen.includes('Pattern & Colors')} onOpenChange={rememberSection('Pattern & Colors')} openRequest={requestFor('Pattern & Colors')}>
        <div className="space-y-6 pt-1">
          <PatternControls config={config} onChange={onChange} />
          <div className="border-t border-line pt-5">
            <ColorControls config={config} onChange={onChange} />
          </div>
        </div>
      </AccordionItem>

      {/* Export layout (social media templates) and border */}
      <AccordionItem
        title="Layout & Border"
        headingLevel={3}
        defaultOpen={layoutOpenAtStart}
        onOpenChange={(open) => {
          rememberSection('Layout & Border')(open);
          if (open) setLayoutOpened(true);
        }}
        openRequest={requestFor('Layout & Border')}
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
              <div className="border-t border-line pt-5">
                <MosaicControls config={config} onChange={onChange} />
              </div>
            </div>
          </Suspense>
        )}
      </AccordionItem>

      {/* Advanced Mode (error correction, maze overlay) */}
      <AdvancedControls config={config} onChange={onChange} />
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
