import { useEffect } from 'react';
import { trustedScriptUrl } from '@/packages/core/security';

const IDLE_REGISTER_TIMEOUT_MS = 2000;
const FALLBACK_IDLE_DELAY_MS = 200;

/**
 * Minimal slice of the ServiceWorkerContainer API used for registration,
 * so tests can pass a fake.
 */
export interface ServiceWorkerContainerLike {
  /** Worker controlling this page, or null on the first visit. */
  controller: unknown;
  /** Resolves once an active service worker is ready for this scope. */
  ready?: Promise<{ active: Pick<ServiceWorker, 'postMessage'> | null }>;
  /** Registers a service worker script. */
  register: (url: string) => Promise<ServiceWorkerRegistration>;
  /** Subscribes to controller changes. */
  addEventListener: (type: 'controllerchange', listener: () => void) => void;
  /** Unsubscribes from controller changes. */
  removeEventListener: (type: 'controllerchange', listener: () => void) => void;
}

/**
 * Runs a callback after the document has reached `load` and the browser enters
 * an idle period (falling back to a short `setTimeout` when `requestIdleCallback`
 * is unavailable). Returns a cancellation function that cleans up any pending
 * `load` listener, idle callback, or timer.
 * @param callback Work to run once the page is loaded and idle.
 * @returns Cleanup function that cancels pending scheduling.
 */
function scheduleAfterLoadAndIdle(callback: () => void): () => void {
  let cancelled = false;
  let idleId: number | undefined;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let waitingForLoad = false;

  const run = () => {
    if (cancelled) return;
    callback();
  };

  const scheduleIdle = () => {
    if (cancelled) return;
    if (
      typeof window !== 'undefined' &&
      typeof window.requestIdleCallback === 'function' &&
      typeof window.cancelIdleCallback === 'function'
    ) {
      idleId = window.requestIdleCallback(run, { timeout: IDLE_REGISTER_TIMEOUT_MS });
      return;
    }
    timerId = setTimeout(run, FALLBACK_IDLE_DELAY_MS);
  };

  const onLoad = () => {
    waitingForLoad = false;
    scheduleIdle();
  };

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.readyState !== 'complete') {
    waitingForLoad = true;
    window.addEventListener('load', onLoad, { once: true });
  } else {
    scheduleIdle();
  }

  return () => {
    cancelled = true;
    if (waitingForLoad && typeof window !== 'undefined') {
      window.removeEventListener('load', onLoad);
    }
    if (idleId !== undefined && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleId);
    }
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  };
}

/** Options for {@link useServiceWorkerUpdate}. */
interface ServiceWorkerUpdateOptions {
  /** Called when a new build is installed and waiting to take over. */
  onUpdateAvailable: (applyUpdate: () => void) => void;
  /** Reloads the page once the new worker controls it. */
  reload?: () => void;
  /** Service worker container; defaults to `navigator.serviceWorker`. */
  container?: ServiceWorkerContainerLike;
  /** Registration is skipped when false (for example in the Vite dev server). */
  enabled?: boolean;
}

/**
 * Registers `/sw.js` and reports when a new build is waiting.
 *
 * On first-time (uncontrolled) visits, registration is deferred until after
 * `window.load` and browser idle time so hydration does not compete with
 * background precaching. Returning (controlled) visits register immediately
 * for prompt update checks.
 *
 * The service worker never activates itself over open tabs. When a new
 * version has installed, `onUpdateAvailable` receives an `applyUpdate`
 * callback that tells the waiting worker to take over and reloads this tab
 * once it has.
 * @param options Callbacks and injectable dependencies.
 */
export function useServiceWorkerUpdate(options: ServiceWorkerUpdateOptions): void {
  const { onUpdateAvailable, reload, container, enabled = true } = options;

  useEffect(() => {
    if (!enabled) return;
    const sw: ServiceWorkerContainerLike | undefined =
      container ??
      (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined);
    if (!sw) return;

    let cancelled = false;
    let reloading = false;
    let userAccepted = false;
    // A page that loaded without a worker is on a first install: the worker
    // claims it on activation, and nothing it installs later in this page's
    // life is an update the visitor needs to hear about (#1126).
    const startedControlled = Boolean(sw.controller);
    const doReload = reload ?? (() => window.location.reload());

    const onControllerChange = () => {
      // Only reload a tab whose user asked for the update; other tabs keep
      // running, and the previous build's cache stays available to them.
      if (!userAccepted || reloading) return;
      reloading = true;
      doReload();
    };
    sw.addEventListener('controllerchange', onControllerChange);

    const announce = (waiting: ServiceWorker) => {
      if (cancelled || !startedControlled) return;
      onUpdateAvailable(() => {
        userAccepted = true;
        if (waiting.state !== 'installed') {
          // The worker already took over on its own (a schema upgrade), so no
          // controller change is coming: reload now.
          if (!reloading) {
            reloading = true;
            doReload();
          }
          return;
        }
        waiting.postMessage({ type: 'SKIP_WAITING' });
      });
    };

    const registerWorker = () => {
      if (cancelled) return;
      sw.register(trustedScriptUrl('/sw.js'))
        .then((registration) => {
          if (cancelled) return;
          // A worker already waiting from an earlier visit.
          if (registration.waiting) {
            announce(registration.waiting);
          }
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed') {
                announce(installing);
              }
            });
          });
        })
        .catch((err: unknown) => {
          console.error('SW registration failed:', err);
        });
    };

    const cancelDeferred = startedControlled ? undefined : scheduleAfterLoadAndIdle(registerWorker);
    if (startedControlled) {
      registerWorker();
    }

    return () => {
      cancelled = true;
      cancelDeferred?.();
      sw.removeEventListener('controllerchange', onControllerChange);
    };
  }, [onUpdateAvailable, reload, container, enabled]);
}

/** Options for {@link useWarmGeneratorCache}. */
interface WarmGeneratorCacheOptions {
  /** Warming is skipped when false (for example in the Vite dev server). */
  enabled?: boolean;
  /** Service worker container; defaults to `navigator.serviceWorker`. */
  container?: Pick<ServiceWorkerContainerLike, 'ready'>;
}

/**
 * Triggers the service worker's idempotent `WARM_GENERATOR_CACHE` message
 * after the page has loaded and entered idle time, so generator routes cache
 * their Web Workers and WebAssembly modules for offline use without forcing
 * non-generator routes to download them during install.
 * @param options Enable flag and injectable service worker container.
 */
export function useWarmGeneratorCache(options: WarmGeneratorCacheOptions = {}): void {
  const { enabled = true, container } = options;

  useEffect(() => {
    if (!enabled) return;
    const sw =
      container ??
      (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined);
    if (!sw?.ready) return;

    let cancelled = false;
    const cancelScheduled = scheduleAfterLoadAndIdle(() => {
      sw.ready
        ?.then((registration) => {
          if (cancelled) return;
          registration.active?.postMessage({ type: 'WARM_GENERATOR_CACHE' });
        })
        .catch(() => {
          // Warming is best-effort; ignore if service worker registration is unavailable.
        });
    });

    return () => {
      cancelled = true;
      cancelScheduled();
    };
  }, [enabled, container]);
}
