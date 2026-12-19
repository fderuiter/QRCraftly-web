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

import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PageContent } from '@/data/pageProseBuilder';
import { trustedBuildHtml } from '@/packages/core/security';

/** Supported semantic wrapper element tags for {@link PrerenderedContentSlot}. */
export type PrerenderedSlotTag = 'div' | 'ul' | 'section';

/** Props for {@link PrerenderedContentSlot}. */
export interface PrerenderedContentSlotProps {
  /** Stable DOM id used to locate the prerendered element during initial client hydration. */
  id: string;
  /** Registry key of the current route (`index`, `wifi-qr-code`, `guides/foo`, etc.). */
  routeId: string;
  /** Wrapper element tag (defaults to `'div'`). */
  as?: PrerenderedSlotTag;
  /** Optional CSS class names for the wrapper element. */
  className?: string;
  /** Optional `aria-labelledby` attribute for landmark/section wrappers. */
  ariaLabelledBy?: string;
  /** Full prose when available synchronously (during SSR or in unit tests); null on the client. */
  serverContent: PageContent | null;
  /** Renders the static prose tree from a full {@link PageContent} object (SSR or lazy SPA load). */
  render: (content: PageContent) => ReactNode;
  /**
   * Optional click handler attached ONLY while preserving prerendered SSR DOM (never during live
   * React rendering), used to delegate interactions like copy buttons or FAQ disclosures.
   */
  onPreservedClick?: (event: MouseEvent, root: HTMLElement) => void;
  /**
   * Optional mount/cleanup hook attached ONLY while preserving prerendered SSR DOM (for example
   * hash-based disclosure opening).
   */
  onPreservedMount?: (root: HTMLElement) => (() => void) | void;
  /** Called after lazy SPA prose finishes loading and renders into the DOM. */
  onLazyContentReady?: () => void;
}

/**
 * Reads the prerendered inner HTML of `id` when it was rendered by SSR for the exact `routeId`.
 * Never reads user input or external markup; only preserves build-time SSR HTML already in the
 * document so React hydration skips re-parsing static prose.
 * @param id - DOM element id of the slot.
 * @param routeId - Expected route registry key stored in `data-prerendered-route`.
 * @returns The prerendered inner HTML string, or null when absent or from another route.
 */
function readPrerenderedHtml(id: string, routeId: string): string | null {
  if (typeof document === 'undefined') return null;
  const element = document.getElementById(id);
  if (!element || element.getAttribute('data-prerendered-route') !== routeId) {
    return null;
  }
  return element.innerHTML;
}

/**
 * Single audited boundary for preserving build-time SSR static prose across React 19 hydration
 * without serializing that prose into `vike_pageContext`, while seamlessly falling back to a
 * Vite code-split lazy per-route prose module during client-side SPA navigation.
 *
 * Registered in `tests/xss_sink_inventory.test.ts` and `docs/SECURITY.md`.
 * @param props - Component props.
 * @returns The semantic wrapper holding SSR, preserved, or lazily loaded prose.
 */
export function PrerenderedContentSlot({
  id,
  routeId,
  as: Tag = 'div',
  className,
  ariaLabelledBy,
  serverContent,
  render,
  onPreservedClick,
  onPreservedMount,
  onLazyContentReady,
}: PrerenderedContentSlotProps) {
  const [preservedHtml] = useState<string | null>(() => (serverContent ? null : readPrerenderedHtml(id, routeId)));
  const [lazyContent, setLazyContent] = useState<PageContent | null>(null);
  const onPreservedClickRef = useRef(onPreservedClick);
  const onPreservedMountRef = useRef(onPreservedMount);
  const onLazyContentReadyRef = useRef(onLazyContentReady);

  useEffect(() => {
    onPreservedClickRef.current = onPreservedClick;
    onPreservedMountRef.current = onPreservedMount;
    onLazyContentReadyRef.current = onLazyContentReady;
  });

  const activeContent = serverContent ?? lazyContent;
  const isPreserved = activeContent === null && preservedHtml !== null;

  // Client-side SPA navigation fallback: when neither SSR content nor matching prerendered DOM
  // exists for `routeId`, load this route's code-split prose chunk on demand.
  useEffect(() => {
    if (serverContent !== null || preservedHtml !== null) return;
    let active = true;
    void import('virtual:page-prose-loader')
      .then(({ loadPageProse }) => loadPageProse(routeId))
      .then((loaded) => {
        if (!active || !loaded) return;
        setLazyContent(loaded);
      });
    return () => {
      active = false;
    };
  }, [routeId, serverContent, preservedHtml]);

  useEffect(() => {
    if (lazyContent !== null) {
      onLazyContentReadyRef.current?.();
    }
  }, [lazyContent]);

  // Attach delegated interactive handlers only while preserved SSR HTML is mounted.
  useEffect(() => {
    if (!isPreserved) return;
    const root = document.getElementById(id);
    if (!root) return;

    const handleClick = (event: MouseEvent) => {
      onPreservedClickRef.current?.(event, root);
    };
    root.addEventListener('click', handleClick);
    const cleanupMount = onPreservedMountRef.current?.(root);
    return () => {
      root.removeEventListener('click', handleClick);
      if (typeof cleanupMount === 'function') cleanupMount();
    };
  }, [id, isPreserved]);

  if (activeContent !== null) {
    return (
      <Tag id={id} data-prerendered-route={routeId} className={className} aria-labelledby={ariaLabelledBy}>
        {render(activeContent)}
      </Tag>
    );
  }

  if (preservedHtml !== null) {
    return createElement(Tag, {
      id,
      'data-prerendered-route': routeId,
      className,
      'aria-labelledby': ariaLabelledBy,
      dangerouslySetInnerHTML: { __html: trustedBuildHtml(preservedHtml) },
    });
  }

  // Brief placeholder while the lazy per-route prose chunk loads during SPA navigation.
  return <Tag id={id} data-prerendered-route={routeId} className={className} aria-labelledby={ariaLabelledBy} />;
}
