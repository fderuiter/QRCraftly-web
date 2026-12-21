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

import { bytesToHex, sha256Hex } from '@/packages/core/encoding';
import { loadQrEncoder, type QrEccLetter, type QrSymbolEncoder } from '@/packages/qr-matrix/encoder';
import { loadFecModule } from './lib/fec/codec';
import { MAX_BCUR_FRAGMENTS } from './lib/limits';
import { ALPHANUMERIC_CAPACITY, TRANSFER_DENSITY_PROFILES, resolveTransferDensity, type StreamErrorCorrection } from './lib/fountain/session';
import { SWITCHABLE_SYMBOL_SIZE } from './lib/feedback/controller';
import { TILE_LAYOUTS, tileFrameCapacity, type TileLayout, type TileLayoutId } from './lib/multicode/layout';
import { FRAME_OVERHEAD } from './lib/prism/frame';
import { BEACON_MANIFEST_INTERVAL, beaconStreamStart, beaconSymbolsFor } from './lib/prism/session';
import { createPrismBundleSession, createPrismSession, type PrismSession, type PrismStream } from './lib/prism/session';
import { keyQrText, parseKeyCode } from './lib/prism/words';
import { encodeStreamFrame, streamVersionOf } from './lib/sender/streamSymbols';
import type {
  BeaconPlan,
  FountainInitInfo,
  SliceStartPayload,
  SliceWorkerIncomingMessage,
  SliceWorkerOutgoingMessage,
} from './lib/contracts';

/**
 * Characters a multipart UR adds around its fragment, at most: `UR:BYTES/` (9), a sequence
 * `<seq>-<n>/` of up to 22, and the Bytewords of the CBOR part header (up to 24 bytes) and its
 * CRC-32 (4 bytes), at two letters a byte.
 */
const UR_PART_OVERHEAD_CHARS = 9 + 22 + 2 * (24 + 4);

/** Shown when a file needs more BC-UR fragments than a receiver accepts (#1302). */
const WALLET_TOO_LARGE =
  'This file is too large for wallet-compatible mode at this density. Choose a faster density, or turn wallet-compatible mode off.';

/** Largest BC-UR fragment whose part still fits a QR code of this version and ECC in alphanumeric mode. */
function walletFragmentLength(ecc: StreamErrorCorrection, version: number): number {
  return Math.max(1, Math.floor((ALPHANUMERIC_CAPACITY[ecc][version - 1] - UR_PART_OVERHEAD_CHARS) / 2));
}

let file: Blob | null = null;
let totalFrames = 0; // K: the first pass; the stream is rateless and runs past it
let nextIndexToGenerate = 0;
let lastAckedIndex = -1;
let errorCorrectionLevel: QrEccLetter = 'Q';
/** The multi-code layout of the running transfer (#1142): every frame is a tile of its fixed version. */
let tileLayout: TileLayout | null = null;
/** The beacons of the running multi-rate transfer (#1143), and where they start in their stream. */
let beacons: { plan: BeaconPlan; stream: PrismStream; start: number } | null = null;
/** Beacons generated since the stream (or its last switch) started. */
let beaconsGenerated = 0;
/** The running session when the receiver may steer it (#1146), so SWITCH can rebuild its streams. */
let steered: PrismSession | null = null;
/** The QR encoder, loaded when the worker starts and awaited by the first START. */
let encoder: QrSymbolEncoder | null = null;
let currentSessionId = 0;
let activeGeneratingSessionId = 0;
let fileSHA256 = '';
let lookaheadLimit = 3;
let stream: PrismStream | null = null;
/** Active BC-UR encoder when streaming in wallet-compatible mode (#1149); null for Prism streams. */
let walletEncoder: { nextPart(): string } | null = null;
/** The version every frame of a single-code stream is drawn at, so the code never changes size (#1306). */
let streamVersion = 0;
/** Text of the key QR of the running private transfer; null for a plain one. */
let keyQr: string | null = null;

// Start loading the encoder with the worker; a failed load is retried by the next START.
loadQrEncoder().catch(() => undefined);

/**
 * The outer code's module, loaded on the first transfer that asks for it; null if it cannot load.
 * wasm-runtime caches the compile and forgets a failure, so a later transfer retries.
 */
function outerCodeModule(): Promise<WebAssembly.Module | null> {
  return loadFecModule().catch(() => null);
}

// Keyed by the Blob/File instance so a cached hash can never be reused for different content.
const hashCache = new WeakMap<Blob, string>();

function post(message: SliceWorkerOutgoingMessage, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The path a file is announced under: its place in a picked folder, or its name. */
function pathOf(blob: Blob): string {
  return blob instanceof File && blob.webkitRelativePath ? blob.webkitRelativePath : fileNameOf(blob);
}

function fileNameOf(blob: Blob): string {
  return blob instanceof File && blob.name ? blob.name : 'file';
}

/**
 * Generates the QR module matrix for one frame and posts it (zero-copy).
 */
function generateFrame(index: number, sessionId: number): void {
  const activeWallet = walletEncoder;
  const active = stream;
  if (sessionId !== currentSessionId || (!active && !activeWallet) || !encoder) return;

  try {
    let qr: { modules: { size: number; data: Uint8Array } };
    if (activeWallet) {
      const text = activeWallet.nextPart().toUpperCase();
      qr = encoder.create(text, { errorCorrectionLevel, version: streamVersion });
    } else if (active) {
      // Every frame shares one version, so a short manifest frame is the same size as a data frame.
      const text = active.frameText(index);
      qr = tileLayout
        ? encoder.create(text, { errorCorrectionLevel, version: tileLayout.version })
        : encodeStreamFrame(encoder, text, errorCorrectionLevel, streamVersion);
    } else {
      return;
    }
    const { size, data } = qr.modules;
    if (sessionId !== currentSessionId) return;

    const transferableData = new Uint8Array(data);
    post({ type: 'FRAME', index, total: totalFrames, size, data: transferableData }, [transferableData.buffer]);
  } catch (err: unknown) {
    if (sessionId !== currentSessionId) return;
    post({ type: 'ERROR', message: `Failed to generate frame ${index}: ${errorMessage(err)}` });
    return;
  }
  // The last tile of every (every - 1)th dense display frame is followed by a beacon.
  if (!beacons || !tileLayout || index % tileLayout.tiles !== tileLayout.tiles - 1) return;
  const denseFrames = Math.floor(index / tileLayout.tiles) + 1;
  if (denseFrames % (beacons.plan.every - 1) === 0) generateBeacon(denseFrames / (beacons.plan.every - 1) - 1, sessionId);
}

/** Generates beacon `index` and posts it (zero-copy). */
function generateBeacon(index: number, sessionId: number): void {
  const active = beacons;
  if (sessionId !== currentSessionId || !active || !encoder) return;
  try {
    const { size, data } = encoder.create(active.stream.frameText(active.start + index), { errorCorrectionLevel: 'L', version: active.plan.version }).modules;
    const matrix = new Uint8Array(data);
    beaconsGenerated = Math.max(beaconsGenerated, index + 1);
    post({ type: 'BEACON', index, size, data: matrix }, [matrix.buffer]);
  } catch (err: unknown) {
    post({ type: 'ERROR', message: `Failed to generate beacon ${index}: ${errorMessage(err)}` });
  }
}

/** A beacon plan from the page, kept only when it fits the layout: a larger code, every 2nd to 64th frame. */
function validBeaconPlan(plan: BeaconPlan | undefined, layout: TileLayout | null): BeaconPlan | null {
  if (!plan || !layout) return null;
  const { version, every } = plan;
  if (!Number.isInteger(version) || version <= layout.version || version > 40) return null;
  if (!Number.isInteger(every) || every < 2 || every > 64) return null;
  return { version, every };
}

/** Symbols of `symbolSize` bytes that fill one tile of a QR version at ECC L. */
function tileSymbols(version: number, symbolSize: number): number {
  return Math.max(1, Math.floor((tileFrameCapacity(version) - FRAME_OVERHEAD) / symbolSize));
}

/** Frames held ahead of the one shown: every tile takes a frame per display frame. */
function lookaheadFor(fps: number, layout: TileLayout | null): number {
  return Math.min(16, Math.max(3, Math.ceil(fps * 0.2))) * (layout?.tiles ?? 1);
}

let currentFps = 15;

/**
 * Generates frames up to lastAckedIndex + lookaheadLimit. The stream is rateless, so it never ends
 * on its own; it runs until STOP.
 */
async function processPipeline(sessionId: number): Promise<void> {
  if (sessionId !== currentSessionId || (!stream && !walletEncoder)) return;
  if (activeGeneratingSessionId === sessionId) return;

  activeGeneratingSessionId = sessionId;
  try {
    while (sessionId === currentSessionId && nextIndexToGenerate <= lastAckedIndex + lookaheadLimit) {
      const currentIndex = nextIndexToGenerate;
      nextIndexToGenerate++;
      generateFrame(currentIndex, sessionId);
      // Give ACK and STOP messages a turn between frames.
      await Promise.resolve();
    }
  } finally {
    if (activeGeneratingSessionId === sessionId) {
      activeGeneratingSessionId = 0;
    }
  }
}

async function handleStart(payload: SliceStartPayload | undefined): Promise<void> {
  currentSessionId++;
  const sessionId = currentSessionId;

  const sources = payload?.files && payload.files.length > 0 ? payload.files : payload?.file ? [payload.file] : [];
  const source = sources[0] ?? null;
  file = source;
  stream = null;
  walletEncoder = null;
  keyQr = null;

  const fps = payload?.fps || 15;
  currentFps = fps;
  const isWallet = payload?.wallet === true && payload?.private !== true;
  const requestedTiles = isWallet ? undefined : payload?.tiles;
  tileLayout = requestedTiles && Object.hasOwn(TILE_LAYOUTS, requestedTiles) ? TILE_LAYOUTS[requestedTiles] : null;
  const beaconPlan = validBeaconPlan(isWallet ? undefined : payload?.beacon, tileLayout);
  beacons = null;
  beaconsGenerated = 0;
  steered = null;
  // A steered stream shares one symbol size across the layouts it may switch between.
  const steer = payload?.steer === true && tileLayout !== null;
  lookaheadLimit = lookaheadFor(fps, tileLayout);

  if (!source) {
    post({ type: 'ERROR', message: 'No file provided' });
    return;
  }

  if (isWallet) {
    try {
      const density = resolveTransferDensity(payload?.density);
      const profile = TRANSFER_DENSITY_PROFILES[density];
      errorCorrectionLevel = profile.errorCorrectionLevel;
      streamVersion = profile.maxVersion;
      const [loadedEncoder, { BcUrEncoder }, buffer] = await Promise.all([
        loadQrEncoder(),
        import('./lib/bcur/encoder'),
        source.arrayBuffer(),
      ]);
      if (sessionId !== currentSessionId) return;
      encoder = loadedEncoder;
      const bytes = new Uint8Array(buffer);
      const bcur = BcUrEncoder.forBytes(bytes, walletFragmentLength(errorCorrectionLevel, streamVersion));
      if (bcur.fragmentCount > MAX_BCUR_FRAGMENTS) {
        file = null;
        post({ type: 'ERROR', message: WALLET_TOO_LARGE });
        return;
      }
      walletEncoder = bcur;
      totalFrames = bcur.fragmentCount;
      fileSHA256 = '';
      nextIndexToGenerate = 0;
      lastAckedIndex = -1;
      post({
        type: 'PROGRESS',
        index: 0,
        total: totalFrames,
        fileName: fileNameOf(source),
        fileSize: bytes.length,
      });
    } catch (err: unknown) {
      if (sessionId !== currentSessionId) return;
      file = null;
      post({ type: 'ERROR', message: `Encoding failed: ${errorMessage(err)}` });
      return;
    }
    await processPipeline(sessionId);
    return;
  }

  let info: FountainInitInfo;
  let totalSize = 0;
  try {
    encoder = await loadQrEncoder();
    if (sessionId !== currentSessionId) return;
    const density = resolveTransferDensity(payload?.density);
    const profile = TRANSFER_DENSITY_PROFILES[density];
    // Frames use the density's ECC, not the page's appearance ECC. Tiles are large codes at ECC L.
    errorCorrectionLevel = tileLayout ? 'L' : profile.errorCorrectionLevel;
    // Without the module (an old browser) the transfer goes out with the LT code, which every receiver reads.
    const module = payload?.outerCode === 'fec' ? await outerCodeModule() : null;
    if (sessionId !== currentSessionId) return;
    const sessionOptions = {
      fileName: fileNameOf(source),
      mimeType: source.type,
      errorCorrectionLevel,
      maxVersion: profile.maxVersion,
      private: payload?.private === true,
      fecModule: module ?? undefined,
      tile: tileLayout && steer ? { symbolSize: SWITCHABLE_SYMBOL_SIZE, symbolsPerFrame: tileSymbols(tileLayout.version, SWITCHABLE_SYMBOL_SIZE) } : (tileLayout ?? undefined),
      beaconVersion: beaconPlan?.version,
    };

    let session: PrismSession;
    if (sources.length === 1 && !sessionOptions.private) {
      const bytes = new Uint8Array(await source.arrayBuffer());
      if (sessionId !== currentSessionId) return;
      totalSize = bytes.length;
      const cachedHash = hashCache.get(source);
      fileSHA256 = cachedHash ?? (await sha256Hex(bytes));
      if (sessionId !== currentSessionId) return;
      hashCache.set(source, fileSHA256);
      session = await createPrismSession(bytes, { ...sessionOptions, sha256: fileSHA256 });
    } else {
      const loaded = [];
      for (const item of sources) {
        loaded.push({ path: pathOf(item), mimeType: item.type, data: new Uint8Array(await item.arrayBuffer()) });
        if (sessionId !== currentSessionId) return;
      }
      totalSize = loaded.reduce((sum, item) => sum + item.data.length, 0);
      fileSHA256 = '';
      session = await createPrismBundleSession(loaded, sessionOptions);
    }
    if (sessionId !== currentSessionId) return;
    stream = session.stream;
    streamVersion = tileLayout ? tileLayout.version : streamVersionOf(session.stream, errorCorrectionLevel);
    totalFrames = session.stream.k;
    if (beaconPlan && session.beacon) {
      beacons = { plan: beaconPlan, stream: session.beacon, start: beaconStreamStart(session.stream.k, session.beacon.symbolsPerFrame) };
    }
    if (steer) steered = session;
    if (session.keyCode) keyQr = keyQrText(parseKeyCode(session.keyCode) ?? new Uint8Array(0));
    info = {
      k: session.stream.k,
      density,
      symbolSize: session.symbolSize,
      compression: session.manifest.compression,
      messageLength: session.manifest.transferLength,
      fingerprint: session.stream.fingerprint,
      fileCount: sources.length,
      keyCode: session.keyCode,
      outerCode: session.outerCode,
      tiles: tileLayout?.id ?? null,
      beacon: beacons?.plan ?? null,
      sessionId: bytesToHex(session.stream.sessionId),
      steerable: steered !== null,
    };
  } catch (err: unknown) {
    if (sessionId !== currentSessionId) return;
    post({ type: 'ERROR', message: `Encoding failed: ${errorMessage(err)}` });
    return;
  }

  nextIndexToGenerate = 0;
  lastAckedIndex = -1;

  post({
    type: 'PROGRESS',
    index: 0,
    total: totalFrames,
    fileName: sources.length > 1 ? `${sources.length} files` : fileNameOf(source),
    fileSize: totalSize,
  });
  post({ type: 'INITIALIZED', totalFrames, sha256: fileSHA256, fountain: info });

  await processPipeline(sessionId);
}

/**
 * Posts the module matrix of the key QR, a code with room to spare so a phone reads it from across a desk.
 * @param revealId - The hold that asked for it, echoed so the sender can tell a late answer (#1698).
 */
function postKeyQr(revealId: number): void {
  if (!keyQr || !encoder) return;
  try {
    const { size, data } = encoder.create(keyQr, { errorCorrectionLevel: 'M' }).modules;
    const matrix = new Uint8Array(data);
    post({ type: 'KEY_FRAME', revealId, size, data: matrix }, [matrix.buffer]);
  } catch (err: unknown) {
    post({ type: 'ERROR', message: `Failed to generate the key code: ${errorMessage(err)}` });
  }
}

/**
 * Changes the layout of a steered transfer (#1146). The new streams belong to the same session and
 * start past the symbols already shown, so a receiver keeps everything it has and gets nothing twice.
 */
async function handleSwitch(payload: { tiles?: TileLayoutId; beacon?: BeaconPlan } | undefined): Promise<void> {
  const session = steered;
  const id = payload?.tiles;
  if (!session || !stream || !id || !Object.hasOwn(TILE_LAYOUTS, id)) return;
  const layout = TILE_LAYOUTS[id];
  const plan = validBeaconPlan(payload?.beacon, layout);
  const shownDense = stream.symbolsBefore(lastAckedIndex + 1);
  const shownBeacons = beacons ? beacons.stream.symbolsBefore(beacons.start + beaconsGenerated) : null;

  currentSessionId++;
  const sessionId = currentSessionId;
  tileLayout = layout;
  stream = session.restream({ symbolsPerFrame: tileSymbols(layout.version, session.symbolSize), startSymbol: shownDense });
  beacons = null;
  if (plan) {
    const beaconSymbols = beaconSymbolsFor(plan.version, session.symbolSize);
    // The first beacons of a transfer start past the source symbols; later ones carry on from the last.
    const startSymbol = shownBeacons ?? beaconStreamStart(session.stream.k, beaconSymbols) * beaconSymbols;
    beacons = { plan, stream: session.restream({ symbolsPerFrame: beaconSymbols, manifestInterval: BEACON_MANIFEST_INTERVAL, beacon: true, startSymbol }), start: 0 };
  }
  beaconsGenerated = 0;
  nextIndexToGenerate = 0;
  lastAckedIndex = -1;
  activeGeneratingSessionId = 0;
  lookaheadLimit = lookaheadFor(currentFps, layout);
  post({ type: 'SWITCHED', tiles: layout.id, beacon: beacons?.plan ?? null });
  await processPipeline(sessionId);
}

async function handleAck(index: number | undefined): Promise<void> {
  if (!file) return;
  if (typeof index !== 'number' || index <= lastAckedIndex || index >= nextIndexToGenerate) return;
  lastAckedIndex = index;
  post({ type: 'PROGRESS', index: lastAckedIndex + 1, total: totalFrames });
  await processPipeline(currentSessionId);
}

function handleStop(): void {
  currentSessionId++;
  file = null;
  stream = null;
  walletEncoder = null;
  keyQr = null;
  tileLayout = null;
  beacons = null;
  beaconsGenerated = 0;
  steered = null;
  nextIndexToGenerate = 0;
  lastAckedIndex = -1;
  totalFrames = 0;
  fileSHA256 = '';
  activeGeneratingSessionId = 0;
  lookaheadLimit = 3;
}

self.onmessage = async (e: MessageEvent<SliceWorkerIncomingMessage | null>) => {
  const message = e.data;
  if (!message) return;

  switch (message.type) {
    case 'START':
      await handleStart(message.payload);
      break;
    case 'ACK':
      await handleAck(message.payload?.index);
      break;
    case 'HEAL': {
      if (!file) break;
      const requested = message.payload?.lastAckedIndex;
      if (typeof requested === 'number') {
        const boundedAck = Math.min(requested, nextIndexToGenerate - 1);
        if (boundedAck >= -1) {
          lastAckedIndex = Math.max(lastAckedIndex, boundedAck);
        }
      }
      await processPipeline(currentSessionId);
      break;
    }
    case 'KEY_QR':
      postKeyQr(message.revealId);
      break;
    case 'SWITCH':
      await handleSwitch(message.payload);
      break;
    case 'STOP':
      handleStop();
      break;
    default:
      break;
  }
};
