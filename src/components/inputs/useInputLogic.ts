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

import { createContext, useCallback, useContext, useState, useRef, useEffect, type ElementType } from "react";
import { type QRConfig, QRType } from "@/packages/core/types";
import type { SocialPlatform } from "@/packages/qr-payload/core";
import { getQRTypeLabel } from "@/data/qrTypeLabels";
import { useToast } from "../ui/Toast";
import { INPUT_REGISTRY, constructInput, hydrateInput, validateInput, type InputDataMap, type InputProps } from "./InputRegistry";
import { getInputRuntime, loadInputRuntime, registerInputRuntime, type AnyInputRuntime } from "./inputRuntimes";
import { usePresetLogoPlacement } from "./usePresetLogoPlacement";
import { getRetainedInputStates, setRetainedInputStates, type InputStates } from "./retainedDrafts";

/** Quiet time in milliseconds that ends a burst of typing; a burst is written when it pauses. */
const COMMIT_DELAY_MS = 100;

/** Social platform a landing page asks the Social generator to start on. */
export const PresetSocialPlatform = createContext<SocialPlatform | null>(null);

/**
 * Eagerly imported input form and/or runtime supplied by a QR type's own landing page so it
 * prerenders in static HTML without a hydration skeleton swap and validates synchronously on
 * first render, while other routes stay lazy.
 */
export interface EagerInputOverride {
  type: QRType;
  Component?: ElementType;
  runtime?: AnyInputRuntime;
}

/** Landing-page override that supplies an eager form component and runtime for its own QR type. */
export const PresetInputComponent = createContext<EagerInputOverride | null>(null);

/** Stores one type's form data, keeping the key and the data's type tied together. */
const withState = <K extends QRType>(states: InputStates, type: K, data: InputDataMap[K]): InputStates => ({ ...states, [type]: data });

/** A type's starting state, honoring a landing page's social platform preset. */
const defaultStateFor = <K extends QRType>(type: K, presetSocialPlatform: SocialPlatform | null): InputDataMap[K] => {
  const presetStates =
    presetSocialPlatform !== null
      ? withState({}, QRType.SOCIAL, { ...INPUT_REGISTRY[QRType.SOCIAL].initialState, platform: presetSocialPlatform })
      : {};
  return presetStates[type] ?? INPUT_REGISTRY[type].initialState;
};

/** A type's form data, or its starting state when the form has not been touched. */
const stateFor = <K extends QRType>(
  states: InputStates,
  type: K,
  presetSocialPlatform: SocialPlatform | null = null,
): InputDataMap[K] => states[type] ?? defaultStateFor(type, presetSocialPlatform);

/**
 * Hook to encapsulate the state management and component selection logic for the InputPanel.
 * It maintains the state for each input type so that data is preserved when switching types.
 * @param config - The current QR configuration.
 * @param onChange - Callback to update the configuration.
 * @param onRefusedChange - Told whether the form now holds a value it refuses to encode. The
 *   config keeps the last accepted content meanwhile, so the preview must not show it (#1279).
 * @returns An object containing the component to render and its props.
 */
export function useInputLogic(
  config: Pick<QRConfig, 'type' | 'value'>,
  onChange: (updates: Partial<QRConfig>) => void,
  onRefusedChange?: (refused: boolean) => void,
): { InputComponent: ElementType; inputProps: InputProps<QRType>; flush: () => void } {
  usePresetLogoPlacement(config.type);
  const presetSocialPlatform = useContext(PresetSocialPlatform);
  const presetInput = useContext(PresetInputComponent);
  if (presetInput?.runtime) {
    registerInputRuntime(presetInput.runtime);
  }
  const [runtimeVersion, setRuntimeVersion] = useState(0);
  const [runtimeLoadAttempt, setRuntimeLoadAttempt] = useState(0);
  const { addToast } = useToast();
  const addToastRef = useRef(addToast);
  useEffect(() => {
    addToastRef.current = addToast;
  }, [addToast]);

  const activeTypeRef = useRef(config.type);
  const commitEpochRef = useRef(0);
  const reportedFailureTypeRef = useRef<QRType | null>(null);
  const onRefusedChangeRef = useRef(onRefusedChange);
  useEffect(() => {
    onRefusedChangeRef.current = onRefusedChange;
  }, [onRefusedChange]);

  const reportRuntimeLoadFailure = useCallback((type: QRType, error: unknown) => {
    console.warn("QR input validator failed to load:", error instanceof Error ? error.name : typeof error);
    // Block preview and exports until the validator loads so stale accepted content is never shown.
    onRefusedChangeRef.current?.(true);
    if (reportedFailureTypeRef.current === type) return;
    reportedFailureTypeRef.current = type;
    addToastRef.current({
      type: "error",
      message: `Could not load the ${getQRTypeLabel(type)} input validator. Check your connection and try again.`,
      action: {
        label: "Retry",
        onClick: () => {
          reportedFailureTypeRef.current = null;
          setRuntimeLoadAttempt((attempt) => attempt + 1);
        },
      },
    });
  }, []);

  // Load the type's co-located payload contract and form validator on demand when switching
  // types or editing a scanned code of another type in place.
  useEffect(() => {
    if (getInputRuntime(config.type)) {
      if (reportedFailureTypeRef.current === config.type) {
        reportedFailureTypeRef.current = null;
      }
      return;
    }
    let active = true;
    void loadInputRuntime(config.type)
      .then((loaded) => {
        if (!active) return;
        if (loaded) {
          reportedFailureTypeRef.current = null;
          setRuntimeVersion((v) => v + 1);
          return;
        }
        reportRuntimeLoadFailure(config.type, new Error("Input runtime unavailable"));
      })
      .catch((error: unknown) => {
        if (!active) return;
        reportRuntimeLoadFailure(config.type, error);
      });
    return () => {
      active = false;
    };
  }, [config.type, runtimeLoadAttempt, reportRuntimeLoadFailure]);
  // Initialize state for all types from registry or volatile retained cache
  const [inputStates, setInputStates] = useState<InputStates>(() => {
    let states: InputStates = {};
    const retainedStates = getRetainedInputStates();
    const retainedSocial = retainedStates[QRType.SOCIAL];
    for (const key of Object.values(QRType)) {
      if (key === QRType.SOCIAL && presetSocialPlatform !== null && retainedSocial?.platform !== presetSocialPlatform) {
        states = withState(states, QRType.SOCIAL, {
          ...INPUT_REGISTRY[QRType.SOCIAL].initialState,
          platform: presetSocialPlatform,
        });
        continue;
      }
      const retained = retainedStates[key];
      if (retained !== undefined) {
        states = withState(states, key, { ...retained });
      } else if (key === config.type && config.value) {
        // Initial config values (e.g. from the URL or defaults) are reflected in the inputs.
        try {
          const hydrated = hydrateInput(key, config.value);
          if (hydrated) states = withState(states, key, hydrated);
        } catch (e) {
          console.warn(`Failed to hydrate state for ${key}`, e);
        }
      }
    }
    return states;
  });

  const latestInputStates = useRef(inputStates);
  useEffect(() => {
    latestInputStates.current = inputStates;
  }, [inputStates]);

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The debounced write waiting in timeoutRef, so flush() can apply it immediately.
  const pendingCommitRef = useRef<(() => void) | null>(null);
  const prevTypeRef = useRef<QRType | null>(null);
  // When the last edit was written, so an edit after a quiet spell is written at once.
  const lastEditAtRef = useRef(Number.NEGATIVE_INFINITY);

  // Synchronize input states reactively when config changes externally (e.g., undo/redo or preset loaded)
  useEffect(() => {
    const prevType = prevTypeRef.current;
    if (!getInputRuntime(config.type)) {
      return;
    }
    prevTypeRef.current = config.type;

    const currentLocalState = stateFor(latestInputStates.current, config.type, presetSocialPlatform);
    if (prevType !== config.type) {
      // A form kept from an earlier visit to this type may still hold a refused value.
      onRefusedChangeRef.current?.(validateInput(config.type, currentLocalState) !== null);
    }
    const currentConstructed = constructInput(config.type, currentLocalState);

    if (currentConstructed !== config.value) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      pendingCommitRef.current = null;
      commitEpochRef.current += 1;

      // If we switched types, or on initial mount where retained state exists for this type:
      // Preserve local retained state and push its constructed value to global state.
      const retainedStates = getRetainedInputStates();
      const retainedSocial = retainedStates[QRType.SOCIAL];
      const matchesSocialPreset =
        config.type !== QRType.SOCIAL ||
        presetSocialPlatform === null ||
        retainedSocial?.platform === presetSocialPlatform;
      if (retainedStates[config.type] !== undefined && matchesSocialPreset && (prevType !== config.type || prevType === null)) {
        onChange({ value: currentConstructed });
        return;
      }

      // If we switched types, and the target type has a non-empty local state,
      // and the incoming config.value is empty (usually from tab select),
      // then preserve the local state and push its constructed value to the global state.
      if (prevType !== null && prevType !== config.type && config.value === '' && currentConstructed !== '') {
        onChange({ value: currentConstructed });
        return;
      }

      const updateStateForType = <K extends QRType>(type: K, nextData: InputDataMap[K]) => {
        setInputStates((prev) => {
          if (JSON.stringify(stateFor(prev, type, presetSocialPlatform)) === JSON.stringify(nextData)) {
            return prev;
          }
          return withState(prev, type, nextData);
        });
      };

      // The form now shows the new content, which was never refused.
      onRefusedChangeRef.current?.(false);
      try {
        const hydrated = hydrateInput(config.type, config.value);
        if (hydrated) {
          updateStateForType(config.type, hydrated);
          setRetainedInputStates(withState(getRetainedInputStates(), config.type, hydrated));
        } else {
          updateStateForType(config.type, defaultStateFor(config.type, presetSocialPlatform));
        }
      } catch (e) {
        console.warn(`Failed to hydrate state for ${config.type} on external change`, e);
        updateStateForType(config.type, defaultStateFor(config.type, presetSocialPlatform));
      }
    }
  }, [config.type, config.value, onChange, presetSocialPlatform, runtimeVersion]);

  // Track active type and clear pending timers/async commits on type change or unmount.
  useEffect(() => {
    activeTypeRef.current = config.type;
    reportedFailureTypeRef.current = null;
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      pendingCommitRef.current = null;
      commitEpochRef.current += 1;
    };
  }, [config.type]);

  // Generic handler for all inputs
  const handleInputChange = <K extends QRType>(
    type: K,
    updates: Partial<InputDataMap[K]>,
  ) => {
    const newData: InputDataMap[K] = { ...stateFor(inputStates, type, presetSocialPlatform), ...updates };

    setInputStates((prev) => withState(prev, type, newData));
    setRetainedInputStates(withState(getRetainedInputStates(), type, newData));

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    commitEpochRef.current += 1;
    const commitEpoch = commitEpochRef.current;

    const commit = () => {
      timeoutRef.current = null;
      pendingCommitRef.current = null;
      const applyCommit = () => {
        const valid = validateInput(type, newData) === null;
        if (valid) {
          onChange({ value: constructInput(type, newData) });
        }
        // A refused value is not written, so the store keeps the last accepted content; the
        // flag stops the preview and exports using it until the field is fixed (#1279).
        onRefusedChangeRef.current?.(!valid);
      };
      if (!getInputRuntime(type)) {
        void loadInputRuntime(type)
          .then((loaded) => {
            if (activeTypeRef.current !== type || commitEpochRef.current !== commitEpoch) return;
            if (loaded) {
              reportedFailureTypeRef.current = null;
              applyCommit();
              return;
            }
            reportRuntimeLoadFailure(type, new Error("Input runtime unavailable"));
          })
          .catch((error: unknown) => {
            if (activeTypeRef.current !== type || commitEpochRef.current !== commitEpoch) return;
            reportRuntimeLoadFailure(type, error);
          });
        return;
      }
      applyCommit();
    };
    // A first edit after a quiet spell goes straight to the preview, in the same render as the
    // field; only a burst of typing is held back until it pauses.
    const now = performance.now();
    const quiet = now - lastEditAtRef.current >= COMMIT_DELAY_MS;
    lastEditAtRef.current = now;
    if (quiet) {
      commit();
      return;
    }
    pendingCommitRef.current = commit;
    timeoutRef.current = setTimeout(commit, COMMIT_DELAY_MS);
  };

  // Applies a pending debounced edit now, so an action taken right after typing (for example
  // a button that reads the store) sees the latest content.
  const flush = () => {
    const commit = pendingCommitRef.current;
    if (!commit) return;
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    commit();
  };

  return {
    InputComponent:
      presetInput?.type === config.type && presetInput.Component
        ? presetInput.Component
        : INPUT_REGISTRY[config.type].Component,
    inputProps: {
      data: stateFor(inputStates, config.type, presetSocialPlatform),
      onChange: (updates) => handleInputChange(config.type, updates),
    },
    flush,
  };
}
