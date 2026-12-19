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

import { QRTypePage, type AnyInputComponent } from '@/components/QRTypePage';
import type { AnyInputRuntime } from '@/components/inputs/inputRuntimes';
import type { QRType } from '@/packages/core/types';
import { LANDING_PRESETS } from '@/data/landingPages';
import { hasFullPageContent, usePageContent } from '@/data/PageContentContext';

interface LandingPageProps {
  /** Registry id and route of the page (a key of `LANDING_PRESETS`). */
  id: string;
  /** Eagerly imported input form for this landing page's own type, prerendered in static HTML. */
  inputComponent?: AnyInputComponent;
  /** Eagerly imported payload contract and form validator registered before first render. */
  inputRuntime?: AnyInputRuntime;
}

/**
 * A landing page that opens the generator with presets for one job (#1035, #1037), such as the
 * logo panel open with high error correction. Its copy comes from the page's content (`+data`),
 * and Head renders its share image and schema.
 * @param props - The component props.
 * @param props.id - Registry id and route of the page (a key of `LANDING_PRESETS`).
 * @param props.inputComponent - Optional eager input form component for SSR prerendering.
 * @param props.inputRuntime - Optional eager payload contract and validator runtime.
 * @returns The generator page.
 */
export function LandingPage({ id, inputComponent, inputRuntime }: LandingPageProps) {
  const preset = LANDING_PRESETS[id];
  const page = usePageContent();
  const copy = hasFullPageContent(page) ? page.landing : undefined;

  return (
    <QRTypePage<QRType>
      type={preset.type}
      inputComponent={inputComponent}
      inputRuntime={inputRuntime}
      socialPlatform={preset.socialPlatform}
      title={preset.title}
      toolId={id}
      copy={copy}
      presetConfig={preset.presetConfig}
      openSections={preset.openSections}
      primaryAction={preset.primaryAction}
    />
  );
}
