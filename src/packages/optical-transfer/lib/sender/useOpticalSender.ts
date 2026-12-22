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


import type React from 'react';
import { useState, useEffect, useCallback, useReducer, useRef } from 'react';
import { verifyHandshakeFrame } from '../handshake';
import type { TransferStats } from '../contracts';
import { INITIAL_SENDER_STATE, senderReducer } from './machine';
import { useSenderRefs } from './senderRefs';
import type { TransferFrame, UseOpticalSenderOptions } from './senderTypes';
import { useFrameLoop } from './useFrameLoop';
import { planStream, SAFE_STEERING_MAX_FPS, useSenderSettings } from './useSenderSettings';
import { useSliceWorker } from './useSliceWorker';
import { useSteering } from './useSteering';
import { formatMegabytes } from './workers';

/** Shown when wallet-compatible mode is asked to send several files. */
const WALLET_ONE_FILE = 'Wallet-compatible mode sends one file at a time. Pick a single file, or turn the mode off.';

const HANDSHAKE_FAILURE_SUFFIX = 'failed scannability check. Transfer playback remains paused. Try the Reliable density.';

/** Metadata key for deduplicating picked/dropped files without reading file bytes into memory. */
function fileMetadataKey(file: File): string {
  return `${file.name}\0${file.size}\0${file.lastModified}`;
}

/** Appends files not already present by name, byte size, and lastModified timestamp. */
function appendUniqueFiles(existing: readonly File[], incoming: readonly File[]): File[] {
  const seen = new Set(existing.map(fileMetadataKey));
  const merged = [...existing];
  for (const file of incoming) {
    const key = fileMetadataKey(file);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(file);
    }
  }
  return merged;
}

/**
 * Headless React hook to coordinate asynchronous file slicing, animation playback,
 * flow-control feedback, and pre-allocated frame memory pooling for the sender.
 * It composes the slice worker, the frame loops, steering and the settings (#1511) with the phase reducer.
 */
export function useOpticalSender({
  renderFrame,
  verifyFrame = verifyHandshakeFrame,
  requestWebcam,
  reducedMotion = false,
}: UseOpticalSenderOptions) {
  const [{ phase }, dispatch] = useReducer(senderReducer, INITIAL_SENDER_STATE);
  const [selectedFiles, setSelectedFilesState] = useState<File[]>([]);
  const setSelectedFiles = useCallback((files: File[]) => {
    setSelectedFilesState(files);
    dispatch({ type: files.length > 0 ? 'select' : 'clear' });
  }, []);
  const appendSelectedFiles = useCallback((incoming: File[]) => {
    if (incoming.length === 0) return;
    setSelectedFilesState((previous) => appendUniqueFiles(previous, incoming));
    dispatch({ type: 'select' });
  }, []);
  const selectedFile = selectedFiles[0] ?? null;
  const setSelectedFile = useCallback((file: File | null) => setSelectedFiles(file ? [file] : []), [setSelectedFiles]);
  // The flags below are read from the phase, so they cannot disagree.
  const isTransferring = phase === 'transmitting' || phase === 'paused';
  /** True while a running stream is paused: the last frame stays on screen and nothing animates (#1148). */
  const isPaused = phase === 'paused';
  const isVerifyingHandshake = phase === 'verifying';
  /** True when the sender stopped because every receiver it could see had the file. */
  const autoStopped = phase === 'autoStopped';
  const [handshakeError, setHandshakeError] = useState<string | null>(null);
  const [handshakeErrorKind, setHandshakeErrorKind] = useState<'start' | 'paused' | null>(null);
  const [handshakeVerified, setHandshakeVerified] = useState(false);
  const [transferFile, setTransferFile] = useState({ fileName: '', fileSize: 0, startTime: 0 });

  const [motionConfirmed, setMotionConfirmed] = useState(false);
  useEffect(() => {
    if (!reducedMotion) setMotionConfirmed(false);
  }, [reducedMotion]);

  const refs = useSenderRefs(renderFrame, verifyFrame);
  const { canvasRef, framePoolRef, passCountRef, isTransferringRef, isPausedRef, isVerifyingHandshakeRef, settingsLockedRef } = refs;
  const settingsLocked = isTransferring || isVerifyingHandshake;
  const settings = useSenderSettings(settingsLocked, settingsLockedRef, { reducedMotion, motionConfirmed });
  const { isPrivate, density, outerCode, multiCode, steer, walletCompat, fps } = settings;
  const loop = useFrameLoop(refs);
  const { telemetry, runTileLoop, play, freeze, setTileInfo, resetPlayback } = loop;
  const { tileInfo } = loop;

  useEffect(() => {
    refs.renderFrameRef.current = renderFrame;
    refs.verifyFrameRef.current = verifyFrame;
    isTransferringRef.current = isTransferring;
    isVerifyingHandshakeRef.current = isVerifyingHandshake;
    refs.fpsRef.current = fps;
  }, [refs, renderFrame, verifyFrame, isTransferring, isVerifyingHandshake, fps, isTransferringRef, isVerifyingHandshakeRef]);

  // Set below; the steering's auto-stop and the worker's error both end the stream through it.
  const teardownBox = useRef<() => void>(() => {});
  const autoStop = useCallback(() => {
    teardownBox.current();
    dispatch({ type: 'autoStop' });
  }, [teardownBox]);
  const steering = useSteering(refs, {
    requestWebcam,
    onAllDone: autoStop,
    runTileLoop,
    setTileInfo,
    maxTargetFps: reducedMotion || fps <= SAFE_STEERING_MAX_FPS ? SAFE_STEERING_MAX_FPS : null,
  });
  const { setSteeredProfile, resetSteering } = steering;

  /** Runs the scannability gate on the first frame, then starts or refuses playback. */
  const gateFirstFrame = async (frame: TransferFrame) => {
    isVerifyingHandshakeRef.current = false;
    // The run and the worker being checked, noted before the wait: a check that settles after a
    // stop, an error, a restart or an unmount changes nothing (#1701).
    const run = refs.runRef.current;
    const checkedWorker = refs.workerRef.current;
    // The first frame is checked as it will be shown. Tiles are painted by the sender itself, so they skip the check.
    let isScannable: boolean;
    try {
      isScannable = refs.tilePlanRef.current ? true : await refs.verifyFrameRef.current(frame);
    } catch {
      // A check that broke cannot vouch for the frame.
      isScannable = false;
    }
    if (run !== refs.runRef.current) return;

    if (isScannable) {
      setHandshakeVerified(true);
      setHandshakeError(null);
      setHandshakeErrorKind(null);
      dispatch({ type: 'handshakeOk' });
      isTransferringRef.current = true;
      play();
      return;
    }
    setHandshakeVerified(false);
    setHandshakeErrorKind('paused');
    setHandshakeError(`Transfer QR frame ${HANDSHAKE_FAILURE_SUFFIX}`);
    dispatch({ type: 'handshakeFailed' });
    isTransferringRef.current = false;
    // Only the worker that made the refused frame is ended.
    if (refs.workerRef.current === checkedWorker) worker.terminate();
  };

  const worker = useSliceWorker(refs, {
    onSteerable: steering.startSteering,
    onSwitched: steering.finishSwitch,
    onFirstFrame: (frame) => void gateFirstFrame(frame),
    onError: (message) => {
      const wasTransferring = isTransferringRef.current;
      teardownBox.current();
      setHandshakeErrorKind(wasTransferring ? 'paused' : 'start');
      setHandshakeError(message);
      dispatch({ type: 'error' });
    },
  });
  const { showKeyQr, hideKeyQr, setFountainInfo, ensureWorker, post, stop: stopWorker } = worker;

  /** Ends whatever plays or starts and resets the stream; the caller says why with its own event. */
  const teardown = useCallback(() => {
    isTransferringRef.current = false;
    isPausedRef.current = false;
    isVerifyingHandshakeRef.current = false;
    settingsLockedRef.current = false;
    setHandshakeError(null);
    setHandshakeErrorKind(null);
    setHandshakeVerified(false);
    hideKeyQr();
    refs.runRef.current += 1;
    resetSteering();
    stopWorker();
    resetPlayback();
  }, [refs, isTransferringRef, isPausedRef, isVerifyingHandshakeRef, settingsLockedRef, hideKeyQr, resetSteering, stopWorker, resetPlayback]);
  useEffect(() => {
    teardownBox.current = teardown;
  }, [teardownBox, teardown]);
  // An unmount ends the run, so a check still pending does nothing afterwards.
  useEffect(() => () => {
    refs.runRef.current += 1;
    isTransferringRef.current = false;
    isVerifyingHandshakeRef.current = false;
  }, [refs, isTransferringRef, isVerifyingHandshakeRef]);

  const stopTransfer = useCallback(() => {
    teardown();
    dispatch({ type: 'stop' });
  }, [teardown]);

  const startTransfer = useCallback(() => {
    if (selectedFiles.length === 0) return;

    const wasConfirmingMotion = phase === 'confirmingMotion';
    stopTransfer();
    // From the motion confirm this is the confirmed start; from anywhere else, a plain one.
    if (wasConfirmingMotion) setMotionConfirmed(true);
    dispatch({ type: 'confirmMotion' });
    dispatch({ type: 'start', reducedMotion: false });

    isVerifyingHandshakeRef.current = true;
    settingsLockedRef.current = true;
    setHandshakeError(null);
    setHandshakeErrorKind(null);
    setHandshakeVerified(false);
    setFountainInfo(null);

    refs.currentPlayIndexRef.current = 0;
    passCountRef.current = 1;
    framePoolRef.current.clear();
    refs.lastFrameTimeRef.current = performance.now();
    refs.lastRenderSuccessTimeRef.current = performance.now();

    setTransferFile({
      fileName: selectedFiles.length > 1 ? `${selectedFiles.length} files` : selectedFiles[0].name,
      fileSize: selectedFiles.reduce((sum, item) => sum + item.size, 0),
      startTime: Date.now(),
    });

    const isWallet = walletCompat && !isPrivate;
    if (isWallet && selectedFiles.length > 1) {
      isVerifyingHandshakeRef.current = false;
      settingsLockedRef.current = false;
      dispatch({ type: 'handshakeFailed' });
      setHandshakeErrorKind('start');
      setHandshakeError(WALLET_ONE_FILE);
      return;
    }

    ensureWorker();

    const { plan, beacon, profile, targetFps } = isWallet
      ? { plan: null, beacon: null, profile: null, targetFps: null }
      : planStream(canvasRef.current, { multiCode, steer, density, fps: refs.fpsRef.current, reducedMotion });
    refs.tilePlanRef.current = plan;
    refs.beaconPlanRef.current = beacon;
    refs.holdRef.current = 1;
    if (plan) setTileInfo({ layout: plan.layout.id, hold: null, refreshHz: null });
    refs.profileRef.current = profile;
    refs.targetFpsRef.current = targetFps;
    setSteeredProfile(profile);

    const files = selectedFiles.length > 1 ? { files: selectedFiles } : { file: selectedFiles[0] };
    post({
      type: 'START',
      payload: {
        ...files,
        fps: refs.fpsRef.current,
        density,
        private: isPrivate,
        outerCode,
        wallet: isWallet || undefined,
        tiles: plan?.layout.id,
        beacon: refs.beaconPlanRef.current ?? undefined,
        steer: profile !== null,
      },
    });
  }, [refs, phase, selectedFiles, density, isPrivate, outerCode, multiCode, steer, walletCompat, reducedMotion, stopTransfer, setFountainInfo, ensureWorker, post, canvasRef, framePoolRef, passCountRef, isVerifyingHandshakeRef, settingsLockedRef, setTileInfo, setSteeredProfile]);

  /** Under reduced motion, asks once more before the stream flashes; the confirmed start is `startTransfer`. */
  const askToStart = useCallback(() => dispatch({ type: 'start', reducedMotion: true }), []);
  const cancelMotion = useCallback(() => dispatch({ type: 'cancelMotion' }), []);

  /** Freezes the stream on its current frame at once. Escape and the Pause button call this. */
  const pauseTransfer = useCallback(() => {
    if (!isTransferringRef.current || isPausedRef.current) return;
    isPausedRef.current = true;
    dispatch({ type: 'pause' });
    freeze();
  }, [isTransferringRef, isPausedRef, freeze]);

  /** Carries on from the frame where the stream was paused. */
  const resumeTransfer = useCallback(() => {
    if (!isTransferringRef.current || !isPausedRef.current) return;
    isPausedRef.current = false;
    dispatch({ type: 'resume' });
    refs.lastFrameTimeRef.current = performance.now();
    refs.lastRenderSuccessTimeRef.current = performance.now();
    play();
  }, [refs, isTransferringRef, isPausedRef, play]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (fileList && fileList.length > 0) {
      appendSelectedFiles(Array.from(fileList));
      stopTransfer();
    }
    if (e.target) {
      e.target.value = '';
    }
  };

  const simulate50MBFile = () => {
    const dummyBlob = new Blob([new Uint8Array(50 * 1024 * 1024)], { type: 'application/octet-stream' });
    const dummyFile = new File([dummyBlob], 'simulation_50mb_payload.bin', { type: 'application/octet-stream' });
    setSelectedFile(dummyFile);
    stopTransfer();
  };

  // The frame pool is the transfer's own memory: one preallocated buffer that only grows when
  // every slot is live at once. Report its real size instead of an estimate.
  const transferStats: TransferStats = {
    ...transferFile,
    frameBufferMemory: formatMegabytes(isTransferring ? worker.frameBufferBytes : 0),
  };

  // The same shape as before the split; `settings` holds the six switches, the frame rate and their setters.
  return {
    ...settings,
    selectedFile, selectedFiles, setSelectedFile, setSelectedFiles, appendSelectedFiles,
    keyFrame: worker.keyFrame, keyCanvasRef: worker.keyCanvasRef, showKeyQr, hideKeyQr,
    phase, isTransferring, isPaused, isVerifyingHandshake, settingsLocked, handshakeVerified, handshakeError, handshakeErrorKind, autoStopped,
    telemetry,
    get progress() {
      return telemetry.getSnapshot().progress;
    },
    get currentFrameIndex() {
      return telemetry.getSnapshot().currentFrameIndex;
    },
    get currentPass() {
      return telemetry.getSnapshot().currentPass;
    },
    tileInfo,
    totalFrames: worker.totalFrames, fountainInfo: worker.fountainInfo,
    steerState: steering.steerState, steeredProfile: steering.steeredProfile, steeringReceivers: steering.steeringReceivers,
    framePoolRef, transferStats, canvasRef,
    startTransfer, askToStart, cancelMotion, stopTransfer, pauseTransfer, resumeTransfer, handleFileChange, simulate50MBFile,
  };
}
