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

/**
 * The Prism wire format, its codecs and the transfer machinery (#1602): fountain and outer
 * codes, CBOR, Bytewords, Base45, frames, manifests, sessions, bundles, keys and the receiver,
 * then the sender and receiver state machines, the handshake gate, the frame pool, progress and
 * camera helpers. For tests and tools; the app uses the pieces it needs through index.ts and
 * client.ts.
 */

export { FountainEncoder } from './lib/fountain/encoder';
export { FountainDecoder } from './lib/fountain/decoder';
export { FecEncoder, FecDecoder, type FecLayout, type FecSymbol, type FecEncoderOptions } from './lib/fec/codec';
export type { GF2Equation, GF2Solution } from './lib/fountain/gf2';
export { cborEncode, type CborValue } from './lib/fountain/cbor';
export type { DropletMetadata, FountainDroplet, FountainEncoderOptions } from './lib/fountain/contracts';
export type { FountainSessionHeader, TransferCompression, TransferDensityProfile, StreamErrorCorrection } from './lib/fountain/session';
export type { FountainProgress } from './lib/fountain/reassembler';
export { encodeFeedbackFrame, decodeFrame, type PrismFrame, type FeedbackLayer, type FeedbackReport, type FrameRejection, type FrameDecodeResult } from './lib/prism/frame';
export type { PrismManifest, PrismFileEntry, ManifestResult, ManifestRejection } from './lib/prism/manifest';
export { PrismStream, type PrismStreamOptions, type RestreamOptions, type PrismSessionOptions } from './lib/prism/session';
export type { BundleSource, BundleFile } from './lib/prism/bundle';
export type { PrivateKeys } from './lib/prism/crypto';
export { PrismReceiver } from './lib/prism/receiver';
export type { HandshakeVerifierDeps, HandshakeCheckRequest, HandshakeFrameVerifier } from './lib/handshake';
export type { HandshakeInfo, TransferStats } from './lib/contracts';
export type { DurationStyle } from './lib/format';
export type { TransferProgress } from './lib/progress';
export type { UploadedFile } from './lib/receiver/videoFile';
export type { SenderEvent, SenderState } from './lib/sender/machine';
export type { ReceiverMode, ReceiverEvent, ReceiverState } from './lib/receiver/machine';
