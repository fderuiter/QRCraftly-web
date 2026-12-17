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

import { loadFecModule } from './lib/fec/codec';
import { FountainReassembler } from './lib/fountain/reassembler';
import { parseKeyCode, parseKeyQr } from './lib/prism/words';

export interface FountainWorkerMessage {
  type: 'FOUNTAIN_DROPLET';
  /** Decoded QR text: a Prism frame or a key QR. */
  droplet: string;
}

export interface FountainBatchWorkerMessage {
  type: 'FOUNTAIN_DROPLETS';
  /** Decoded QR texts from one camera frame: Prism frames or key QRs. */
  droplets: string[];
}

export interface ClearWorkerMessage {
  type: 'CLEAR';
}

/** Ignore a session that already finished (from `COMPLETE.session`), e.g. after "Receive another". */
export interface IgnoreSessionMessage {
  type: 'IGNORE_SESSION';
  session: string;
}

/** The key code of a private transfer, as the person typed it. */
export interface SetKeyMessage {
  type: 'SET_KEY';
  code: string;
}

/** The person's answer to an offer to switch to another stream. */
export interface SwitchDecisionMessage {
  type: 'SWITCH_DECISION';
  session: string;
  accept: boolean;
}

export type FileReassemblyIncomingMessage =
  | FountainWorkerMessage
  | FountainBatchWorkerMessage
  | ClearWorkerMessage
  | IgnoreSessionMessage
  | SetKeyMessage
  | SwitchDecisionMessage;

/** Minimum interval between throttled PROGRESS messages (within 80–100 ms). */
const PROGRESS_THROTTLE_MS = 85;

type ProgressSnapshot = NonNullable<ReturnType<FountainReassembler['snapshot']>>;

let reassembler: FountainReassembler | null = null;
let finalizing = false;
let lastProgressAt: number | null = null;
let pendingProgress: ProgressSnapshot | null = null;
let progressTimer: ReturnType<typeof setTimeout> | null = null;
/** The outer code's module (#1141): undefined while it loads, null if this browser cannot load it. */
let fecModule: WebAssembly.Module | null | undefined;

// Load the outer code with the worker, so it is ready by the time a stream that uses it is in view.
loadFecModule().then(
  (module) => {
    fecModule = module;
    reassembler?.provideFecModule(module);
  },
  () => {
    fecModule = null;
    reassembler?.provideFecModule(null);
  }
);

function activeReassembler(): FountainReassembler {
  if (!reassembler) {
    reassembler = new FountainReassembler();
    if (fecModule !== undefined) reassembler.provideFecModule(fecModule);
  }
  return reassembler;
}

function post(message: Record<string, unknown>, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function clearPendingProgress(): void {
  if (progressTimer !== null) {
    clearTimeout(progressTimer);
    progressTimer = null;
  }
  pendingProgress = null;
}

function resetWorkerState(keepKey = false): void {
  // Reset rather than drop the reassembler: it remembers the finished session and ignores its frames.
  reassembler?.reset(keepKey);
  finalizing = false;
  clearPendingProgress();
  lastProgressAt = null;
}

function postProgress(snapshot: ProgressSnapshot): void {
  post({
    type: 'PROGRESS',
    progress: snapshot.progress,
    current: snapshot.resolved,
    total: snapshot.k,
    rank: snapshot.rank,
    dropletsReceived: snapshot.dropletsReceived,
  });
}

function flushProgress(snapshot?: ProgressSnapshot | null): void {
  const toSend = snapshot ?? pendingProgress;
  clearPendingProgress();
  if (!toSend) return;
  lastProgressAt = performance.now();
  postProgress(toSend);
}

function scheduleProgress(snapshot: ProgressSnapshot): void {
  const now = performance.now();
  if (lastProgressAt === null || now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
    clearPendingProgress();
    lastProgressAt = now;
    postProgress(snapshot);
    return;
  }
  pendingProgress = snapshot;
  if (progressTimer === null) {
    const remaining = Math.max(0, PROGRESS_THROTTLE_MS - (now - lastProgressAt));
    progressTimer = setTimeout(() => {
      progressTimer = null;
      if (!pendingProgress || finalizing) {
        pendingProgress = null;
        return;
      }
      const latest = pendingProgress;
      pendingProgress = null;
      lastProgressAt = performance.now();
      postProgress(latest);
    }, remaining);
  }
}

/** Posts what the reassembler wants the person to see: a message, a manifest, an offer. */
function postNotices(active: FountainReassembler): { flushedImmediate: boolean } {
  let flushedImmediate = false;
  const rejection = active.takeRejection();
  if (rejection) {
    flushProgress();
    post({ type: 'ERROR', error: rejection });
    flushedImmediate = true;
  }
  const manifest = active.takeManifest();
  if (manifest) {
    flushProgress();
    post({ type: 'MANIFEST', manifest, needsKey: active.needsKey });
    flushedImmediate = true;
  }
  const offer = active.takeSwitchOffer();
  if (offer) post({ type: 'SWITCH_OFFER', offer });
  return { flushedImmediate };
}

/** On completion, opens the files, verifies them and posts them. */
async function finishIfComplete(active: FountainReassembler): Promise<void> {
  if (finalizing || !active.isComplete) return;
  flushProgress();
  finalizing = true;
  let failed = false;
  try {
    const { files } = await active.finalize();
    const copies = files.map(({ data, header }) => ({
      buffer: new Uint8Array(data).buffer,
      handshake: {
        fileName: header.fileName || `received_file_${Date.now()}.bin`,
        fileSize: header.fileSize,
        mimeType: header.mimeType || 'application/octet-stream',
        sha256: header.sha256,
      },
      compression: header.compression,
    }));
    const transfer = copies.map((copy) => copy.buffer);
    const [first] = copies;
    post(
      files.length === 1
        ? { type: 'COMPLETE', ...first, session: active.finishedSessionKey }
        : { type: 'COMPLETE', files: copies, session: active.finishedSessionKey },
      transfer
    );
  } catch (err: unknown) {
    failed = true;
    flushProgress();
    post({ type: 'ERROR', error: err instanceof Error ? err.message : 'Reassembly failed' });
  } finally {
    // After a failed finalize the key stays, so the honest stream can still open (#1303).
    resetWorkerState(failed);
  }
}

/** Applies a key code: from the key box or from a key QR the camera read. */
async function handleKey(active: FountainReassembler, secret: Uint8Array | null): Promise<void> {
  if (!secret) {
    post({ type: 'KEY_STATUS', accepted: false });
    return;
  }
  const accepted = active.setKey(secret);
  post({ type: 'KEY_STATUS', accepted });
  postNotices(active);
  // The transfer may have finished while it waited for its key.
  await finishIfComplete(active);
}

/**
 * Feeds one or more frames from a camera frame to the stateless reassembler. Manifests, errors,
 * key statuses, switch offers and completions post immediately; progress updates are throttled.
 */
async function handleFrames(texts: readonly string[]): Promise<void> {
  if (finalizing || texts.length === 0) return;
  const active = activeReassembler();
  let latestSnapshot: ProgressSnapshot | null = null;

  for (const text of texts) {
    if (finalizing) return;
    const keySecret = parseKeyQr(text);
    if (keySecret) {
      if (latestSnapshot) {
        scheduleProgress(latestSnapshot);
        latestSnapshot = null;
      }
      await handleKey(active, keySecret);
      continue;
    }

    const snapshot = active.ingest(text);
    const { flushedImmediate } = postNotices(active);
    if (!snapshot) continue;

    if (active.isComplete) {
      flushProgress(snapshot);
      latestSnapshot = null;
      await finishIfComplete(active);
      return;
    }

    if (lastProgressAt === null || flushedImmediate) {
      flushProgress(snapshot);
      latestSnapshot = null;
    } else {
      latestSnapshot = snapshot;
    }
  }

  if (latestSnapshot) {
    scheduleProgress(latestSnapshot);
  }
}

self.onmessage = async (e: MessageEvent<FileReassemblyIncomingMessage>) => {
  const data = e.data;
  if (!data || typeof data !== 'object') return;

  try {
    if (data.type === 'CLEAR') {
      resetWorkerState();
      return;
    }
    const active = activeReassembler();
    if (data.type === 'IGNORE_SESSION') {
      active.ignoreSession(data.session);
      return;
    }
    if (data.type === 'SET_KEY') {
      await handleKey(active, parseKeyCode(data.code));
      return;
    }
    if (data.type === 'SWITCH_DECISION') {
      if (data.accept) active.acceptSwitch(data.session);
      else active.declineSwitch(data.session);
      postNotices(active);
      return;
    }
    if (data.type === 'FOUNTAIN_DROPLET') {
      await handleFrames([data.droplet]);
      return;
    }
    if (data.type === 'FOUNTAIN_DROPLETS') {
      await handleFrames(data.droplets);
    }
  } catch (err: unknown) {
    flushProgress();
    post({ type: 'ERROR', error: err instanceof Error && err.message ? err.message : 'Unknown reassembly error' });
  }
};
