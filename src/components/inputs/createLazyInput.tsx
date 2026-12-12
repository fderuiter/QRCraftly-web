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

import React, { createElement, Suspense, useEffect, useState, type ComponentType } from 'react';
import { Skeleton } from '../ui/Skeleton';
import { CONTAINER_SPACING_CLASSES } from '../ui/styles';

/**
 * Builds a dimension-matched skeleton placeholder from a list of Tailwind size classes.
 * @param classes - Class names applied to each Skeleton block in order.
 * @returns A placeholder component rendered during prerendering and chunk loading.
 */
export function createSkeletonPlaceholder(classes: readonly string[]): ComponentType {
  const Placeholder: ComponentType = () => (
    <div className={CONTAINER_SPACING_CLASSES}>
      {classes.map((className, index) => (
        <Skeleton key={index} className={className} />
      ))}
    </div>
  );
  return Placeholder;
}

/**
 * Wraps a lazily loaded input form in a client-mounted Suspense boundary so it stays out
 * of every other page's first load and renders a dimension-matched placeholder during
 * prerendering and hydration.
 * @param loader - Dynamic import returning a module whose default export is the input form.
 * @param Placeholder - Component rendered on the server, during hydration, and while the chunk loads.
 * @param displayName - Optional React display name for DevTools and test snapshots.
 * @returns A client-mounted lazy wrapper component with the same props as the loaded form.
 */
export function createLazyInput<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
  Placeholder: ComponentType,
  displayName?: string
): React.FC<P> {
  const LazyComponent = React.lazy(loader);

  const LazyInput: React.FC<P> = (props) => {
    const [isMounted, setIsMounted] = useState(false);
    useEffect(() => {
      setIsMounted(true);
    }, []);

    if (!isMounted) return <Placeholder />;
    return (
      <Suspense fallback={<Placeholder />}>
        {createElement(LazyComponent, props)}
      </Suspense>
    );
  };

  if (displayName) {
    LazyInput.displayName = displayName;
  }

  return LazyInput;
}
