import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { QRConfig } from '@/packages/core/types';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { sanitizeConfig } from '@/packages/qr-payload/core';

/**
 * Payload of the `scannability-fail` signal. It stays in memory on this device and only
 * carries non-sensitive diagnostic fields, never QR content.
 */
interface ScannabilityFailDetail {
  /** Decoder engine that reported the failure. */
  engine?: string;
  /** QR style in use. */
  styleId?: string;
  /** Failure classification. */
  errorType?: string;
}

/**
 * Signal names mapped to their payload types.
 */
interface SignalPayloads {
  'scannability-fail': ScannabilityFailDetail;
}

type SignalName = keyof SignalPayloads;
type SignalCallback<N extends SignalName> = (detail: SignalPayloads[N]) => void;

/**
 * Snapshot held by a QR store.
 */
export type QRState = {
  /** Sanitised QR configuration. */
  config: QRConfig;
  /** Module count of the last rendered matrix. */
  moduleCount: number;
  /**
   * Whether scannability fallback mode is active. The store is its single owner: it is set
   * by the `scannability-fail` signal and reset only when content (type/value) or the
   * error correction level changes.
   */
  isScannabilityFallbackActive: boolean;
  /**
   * Whether the content form holds a value it refuses to encode. The config then keeps the last
   * accepted content, so the preview and exports must not use it until the field is fixed (#1279).
   */
  contentRefused: boolean;
  /** Whether an appearance change can be undone. */
  canUndo: boolean;
  /** Whether an undone appearance change can be redone. */
  canRedo: boolean;
};

/** Options for {@link QRStore.updateConfig}. */
export interface UpdateConfigOptions {
  /**
   * `push` (default) records an appearance change as an undo step; `skip` applies it without a
   * step, for example a hover preview.
   */
  history?: 'push' | 'skip';
}

/**
 * External store API for one generator instance.
 */
export interface QRStore {
  /** Returns the current snapshot. */
  getState: () => QRState;
  /** Subscribes to changes; returns an unsubscribe function. */
  subscribe: (listener: () => void) => () => void;
  /**
   * Merges, sanitises and applies config updates. No-op updates do not notify. Changes to
   * appearance fields become undo steps; content changes (type, value, text) never do.
   */
  updateConfig: (updates: Partial<QRConfig>, options?: UpdateConfigOptions) => void;
  /** Undoes the last appearance change. Returns whether anything changed. */
  undo: () => boolean;
  /** Redoes the last undone appearance change. Returns whether anything changed. */
  redo: () => boolean;
  /**
   * Shows appearance updates temporarily (a hover or focus preview) without an undo step.
   * Pass null to restore what was showing before the preview.
   */
  preview: (updates: Partial<QRConfig> | null) => void;
  /** Records the rendered matrix module count. */
  setModuleCount: (count: number) => void;
  /** Sets the scannability fallback flag. */
  setScannabilityFallbackActive: (active: boolean) => void;
  /** Records whether the content form holds a refused value. */
  setContentRefused: (refused: boolean) => void;
  /** Emits a typed signal. */
  emitSignal: <N extends SignalName>(name: N, detail: SignalPayloads[N]) => void;
  /** Registers a typed signal callback; returns an unregister function. */
  registerSignal: <N extends SignalName>(name: N, callback: SignalCallback<N>) => () => void;
}

const QRStoreContext = createContext<QRStore | undefined>(undefined);

/** Config fields whose change invalidates a scannability fallback decision. */
const FALLBACK_RESET_FIELDS: ReadonlyArray<keyof QRConfig> = ['type', 'value', 'errorCorrectionLevel'];

function shallowEqualConfig(a: Partial<QRConfig>, b: Partial<QRConfig>): boolean {
  if (a === b) return true;
  const entriesA = new Map<string, unknown>(Object.entries(a));
  const entriesB = new Map<string, unknown>(Object.entries(b));
  for (const [key, value] of entriesA) {
    if (!Object.is(value, entriesB.get(key))) return false;
  }
  for (const [key, value] of entriesB) {
    if (!entriesA.has(key) && !Object.is(undefined, value)) return false;
  }
  return true;
}

/**
 * Appearance-only settings and undo/redo stacks kept in volatile module memory so they
 * survive client-side navigation between generator routes. Never persisted: a reload or new
 * tab starts fresh.
 */
let retainedAppearance: Partial<QRConfig> | null = null;
let retainedPast: Partial<QRConfig>[] = [];
let retainedFuture: Partial<QRConfig>[] = [];

/**
 * Omits QR content and free-text fields that a visitor typed; those are never retained
 * across routes, as each generator route starts with its own content.
 */
function pickAppearance(config: QRConfig): Partial<QRConfig> {
  const {
    type: _type,
    value: _value,
    animationValues: _animationValues,
    isAnimating: _isAnimating,
    borderText: _borderText,
    templateHeadline: _templateHeadline,
    templateSubtext: _templateSubtext,
    ...appearance
  } = config;
  return appearance;
}

/**
 * Forgets appearance and undo/redo history retained from earlier generator routes.
 * @internal
 */
export function clearRetainedAppearance(): void {
  retainedAppearance = null;
  retainedPast = [];
  retainedFuture = [];
}

/** Content and optional error correction level staged in volatile memory for client-side navigation. */
export type StagedGeneratorContent = Pick<QRConfig, 'type' | 'value'> & Partial<Pick<QRConfig, 'errorCorrectionLevel'>>;

/**
 * Content a scan or tool asked to open in the generator (#1101), kept in volatile module memory for
 * the client-side navigation to the generator route. Never persisted or put in the URL.
 */
let stagedContent: StagedGeneratorContent | null = null;

/**
 * Hands scanned or calculator content to the next generator route that opens for its type.
 * @param content - The QR type, raw content, and optional error correction level.
 */
export function stageGeneratorContent(content: StagedGeneratorContent): void {
  stagedContent = {
    type: content.type,
    value: content.value,
    ...(content.errorCorrectionLevel ? { errorCorrectionLevel: content.errorCorrectionLevel } : null),
  };
}

/** Staged content for a generator route of this type, or null. */
function stagedContentFor(type: QRConfig['type'] | undefined): StagedGeneratorContent | null {
  return stagedContent && stagedContent.type === type ? stagedContent : null;
}

/** Most undo steps kept per generator. */
export const MAX_HISTORY_STEPS = 50;
/** Changes to the same fields within this window merge into one undo step (slider drags, typing a colour). */
const COALESCE_MS = 600;

function applyAppearance(current: QRConfig, appearance: Partial<QRConfig>): QRConfig {
  const next: QRConfig = {
    ...DEFAULT_CONFIG,
    ...appearance,
    type: current.type,
    value: current.value,
    borderText: current.borderText,
    templateHeadline: current.templateHeadline,
    templateSubtext: current.templateSubtext,
  };
  if ('animationValues' in current) next.animationValues = current.animationValues;
  if ('isAnimating' in current) next.isAnimating = current.isAnimating;
  return sanitizeConfig(next);
}

function createQRStore(initialConfig?: Partial<QRConfig>, retainAppearance = false, presetConfig?: Partial<QRConfig>): QRStore {
  // Undo history holds appearance snapshots in memory only (never persisted).
  let past: Partial<QRConfig>[] = retainAppearance ? retainedPast.slice(-MAX_HISTORY_STEPS) : [];
  let future: Partial<QRConfig>[] = retainAppearance ? retainedFuture.slice(-MAX_HISTORY_STEPS) : [];
  let lastPush: { keys: string; at: number } | null = null;
  let previewBase: Partial<QRConfig> | null = null;

  let state: QRState = {
    config: {
      ...DEFAULT_CONFIG,
      ...initialConfig,
      ...(retainAppearance ? retainedAppearance : null),
      ...presetConfig,
      ...(retainAppearance ? stagedContentFor(initialConfig?.type ?? DEFAULT_CONFIG.type) : null),
    },
    moduleCount: 0,
    isScannabilityFallbackActive: false,
    contentRefused: false,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
  };

  const listeners = new Set<() => void>();
  const signals: { [N in SignalName]: Set<SignalCallback<N>> } = {
    'scannability-fail': new Set(),
  };

  const setState = (next: QRState) => {
    state = next;
    listeners.forEach(l => l());
  };

  const commitConfig = (sanitized: QRConfig) => {
    const resetsFallback = FALLBACK_RESET_FIELDS.some(key => !Object.is(sanitized[key], state.config[key]));
    setState({
      ...state,
      config: sanitized,
      isScannabilityFallbackActive: resetsFallback ? false : state.isScannabilityFallbackActive,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
    });
  };

  const stepHistory = (direction: 'undo' | 'redo'): boolean => {
    const isUndo = direction === 'undo';
    const source = isUndo ? past : future;
    const target = source[source.length - 1];
    if (!target) return false;
    const currentAppearance = previewBase ?? pickAppearance(state.config);
    previewBase = null;
    const nextSource = source.slice(0, -1);
    const nextDestination = [...(isUndo ? future : past).slice(-(MAX_HISTORY_STEPS - 1)), currentAppearance];
    if (isUndo) {
      past = nextSource;
      future = nextDestination;
    } else {
      future = nextSource;
      past = nextDestination;
    }
    lastPush = null;
    const sanitized = applyAppearance(state.config, target);
    if (retainAppearance) {
      retainedAppearance = pickAppearance(sanitized);
      retainedPast = past;
      retainedFuture = future;
    }
    commitConfig(sanitized);
    return true;
  };

  const store: QRStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateConfig: (updates, options) => {
      const sanitized = sanitizeConfig({ ...state.config, ...updates });
      if (shallowEqualConfig(sanitized, state.config)) return;
      const before = pickAppearance(state.config);
      const after = pickAppearance(sanitized);
      const appearanceChanged = !shallowEqualConfig(before, after);
      const recording = appearanceChanged && options?.history !== 'skip' && previewBase === null;
      if (recording) {
        const keys = Object.keys(updates).sort().join(',');
        const now = Date.now();
        const coalesce = lastPush !== null && lastPush.keys === keys && now - lastPush.at < COALESCE_MS && past.length > 0;
        if (!coalesce) {
          past = [...past.slice(-(MAX_HISTORY_STEPS - 1)), before];
        }
        lastPush = { keys, at: now };
        future = [];
        if (retainAppearance) {
          retainedPast = past;
          retainedFuture = future;
        }
      }
      if (retainAppearance && previewBase === null) retainedAppearance = after;
      commitConfig(sanitized);
    },
    undo: () => stepHistory('undo'),
    redo: () => stepHistory('redo'),
    preview: (updates) => {
      if (updates === null) {
        if (previewBase === null) return;
        const base = previewBase;
        previewBase = null;
        const restored = applyAppearance(state.config, base);
        if (!shallowEqualConfig(restored, state.config)) setState({ ...state, config: restored });
        return;
      }
      const sanitized = sanitizeConfig({ ...state.config, ...updates });
      if (shallowEqualConfig(sanitized, state.config)) return;
      previewBase ??= pickAppearance(state.config);
      setState({ ...state, config: sanitized });
    },
    setScannabilityFallbackActive: (active) => {
      if (state.isScannabilityFallbackActive !== active) {
        setState({ ...state, isScannabilityFallbackActive: active });
      }
    },
    setContentRefused: (refused) => {
      if (state.contentRefused !== refused) {
        setState({ ...state, contentRefused: refused });
      }
    },
    setModuleCount: (count) => {
      if (state.moduleCount !== count) {
        setState({ ...state, moduleCount: count });
      }
    },
    emitSignal: (name, detail) => {
      signals[name].forEach(cb => cb(detail));
    },
    registerSignal: (name, callback) => {
      const set = signals[name];
      set.add(callback);
      return () => {
        set.delete(callback);
      };
    }
  };

  // Scannability failures switch the store (the single owner) into fallback mode.
  store.registerSignal('scannability-fail', () => {
    store.setScannabilityFallbackActive(true);
  });

  return store;
}

/**
 * Provides one QR store to a generator instance.
 * @param root0 - Component properties.
 * @param root0.children - The generator tree.
 * @param root0.initialConfig - Route-specific initial configuration (for example the QR type).
 * @param root0.retainAppearance - Carry appearance-only settings (never content) over from the
 *   previous generator route, in memory only.
 * @param root0.presetConfig - Settings a landing page asks for (for example high error correction);
 *   they win over appearance retained from earlier routes.
 * @returns The provider element.
 */
export const QRProvider = ({ children, initialConfig, retainAppearance = false, presetConfig }: { children: React.ReactNode, initialConfig?: Partial<QRConfig>, retainAppearance?: boolean, presetConfig?: Partial<QRConfig> }) => {
  const [store] = useState(() => createQRStore(initialConfig, retainAppearance, presetConfig));

  // Staged content is read once: clear it after the first generator mounts with it. (Clearing
  // here, not in the state initialiser, keeps StrictMode's double initialiser call safe.)
  useEffect(() => {
    if (retainAppearance && stagedContentFor(store.getState().config.type)) stagedContent = null;
  }, [store, retainAppearance]);

  return (
    <QRStoreContext.Provider value={store}>
      {children}
    </QRStoreContext.Provider>
  );
};

const noopSubscribe = () => () => {};

/**
 * Selects a slice of the nearest QR store, or undefined outside a `QRProvider`.
 * Selectors should return primitives or stable references to avoid extra renders.
 * @param selector - Picks the slice a consumer needs.
 * @returns The selected slice, or undefined without a provider.
 */
export function useOptionalQRStoreSelector<T>(selector: (state: QRState) => T): T | undefined {
  const store = useContext(QRStoreContext);
  
  const subscribe = store ? store.subscribe : noopSubscribe;
  const getSnapshot = () => store ? selector(store.getState()) : undefined;
  
  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    getSnapshot
  );
}

/**
 * Selects a slice of the nearest QR store. Throws outside a `QRProvider`.
 * @param selector - Picks the slice a consumer needs.
 * @returns The selected slice.
 */
export function useQRStoreSelector<T>(selector: (state: QRState) => T): T {
  const store = useQRStore();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState())
  );
}

/**
 * Returns the nearest QR store, or undefined outside a `QRProvider`.
 * @returns The store, if any.
 */
export function useOptionalQRStore(): QRStore | undefined {
  return useContext(QRStoreContext);
}

/**
 * Returns the nearest QR store. Throws outside a `QRProvider`.
 * @returns The store.
 */
export function useQRStore() {
  const store = useContext(QRStoreContext);
  if (!store) {
    throw new Error('useQRStore must be used within QRProvider');
  }
  return store;
}
