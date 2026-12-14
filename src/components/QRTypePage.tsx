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

import React, { useMemo, type ComponentType } from 'react';
import QRTool from '@/components/QRTool';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRType, type QRConfig } from '@/packages/core/types';
import type { SocialPlatform } from '@/packages/qr-payload/core';
import type { InputProps } from '@/components/inputs/InputRegistry';
import { registerInputRuntime, type AnyInputRuntime } from '@/components/inputs/inputRuntimes';
import {
  PresetInputComponent,
  PresetSocialPlatform,
  type EagerInputOverride,
} from '@/components/inputs/useInputLogic';
import { PresetOpenSections, PresetPrimaryAction } from '@/components/StyleControls';
import type { LandingPrimaryAction } from '@/data/landingPages';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import type { ToolCopy } from '@/data/copy/types';

/** Union of all valid QR input form components, used when forwarding from a dynamic `QRType`. */
export type AnyInputComponent = { [K in QRType]: ComponentType<InputProps<K>> }[QRType];

interface QRTypePageProps<K extends QRType = QRType> {
  /** The QR code type to pre-select. */
  type: K;
  /** Eagerly imported input form for this landing page's own type, prerendered in static HTML. */
  inputComponent?: [QRType] extends [K] ? AnyInputComponent : ComponentType<InputProps<K>>;
  /** Eagerly imported payload contract and form validator registered before first render. */
  inputRuntime?: AnyInputRuntime;
  /** Social platform to pre-select when opening the Social generator. */
  socialPlatform?: SocialPlatform;
  /** The title to display in the QRTool header. */
  title: string;
  /** The tool ID for loading content. */
  toolId: string;
  /** The page's how-to steps and FAQs, which its content section shows. */
  copy?: ToolCopy;
  /** Settings a landing page asks for; they win over appearance kept from earlier routes. */
  presetConfig?: Partial<QRConfig>;
  /** Appearance sections that start expanded. */
  openSections?: readonly string[];
  /** Optional call to action above the controls. */
  primaryAction?: LandingPrimaryAction;
}

/** Copy used when a page has none of its own. */
const NO_COPY: ToolCopy = {};

/** Appearance sections that start expanded when a page asks for none. */
const NO_SECTIONS: readonly string[] = [];

/**
 * A reusable page component for specific QR code type landing pages.
 * It sets up the QRTool with the correct type. Head renders the page's structured data.
 */
export function QRTypePage<K extends QRType = QRType>({
  type,
  inputComponent,
  inputRuntime,
  socialPlatform,
  title,
  toolId,
  copy,
  presetConfig,
  openSections = NO_SECTIONS,
  primaryAction,
}: QRTypePageProps<K>): React.ReactElement {
  // Register the route's own payload contract and form validator synchronously before first
  // render so SSR, first-keystroke validation, and QRCanvas never wait on a dynamic import.
  if (inputRuntime) {
    registerInputRuntime(inputRuntime);
  }

  // Only the link generator starts with an example link; every other type starts empty, so its
  // preview shows the type's sample with exports off until something is typed (#1272).
  const config = {
    ...DEFAULT_CONFIG,
    type,
    value: type === QRType.URL ? DEFAULT_CONFIG.value : '',
  };

  const eagerInput = useMemo<EagerInputOverride | null>(
    () => (inputComponent || inputRuntime ? { type, Component: inputComponent, runtime: inputRuntime } : null),
    [type, inputComponent, inputRuntime],
  );

  return (
    <PageCopyContext.Provider value={copy ?? NO_COPY}>
      <PresetInputComponent.Provider value={eagerInput}>
        <PresetSocialPlatform.Provider value={socialPlatform ?? null}>
          <PresetOpenSections.Provider value={openSections}>
            <PresetPrimaryAction.Provider value={primaryAction ?? null}>
              <QRTool initialConfig={config} presetConfig={presetConfig} title={title} toolId={toolId} />
            </PresetPrimaryAction.Provider>
          </PresetOpenSections.Provider>
        </PresetSocialPlatform.Provider>
      </PresetInputComponent.Provider>
    </PageCopyContext.Provider>
  );
}
