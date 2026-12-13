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

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Download, Loader2, Share2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { type QRConfig, QRType } from '@/packages/core/types';
import { renderWalletCard, walletRefusalReason, WALLET_CARD_TEXT_LIMITS, WALLET_CARD_SIZE } from '@/packages/qr-export';
import { hydrateWifiData } from '@/packages/qr-payload/wifi';
import { getQRTypeLabel } from '@/data/qrTypeLabels';
import { useDebounce } from '@/hooks/useDebounce';
import { useCapabilities } from '@/hooks/useCapabilities';
import { triggerFileDownload } from '@/utils/downloadManager';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { Alert } from '../ui/Alert';
import { Skeleton } from '../ui/Skeleton';
import { Badge } from '../ui/Badge';
import { SegmentedControl } from '../ui/SegmentedControl';
import { AccordionItem } from '../ui/Accordion';
import { useToast } from '../ui/Toast';
import { isCanvasScannable } from '@/packages/scannability/scan';

/**
 * Suggests a card title from the content: the network name of a WiFi code, the site of a link,
 * otherwise the type's name.
 * @param config - Current content.
 * @returns A short title.
 */
export function suggestWalletTitle(config: Pick<QRConfig, 'type' | 'value'>): string {
  try {
    if (config.type === QRType.WIFI) {
      const { ssid } = hydrateWifiData(config.value);
      if (ssid) return `WiFi: ${ssid}`;
    }
    if (config.type === QRType.URL) return new URL(config.value).hostname.replace(/^www\./, '');
  } catch {
    // Not a complete link or WiFi code yet.
  }
  return getQRTypeLabel(config.type);
}

// Signing code loads only when someone opens the developer section.
const ApplePassPanel = lazy(() => import('./ApplePassPanel'));
const GooglePassPanel = lazy(() => import('./GooglePassPanel'));

/** The signed passes in the developer section, made with the person's own keys. */
type PassMode = 'apple' | 'google';

/** Scannability status of the generated wallet card preview. */
type ScannabilityCheckStatus = 'checking' | 'passed' | 'failed';

const PASS_MODES: readonly { value: PassMode; label: string }[] = [
  { value: 'apple', label: 'Apple Wallet pass' },
  { value: 'google', label: 'Google Wallet pass' },
];

/** Label of the collapsed developer section that holds the signed passes. */
const WALLET_DEVELOPER_SECTION = 'Have your own Apple or Google developer keys?';

/** Message shown when the card's own code fails the scan check. */
export const WALLET_SCAN_FAILED = 'The wallet card did not pass the scan check, so it was not saved. Try shorter content.';

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This browser could not make the image.'))), 'image/png');
  });
}

interface WalletDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The content to put on the card. */
  config: QRConfig;
  /** File name without extension; the card adds `-wallet-card`. */
  filename: string;
}

/**
 * "Add to a phone wallet" (ADR 0048): a Wallet card image made on the device, with honest steps
 * for each phone. Nothing is sent anywhere.
 * @param props - The content, the file name and the dialog's open state.
 * @returns The dialog.
 */
export default function WalletDialog({ isOpen, onClose, config, filename }: WalletDialogProps) {
  const [title, setTitle] = useState(() => suggestWalletTitle(config));
  const [subtitle, setSubtitle] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [scannabilityStatus, setScannabilityStatus] = useState<ScannabilityCheckStatus>('checking');
  const [busy, setBusy] = useState<'download' | 'share' | null>(null);
  // Set on first open and kept, so loaded keys survive collapsing the section; they go when the dialog closes.
  const [developerOpened, setDeveloperOpened] = useState(false);
  const [passMode, setPassMode] = useState<PassMode>('apple');
  const { canShare } = useCapabilities();
  const { addToast } = useToast();
  const refusal = walletRefusalReason(config.type);
  const text = useDebounce(useMemo(() => ({ title, subtitle }), [title, subtitle]), 200);

  useEffect(() => {
    if (!isOpen || refusal) return;
    let cancelled = false;
    setScannabilityStatus('checking');
    renderWalletCard(config, text)
      .then(async (canvas) => {
        if (cancelled) return;
        setPreview(canvas.toDataURL('image/png'));
        const scannable = await isCanvasScannable(canvas);
        if (!cancelled) {
          setScannabilityStatus(scannable ? 'passed' : 'failed');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreview(null);
          setScannabilityStatus('failed');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, refusal, config, text]);

  const announcement = useMemo(() => {
    if (scannabilityStatus === 'checking') return 'Checking card scannability…';
    if (scannabilityStatus === 'passed') return 'Card scannability: Scans reliably.';
    return 'Card scannability: Optical verification failed. Try shorter content to enable downloading.';
  }, [scannabilityStatus]);

  const isExportDisabled = scannabilityStatus !== 'passed' || busy !== null;

  const makeCard = async (): Promise<Blob | null> => {
    try {
      const canvas = await renderWalletCard(config, { title, subtitle });
      if (!(await isCanvasScannable(canvas))) {
        addToast({ type: 'error', message: WALLET_SCAN_FAILED, duration: 6000 });
        return null;
      }
      return await toPng(canvas);
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : 'The wallet card could not be made.', duration: 6000 });
      return null;
    }
  };

  const fileName = `${filename}-wallet-card.png`;

  const onDownload = async () => {
    setBusy('download');
    try {
      const blob = await makeCard();
      if (!blob) return;
      triggerFileDownload(new Uint8Array(await blob.arrayBuffer()), fileName, 'image/png');
      addToast({ type: 'success', message: 'Wallet card downloaded', duration: 3000 });
    } finally {
      setBusy(null);
    }
  };

  const onShare = async () => {
    setBusy('share');
    try {
      const blob = await makeCard();
      if (!blob) return;
      await navigator.share({ files: [new File([blob], fileName, { type: 'image/png' })] });
    } catch (err) {
      // A cancelled share sheet needs no message.
      if (!(err instanceof Error && err.name === 'AbortError')) {
        addToast({ type: 'error', message: 'The card could not be shared. Download it instead.', duration: 5000 });
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add to a phone wallet">
      <div className="space-y-4 text-left" data-testid="wallet-dialog">
        {refusal ? (
          <Alert variant="info" title="No wallet card for this code">
            {refusal}
          </Alert>
        ) : (
          <>
            <TextField label="Title" value={title} maxLength={WALLET_CARD_TEXT_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
            <TextField label="Subtitle (optional)" value={subtitle} maxLength={WALLET_CARD_TEXT_LIMITS.subtitle} onChange={(event) => setSubtitle(event.target.value)} />
            <p className="text-sm text-fg-muted">
              This makes a card image with a plain black-and-white code that a wallet app can read. It is made on your device and is not sent anywhere.
            </p>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wider text-fg-muted uppercase">Card Preview</span>
                <Badge
                  tone={scannabilityStatus === 'passed' ? 'success' : scannabilityStatus === 'failed' ? 'danger' : 'neutral'}
                  data-testid="wallet-scannability-badge"
                >
                  {scannabilityStatus === 'checking' && (
                    <>
                      <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                      Checking…
                    </>
                  )}
                  {scannabilityStatus === 'passed' && (
                    <>
                      <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                      Scans reliably
                    </>
                  )}
                  {scannabilityStatus === 'failed' && (
                    <>
                      <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                      Won&apos;t scan reliably
                    </>
                  )}
                </Badge>
              </div>
              <div className="flex justify-center rounded-lg border border-line bg-surface-sunken p-3">
                {preview ? (
                  <img
                    src={preview}
                    width={WALLET_CARD_SIZE.width}
                    height={WALLET_CARD_SIZE.height}
                    alt="Preview of the wallet card"
                    className="h-64 w-auto rounded-md shadow-raised"
                    data-testid="wallet-card-preview"
                  />
                ) : (
                  <Skeleton className="h-64 w-36 rounded-md" />
                )}
              </div>
            </div>
            {scannabilityStatus === 'failed' && (
              <div data-testid="wallet-scannability-warning">
                <Alert variant="warning" title="Optical verification failed">
                  The wallet card does not pass the scan check. Try shorter content to enable downloading.
                </Alert>
              </div>
            )}
            <div className="sr-only" role="status" aria-live="polite" data-testid="wallet-scannability-live-region">
              {announcement}
            </div>
            <div className="flex gap-2">
              <Button variant="primary" fullWidth onClick={onDownload} loading={busy === 'download'} disabled={isExportDisabled}>
                <Download className="size-4" aria-hidden="true" />
                Download card
              </Button>
              {canShare && (
                <Button variant="secondary" fullWidth onClick={onShare} loading={busy === 'share'} disabled={isExportDisabled}>
                  <Share2 className="size-4" aria-hidden="true" />
                  Share card
                </Button>
              )}
            </div>
            <div className="space-y-2 text-sm">
              <h3 className="font-semibold text-fg">How to add it</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-fg-muted">
                <li>
                  <span className="font-medium text-fg-soft">Google Wallet (Android):</span> save the card, open Google Wallet, tap Add to Wallet, then Photo, and pick the card. Google keeps the pass in your Google account.
                </li>
                <li>
                  <span className="font-medium text-fg-soft">iPhone:</span> Apple Wallet cannot add a pass from a picture. Save the card to Photos and mark it as a favorite to find it quickly.
                </li>
                <li>
                  <span className="font-medium text-fg-soft">Other wallets:</span> if your wallet can add a pass from a photo or a barcode, use the card the same way.
                </li>
              </ul>
            </div>
            <p className="text-xs text-fg-muted">Wallets draw their own plain copy of the code, so your colors, pattern and logo stay in your normal downloads.</p>
            <AccordionItem title={WALLET_DEVELOPER_SECTION} headingLevel={3} onOpenChange={(open) => open && setDeveloperOpened(true)}>
              {developerOpened && (
                <div className="space-y-4 pt-1 text-sm" data-testid="wallet-developer-section">
                  <p>
                    <Badge tone="beta">Beta</Badge> For developers and businesses with an Apple Pass Type ID certificate or a Google Wallet issuer account. You sign a real
                    wallet pass with your own keys, right here in this tab.
                  </p>
                  <p>
                    Your key files are read on this device and are never uploaded or saved. QRCraftly has no signing server. A Google pass goes to Google only when you
                    choose Continue to Google Wallet. You can check this in your browser&apos;s network panel.
                  </p>
                  <SegmentedControl<PassMode>
                    kind="tablist"
                    label="Which pass to make"
                    options={PASS_MODES}
                    value={passMode}
                    onChange={setPassMode}
                    tabId={(value) => `wallet-tab-${value}`}
                    controls={() => 'wallet-pass-panel'}
                  />
                  <div id="wallet-pass-panel" role="tabpanel" aria-labelledby={`wallet-tab-${passMode}`}>
                    <Suspense fallback={<Skeleton className="h-48 w-full rounded-md" />}>
                      {passMode === 'apple' ? (
                        <ApplePassPanel config={config} title={title} subtitle={subtitle} filename={filename} />
                      ) : (
                        <GooglePassPanel config={config} title={title} subtitle={subtitle} />
                      )}
                    </Suspense>
                  </div>
                </div>
              )}
            </AccordionItem>
          </>
        )}
      </div>
    </Modal>
  );
}
