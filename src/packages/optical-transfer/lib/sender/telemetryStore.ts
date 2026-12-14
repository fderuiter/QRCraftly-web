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

import { useSyncExternalStore } from 'react';

/** Minimum interval, in milliseconds, between throttled UI notifications (10 Hz). */
export const TELEMETRY_THROTTLE_MS = 100;

/** Immutable playback telemetry snapshot consumed by UI subscribers. */
export interface SenderTelemetrySnapshot {
  readonly progress: number;
  readonly currentFrameIndex: number;
  readonly currentPass: number;
}

/** External telemetry store compatible with React's `useSyncExternalStore`. */
export interface SenderTelemetryStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => SenderTelemetrySnapshot;
}

/** Internal write interface owned by `useFrameLoop`. */
export interface SenderTelemetryController {
  readonly store: SenderTelemetryStore;
  /** Records the latest frame counters and notifies subscribers at most every 100 ms (or immediately on pass change). */
  update: (next: SenderTelemetrySnapshot, now: number) => void;
  /** Immediately publishes any pending telemetry update to subscribers. */
  flush: (now?: number) => void;
  /** Immediately resets telemetry to the initial state and clears throttle history. */
  reset: () => void;
}

const INITIAL_SNAPSHOT: SenderTelemetrySnapshot = Object.freeze({
  progress: 0,
  currentFrameIndex: 0,
  currentPass: 1,
});

function snapshotsEqual(a: SenderTelemetrySnapshot, b: SenderTelemetrySnapshot): boolean {
  return (
    a.progress === b.progress &&
    a.currentFrameIndex === b.currentFrameIndex &&
    a.currentPass === b.currentPass
  );
}

/**
 * Creates a ref-backed sender telemetry store whose listener notifications are throttled to 10 Hz
 * during continuous playback while flushing immediately on pass changes and lifecycle transitions.
 * @returns The internal controller and its read-only `store` handle.
 */
export function createSenderTelemetryStore(): SenderTelemetryController {
  let latest: SenderTelemetrySnapshot = INITIAL_SNAPSHOT;
  let published: SenderTelemetrySnapshot = INITIAL_SNAPSHOT;
  let lastNotifyTime = Number.NEGATIVE_INFINITY;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const publishLatest = (now: number) => {
    if (snapshotsEqual(latest, published)) return;
    published = latest;
    lastNotifyTime = now;
    notify();
  };

  const store: SenderTelemetryStore = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => published,
  };

  return {
    store,
    update: (next, now) => {
      latest = next;
      if (snapshotsEqual(next, published)) return;
      const passChanged = next.currentPass !== published.currentPass;
      if (passChanged || now - lastNotifyTime >= TELEMETRY_THROTTLE_MS) {
        publishLatest(now);
      }
    },
    flush: (now = performance.now()) => {
      publishLatest(now);
    },
    reset: () => {
      latest = INITIAL_SNAPSHOT;
      lastNotifyTime = Number.NEGATIVE_INFINITY;
      if (snapshotsEqual(published, INITIAL_SNAPSHOT)) return;
      published = INITIAL_SNAPSHOT;
      notify();
    },
  };
}

/**
 * Subscribes a leaf component to sender playback telemetry via `useSyncExternalStore`.
 * @param store - Telemetry store returned by `useOpticalSender`.
 * @returns The latest published telemetry snapshot.
 */
export function useSenderTelemetry(store: SenderTelemetryStore): SenderTelemetrySnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
