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
 * Optical Transfer Engine — React entry point.
 * Thin hooks over the slice and reassembly workers. App capabilities (frame rendering, camera,
 * file saving) are injected by the caller; the package never imports the app layers.
 */

export { useOpticalSender } from './lib/sender/useOpticalSender';
export {
  useSenderTelemetry,
  type SenderTelemetrySnapshot,
  type SenderTelemetryStore,
} from './lib/sender/telemetryStore';
// The sender's parts (#1511), composed by `useOpticalSender`. Exported so each can be tested on its own.
export type { SenderRefs } from './lib/sender/senderRefs';
export type { SliceWorkerEvents } from './lib/sender/useSliceWorker';
export type { SteeringOptions } from './lib/sender/useSteering';
export type { StreamPlan } from './lib/sender/useSenderSettings';
export {
  type UseOpticalSenderOptions,
  type SenderFountainInfo,
  type SenderTileInfo,
  type TransferFrame,
  type TransferFrameRenderer,
} from './lib/sender/senderTypes';

export { useOpticalReceiver } from './lib/receiver/useOpticalReceiver';
export type { UseOpticalReceiverOptions, ReceivedFileSaver, ReceiverToast } from './lib/receiver/receiverTypes';
// The receiver's parts (#1514), composed by `useOpticalReceiver`. Exported so each can be tested on its own.
export type { ReassemblyWorkerEvents } from './lib/receiver/useReassemblyWorker';
export type { FrameSourceOptions } from './lib/receiver/useFrameSource';
export type { ReceiverTelemetryInputs } from './lib/receiver/useReceiverTelemetry';
export type { DeliveryOptions } from './lib/receiver/useDelivery';
export type { ReceivedBundleFile } from './lib/receiver/machine';
