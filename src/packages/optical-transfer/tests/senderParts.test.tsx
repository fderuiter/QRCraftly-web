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

// @vitest-environment jsdom
// The four parts `useOpticalSender` is composed of (#1511), each on its own: start, stop,
// unmount cleanup and a second stop.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { type SenderRefs, type SliceWorkerEvents } from '../client';
import { useSenderRefs } from '../lib/sender/senderRefs';
import { useFrameLoop } from '../lib/sender/useFrameLoop';
import { useSliceWorker } from '../lib/sender/useSliceWorker';
import { useSteering } from '../lib/sender/useSteering';
import { useSenderSettings, planStream, PROFILE_FOR_DENSITY } from '../lib/sender/useSenderSettings';
import { tileScreenOf } from '../lib/sender/tiles';
import { TILE_CANVAS_CHROME_REM } from '../index';

/** Shared refs with a spy renderer and a gate that always passes. */
function useTestRefs() {
  return useSenderRefs(vi.fn(), vi.fn(async () => true));
}

/** A manual rAF queue: `step` runs the callbacks asked for so far, one display refresh. */
function fakeAnimationFrames() {
  let next = 1;
  const queue = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = next++;
    queue.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    pending: () => queue.size,
    step: (now: number) => {
      const due = [...queue.values()];
      queue.clear();
      due.forEach((callback) => callback(now));
    },
  };
}

beforeEach(() => {
  globalThis.mockWorkerControl.reset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  globalThis.mockWorkerControl.reset();
});

describe('useSenderSettings', () => {
  it('takes changes while unlocked and ignores them while a stream runs', () => {
    const { result, rerender } = renderHook(({ locked }) => {
      const lockRef = useRef(false);
      return useSenderSettings(locked, lockRef);
    }, { initialProps: { locked: false } });
    act(() => result.current.setDensity('fast'));
    expect(result.current.density).toBe('fast');

    rerender({ locked: true });
    act(() => {
      result.current.setDensity('reliable');
      result.current.setIsPrivate(true);
    });
    expect(result.current.density).toBe('fast');
    expect(result.current.isPrivate).toBe(false);

    // Frame rate is locked while a stream runs so mid-transfer changes cannot bypass safeguards or desync presets.
    act(() => result.current.setFps(30));
    expect(result.current.fps).toBe(15);
  });

  it('initializes and resets fps to SAFE_STEERING_MAX_FPS (3 fps) under reducedMotion while allowing explicit pre-transfer changes', () => {
    const { result, rerender } = renderHook(
      ({ reducedMotion }) => {
        const lockRef = useRef(false);
        return useSenderSettings(false, lockRef, { reducedMotion });
      },
      { initialProps: { reducedMotion: true } },
    );

    expect(result.current.fps).toBe(3);

    act(() => result.current.setFps(2));
    expect(result.current.fps).toBe(2);

    // Users can explicitly pick a faster preset before starting; MotionConfirm warns before flashing.
    act(() => result.current.setFps(10));
    expect(result.current.fps).toBe(10);

    // Turning reducedMotion back on clamps an active >3 fps value back to SAFE_STEERING_MAX_FPS.
    rerender({ reducedMotion: false });
    act(() => result.current.setFps(24));
    expect(result.current.fps).toBe(24);

    rerender({ reducedMotion: true });
    expect(result.current.fps).toBe(3);
  });

  it('plans one code per frame unless several codes are asked for and the canvas is there', () => {
    expect(planStream(null, { multiCode: true, steer: true, density: 'balanced', fps: 15 })).toEqual({ plan: null, beacon: null, profile: null, targetFps: null });
    const canvas = document.createElement('canvas');
    expect(planStream(canvas, { multiCode: false, steer: true, density: 'balanced', fps: 15 }).profile).toBeNull();
  });

  it('pairs each density with its speed profile', () => {
    expect(PROFILE_FOR_DENSITY).toEqual({ reliable: 'steady', balanced: 'balanced', fast: 'fast' });
  });

  it('caps steered targetFps at 3 when Safe mode (fps <= 3) or reduced motion is active', () => {
    const wrapper = document.createElement('div');
    const canvas = document.createElement('canvas');
    wrapper.appendChild(canvas);
    Object.defineProperty(wrapper, 'clientWidth', { value: 900, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });

    const safePlan = planStream(canvas, { multiCode: true, steer: true, density: 'reliable', fps: 2 });
    expect(safePlan.plan).not.toBeNull();
    expect(safePlan.targetFps).toBe(3);

    const reducedPlan = planStream(canvas, { multiCode: true, steer: true, density: 'fast', fps: 24, reducedMotion: true });
    expect(reducedPlan.plan).not.toBeNull();
    expect(reducedPlan.targetFps).toBe(3);

    const normalPlan = planStream(canvas, { multiCode: true, steer: true, density: 'balanced', fps: 15 });
    expect(normalPlan.plan).not.toBeNull();
    expect(normalPlan.targetFps).toBe(30);
  });

  it('sizes tileScreenOf and planStream to the active chrome-capped box on short desktop viewports', () => {
    const readyWrapper = document.createElement('div');
    const readyCanvas = document.createElement('canvas');
    readyWrapper.appendChild(readyCanvas);
    // Short desktop window (720px tall) with a wide Ready wrapper (640px).
    Object.defineProperty(readyWrapper, 'clientWidth', { value: 640, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });

    const expectedSide = 720 - TILE_CANVAS_CHROME_REM * 16; // 496px at 16px root font
    expect(tileScreenOf(readyCanvas)).toEqual({ width: expectedSide, height: expectedSide });

    // Active capped wrapper (as measured during steering switches) agrees with the Ready measurement.
    const activeWrapper = document.createElement('div');
    const activeCanvas = document.createElement('canvas');
    activeWrapper.appendChild(activeCanvas);
    Object.defineProperty(activeWrapper, 'clientWidth', { value: expectedSide, configurable: true });
    expect(tileScreenOf(activeCanvas)).toEqual(tileScreenOf(readyCanvas));

    // At 496px, planStream picks a layout whose modules stay >= 3 CSS px (1xv30 = 145 modules -> 3.42 px/module,
    // rather than 1xv40 = 185 modules which would shrink to 2.68 px/module).
    const planned = planStream(readyCanvas, { multiCode: true, steer: false, density: 'balanced', fps: 15 }).plan;
    expect(planned).not.toBeNull();
    expect(planned?.layout.id).toBe('1xv30');
    expect(planned?.modulePx).toBeGreaterThanOrEqual(3);
  });
});

describe('useFrameLoop', () => {
  it('plays pooled frames in order on display refreshes, then stops on request', () => {
    const frames = fakeAnimationFrames();
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { result } = renderHook(() => {
      const refs = useTestRefs();
      return { refs, loop: useFrameLoop(refs) };
    });
    const { refs } = result.current;
    refs.canvasRef.current = document.createElement('canvas');
    refs.isTransferringRef.current = true;
    refs.totalFramesRef.current = 4;
    refs.framePoolRef.current.storeFrame(0, 21, new Uint8Array(21 * 21));
    refs.framePoolRef.current.storeFrame(1, 21, new Uint8Array(21 * 21));

    act(() => result.current.loop.play());
    expect(frames.pending()).toBe(1);
    act(() => frames.step(1000));
    expect(refs.renderFrameRef.current).toHaveBeenCalledTimes(1);
    expect(result.current.loop.currentFrameIndex).toBe(1);
    expect(result.current.loop.progress).toBe(25);

    act(() => result.current.loop.freeze());
    expect(frames.pending()).toBe(0);
    // A second stop has nothing left to cancel.
    act(() => result.current.loop.freeze());
    expect(frames.pending()).toBe(0);
  });

  it('resets the playback state and is safe to reset twice', () => {
    fakeAnimationFrames();
    const { result } = renderHook(() => {
      const refs = useTestRefs();
      return { refs, loop: useFrameLoop(refs) };
    });
    const { refs } = result.current;
    refs.framePoolRef.current.storeFrame(0, 21, new Uint8Array(21 * 21));
    refs.currentPlayIndexRef.current = 7;
    act(() => {
      result.current.loop.resetPlayback();
      result.current.loop.resetPlayback();
    });
    expect(refs.framePoolRef.current.hasFrame(0)).toBe(false);
    expect(refs.currentPlayIndexRef.current).toBe(0);
    expect(result.current.loop.progress).toBe(0);
    expect(result.current.loop.currentPass).toBe(1);
  });

  it('asks for no frame after unmount', () => {
    const frames = fakeAnimationFrames();
    const { result, unmount } = renderHook(() => {
      const refs = useTestRefs();
      return { refs, loop: useFrameLoop(refs) };
    });
    result.current.refs.isTransferringRef.current = true;
    act(() => result.current.loop.play());
    expect(frames.pending()).toBe(1);
    unmount();
    expect(frames.pending()).toBe(0);
  });

  it('throttles startTileLoop telemetry to <=10 Hz with zero per-frame hook re-renders and flushes on freeze and pass change', () => {
    let now = 0;
    const frames = fakeAnimationFrames();
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    let hookRenders = 0;
    const { result } = renderHook(() => {
      hookRenders += 1;
      const refs = useTestRefs();
      return { refs, loop: useFrameLoop(refs) };
    });

    const { refs, loop } = result.current;
    const wrapper = document.createElement('div');
    const canvas = document.createElement('canvas');
    wrapper.appendChild(canvas);
    Object.defineProperty(wrapper, 'clientWidth', { value: 900, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    const plan = planStream(canvas, { multiCode: true, steer: false, density: 'balanced', fps: 60 }).plan;
    expect(plan).not.toBeNull();
    if (!plan) return;
    refs.canvasRef.current = canvas;
    refs.isTransferringRef.current = true;
    refs.totalFramesRef.current = 120;
    refs.fpsRef.current = 60;
    refs.holdRef.current = 1;
    refs.tilePlanRef.current = plan;
    for (let i = 0; i < plan.layout.tiles * 70; i++) {
      refs.framePoolRef.current.storeFrame(i, plan.layout.modules, new Uint8Array(plan.layout.modules * plan.layout.modules));
    }

    const notifications: number[] = [];
    const unsubscribe = loop.telemetry.subscribe(() => {
      notifications.push(loop.telemetry.getSnapshot().currentFrameIndex);
    });

    act(() => loop.play());
    const rendersAfterPlay = hookRenders;

    // Drive 60 display refreshes at 60 Hz (~1000 ms).
    for (let i = 0; i < 60; i++) {
      now += 1000 / 60;
      act(() => frames.step(now));
    }

    // At most 1 render from onLocked setTileInfo, zero per-frame re-renders.
    expect(hookRenders - rendersAfterPlay).toBeLessThanOrEqual(1);
    expect(notifications.length).toBeGreaterThanOrEqual(5);
    expect(notifications.length).toBeLessThanOrEqual(11);

    // Advance one more refresh inside the 100 ms throttle window, then freeze: must flush immediately.
    const countBeforeExtraFrame = notifications.length;
    const frameBeforeFreeze = loop.telemetry.getSnapshot().currentFrameIndex;
    now += 1000 / 60;
    act(() => frames.step(now));
    // Still throttled before freeze (unless it happened to cross the 100 ms boundary).
    act(() => loop.freeze());
    expect(loop.telemetry.getSnapshot().currentFrameIndex).toBeGreaterThan(frameBeforeFreeze);
    expect(notifications.length).toBeGreaterThan(countBeforeExtraFrame);

    unsubscribe();
  });
});

describe('useSliceWorker', () => {
  /** Renders the worker part with spy events. */
  function renderWorker(events: Partial<SliceWorkerEvents> = {}) {
    const spies: SliceWorkerEvents = { onSteerable: vi.fn(), onSwitched: vi.fn(), onFirstFrame: vi.fn(), onError: vi.fn(), ...events };
    const sent: unknown[] = [];
    globalThis.mockWorkerControl.setInterceptor((message: unknown) => sent.push(message));
    const hook = renderHook(() => {
      const refs = useTestRefs();
      return { refs, worker: useSliceWorker(refs, spies) };
    });
    return { ...hook, spies, sent };
  }

  interface DispatchableWorker extends Worker {
    dispatchMessage: (data: unknown) => void;
    dispatchError: (error: unknown) => void;
    dispatchMessageError: (payload?: unknown) => void;
  }

  function asDispatchable(worker: Worker | null): DispatchableWorker {
    if (!worker || !('dispatchMessage' in worker)) throw new Error('no worker');
    return worker as DispatchableWorker;
  }

  /** Delivers a message as the worker would. */
  function emit(refs: SenderRefs, data: unknown) {
    const worker = asDispatchable(refs.workerRef.current);
    act(() => worker.dispatchMessage(data));
  }

  it('spawns one worker however often it is asked for', () => {
    const { result } = renderWorker();
    act(() => {
      result.current.worker.ensureWorker();
      result.current.worker.ensureWorker();
    });
    expect(globalThis.mockWorkerControl.getInstances()).toHaveLength(1);
  });

  it('stops with STOP and keeps the worker; a second stop is harmless', async () => {
    const { result, sent } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = result.current.refs.workerRef.current;
    act(() => {
      result.current.worker.stop();
      result.current.worker.stop();
    });
    await waitFor(() => expect(sent).toEqual([{ type: 'STOP' }, { type: 'STOP' }]));
    expect(result.current.refs.workerRef.current).toBe(worker);
    expect(worker?.terminate).not.toHaveBeenCalled();
  });

  it('ends the worker on terminate, once', () => {
    const { result } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = result.current.refs.workerRef.current;
    act(() => {
      result.current.worker.terminate();
      result.current.worker.terminate();
    });
    expect(worker?.terminate).toHaveBeenCalledTimes(1);
    expect(result.current.refs.workerRef.current).toBeNull();
  });

  it('still terminates the worker and clears workerRef when postMessage throws in terminate', () => {
    const { result, spies } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = result.current.refs.workerRef.current;
    if (!worker) throw new Error('no worker');
    vi.mocked(worker.postMessage).mockImplementationOnce(() => {
      throw new Error('broken channel');
    });
    act(() => result.current.worker.terminate());
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(result.current.refs.workerRef.current).toBeNull();
    expect(spies.onError).not.toHaveBeenCalled();
  });

  it('terminates the worker, clears workerRef, reports onError, and spawns a fresh worker after an error event', () => {
    const { result, spies } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const first = asDispatchable(result.current.refs.workerRef.current);

    act(() => first.dispatchError(new Error('slice worker crashed')));
    expect(first.terminate).toHaveBeenCalledTimes(1);
    expect(result.current.refs.workerRef.current).toBeNull();
    expect(spies.onError).toHaveBeenCalledWith('slice worker crashed');

    act(() => result.current.worker.ensureWorker());
    const replacement = result.current.refs.workerRef.current;
    expect(replacement).not.toBeNull();
    expect(replacement).not.toBe(first);
    expect(globalThis.mockWorkerControl.getInstances()).toHaveLength(2);
  });

  it('terminates the worker, clears workerRef, and reports onError on messageerror', () => {
    const { result, spies } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = asDispatchable(result.current.refs.workerRef.current);

    act(() => worker.dispatchMessageError());
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(result.current.refs.workerRef.current).toBeNull();
    expect(spies.onError).toHaveBeenCalledWith('Background slice worker sent an unreadable message.');
  });

  it('terminates the worker, clears workerRef, and reports onError when postMessage throws in post', () => {
    const { result, spies } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = result.current.refs.workerRef.current;
    if (!worker) throw new Error('no worker');
    vi.mocked(worker.postMessage).mockImplementationOnce(() => {
      throw new Error('DataCloneError');
    });

    act(() => result.current.worker.post({ type: 'STOP' }));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(result.current.refs.workerRef.current).toBeNull();
    expect(spies.onError).toHaveBeenCalledWith('DataCloneError');
  });

  it('resets exhaustion on ensureWorker after consecutive crashes so a fresh transfer session can start', () => {
    const { result, spies } = renderWorker();
    for (let i = 0; i < 4; i++) {
      act(() => result.current.worker.ensureWorker());
      const crashed = asDispatchable(result.current.refs.workerRef.current);
      act(() => crashed.dispatchError(new Error(`crash ${i}`)));
    }
    expect(spies.onError).toHaveBeenCalledTimes(4);
    expect(result.current.refs.workerRef.current).toBeNull();

    act(() => result.current.worker.ensureWorker());
    expect(result.current.refs.workerRef.current).not.toBeNull();
    expect(globalThis.mockWorkerControl.getInstances()).toHaveLength(5);
  });

  it('ends the worker on unmount', () => {
    const { result, unmount } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const worker = result.current.refs.workerRef.current;
    unmount();
    expect(worker?.terminate).toHaveBeenCalledTimes(1);
  });

  it('pools frames, hands frame 0 to the gate while it waits, and reports errors', () => {
    const { result, spies } = renderWorker();
    act(() => result.current.worker.ensureWorker());
    const { refs } = result.current;
    refs.isVerifyingHandshakeRef.current = true;
    const data = new Uint8Array(21 * 21);
    emit(refs, { type: 'PROGRESS', index: 0, total: 9 });
    emit(refs, { type: 'FRAME', index: 0, total: 9, size: 21, data });
    expect(result.current.worker.totalFrames).toBe(9);
    expect(refs.totalFramesRef.current).toBe(9);
    expect(refs.framePoolRef.current.hasFrame(0)).toBe(true);
    expect(spies.onFirstFrame).toHaveBeenCalledWith({ size: 21, data });

    emit(refs, { type: 'ERROR', message: 'Too big' });
    expect(spies.onError).toHaveBeenCalledWith('Too big');
  });

  describe('key QR hold (#1698)', () => {
    const keyFrame = (revealId: number) => ({ type: 'KEY_FRAME', revealId, size: 21, data: new Uint8Array(21 * 21) });
    /** The reveal IDs the worker was asked for, in order. */
    const asked = (sent: unknown[]): number[] =>
      sent.flatMap((m) =>
        typeof m === 'object' && m !== null && 'type' in m && m.type === 'KEY_QR' && 'revealId' in m && typeof m.revealId === 'number'
          ? [m.revealId]
          : []);

    it('shows the key QR answered for the hold still held', async () => {
      const { result, sent } = renderWorker();
      act(() => result.current.worker.ensureWorker());
      act(() => result.current.worker.showKeyQr());
      await waitFor(() => expect(asked(sent)).toHaveLength(1));
      emit(result.current.refs, keyFrame(asked(sent)[0] ?? -1));
      expect(result.current.worker.keyFrame).toMatchObject({ size: 21 });
    });

    it('keeps the key hidden when the answer lands after the release', async () => {
      const { result, sent } = renderWorker();
      act(() => result.current.worker.ensureWorker());
      act(() => result.current.worker.showKeyQr());
      act(() => result.current.worker.hideKeyQr());
      await waitFor(() => expect(asked(sent)).toHaveLength(1));
      emit(result.current.refs, keyFrame(asked(sent)[0] ?? -1));
      expect(result.current.worker.keyFrame).toBeNull();
    });

    it('ignores the first hold\'s late answer during a second hold, and takes the second\'s', async () => {
      const { result, sent } = renderWorker();
      act(() => result.current.worker.ensureWorker());
      act(() => result.current.worker.showKeyQr());
      act(() => result.current.worker.hideKeyQr());
      act(() => result.current.worker.showKeyQr());
      await waitFor(() => expect(asked(sent)).toHaveLength(2));
      const [first, second] = asked(sent);
      expect(second).not.toBe(first);
      emit(result.current.refs, keyFrame(first ?? -1));
      expect(result.current.worker.keyFrame).toBeNull();
      emit(result.current.refs, keyFrame(second ?? -1));
      expect(result.current.worker.keyFrame).not.toBeNull();
    });

    it('hides a shown key at once on release, and a repeated answer cannot bring it back', async () => {
      const { result, sent } = renderWorker();
      act(() => result.current.worker.ensureWorker());
      act(() => result.current.worker.showKeyQr());
      await waitFor(() => expect(asked(sent)).toHaveLength(1));
      const [id] = asked(sent);
      emit(result.current.refs, keyFrame(id ?? -1));
      act(() => result.current.worker.hideKeyQr());
      expect(result.current.worker.keyFrame).toBeNull();
      emit(result.current.refs, keyFrame(id ?? -1));
      expect(result.current.worker.keyFrame).toBeNull();
    });

    it('drops an answer with no hold at all', () => {
      const { result } = renderWorker();
      act(() => result.current.worker.ensureWorker());
      emit(result.current.refs, keyFrame(0));
      emit(result.current.refs, keyFrame(1));
      expect(result.current.worker.keyFrame).toBeNull();
    });
  });
});

describe('useSteering', () => {
  /** A webcam stream whose one track is live until it is stopped. */
  function fakeWebcam() {
    const track = { readyState: 'live', stop: vi.fn(() => { track.readyState = 'ended'; }) };
    return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
  }

  /** Renders the steering part around a webcam opener. */
  function renderSteering(requestWebcam: (() => Promise<MediaStream>) | undefined) {
    const onAllDone = vi.fn();
    const hook = renderHook(() => {
      const refs = useTestRefs();
      return { refs, steering: useSteering(refs, { requestWebcam, onAllDone, runTileLoop: vi.fn(), setTileInfo: vi.fn() }) };
    });
    return { ...hook, onAllDone };
  }

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  it('listens once the webcam is granted, and lets it go on reset; a second reset is harmless', async () => {
    const webcam = fakeWebcam();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { result } = renderSteering(async () => webcam.stream);
    act(() => result.current.steering.startSteering('a1b2c3d4e5f6'));
    expect(result.current.steering.steerState).toEqual({ status: 'requesting' });
    await waitFor(() => expect(result.current.steering.steerState).toEqual({ status: 'listening' }));

    act(() => {
      result.current.steering.resetSteering();
      result.current.steering.resetSteering();
    });
    expect(webcam.track.stop).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalled();
    expect(result.current.steering.steerState).toEqual({ status: 'off' });
    expect(result.current.steering.steeredProfile).toBeNull();
  });

  it('carries on one way when there is no webcam', async () => {
    const { result } = renderSteering(undefined);
    act(() => result.current.steering.startSteering('a1b2c3d4e5f6'));
    await waitFor(() => expect(result.current.steering.steerState).toEqual({ status: 'one-way', reason: 'unavailable' }));
  });

  it('releases the webcam and the steer timer on unmount', async () => {
    const webcam = fakeWebcam();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { result, unmount } = renderSteering(async () => webcam.stream);
    act(() => result.current.steering.startSteering('a1b2c3d4e5f6'));
    await waitFor(() => expect(result.current.steering.steerState).toEqual({ status: 'listening' }));
    unmount();
    expect(webcam.track.stop).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalled();
  });

  it('caps targetFps at 3 on finishSwitch when Safe mode or maxTargetFps is active', () => {
    const { result } = renderHook(() => {
      const refs = useTestRefs();
      return {
        refs,
        steering: useSteering(refs, {
          requestWebcam: undefined,
          onAllDone: vi.fn(),
          runTileLoop: vi.fn(),
          setTileInfo: vi.fn(),
          maxTargetFps: 3,
        }),
      };
    });
    const wrapper = document.createElement('div');
    const canvas = document.createElement('canvas');
    wrapper.appendChild(canvas);
    Object.defineProperty(wrapper, 'clientWidth', { value: 900, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    const plan = planStream(canvas, { multiCode: true, steer: true, density: 'fast', fps: 24, reducedMotion: true }).plan;
    expect(plan).not.toBeNull();
    if (!plan) return;

    result.current.refs.switchingRef.current = { plan, beacon: null, profile: 'fast' };
    act(() => result.current.steering.finishSwitch(plan.layout.id));
    expect(result.current.refs.targetFpsRef.current).toBe(3);
  });
});
