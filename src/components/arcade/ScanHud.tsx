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

import { Eyebrow } from '@/components/ui/SectionHeading';
import { ShieldAlert, ShieldCheck, ScanLine, AlertTriangle } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Disclosure } from '@/components/ui/Disclosure';
import { type DamageAnalysis, FALLBACK_PAYLOAD, type FailureCause, healthTone, type HealthTone } from '@/packages/arcade';
import type { EmpiricalState } from '@/packages/arcade/client';

const BAR_CLASSES: Record<HealthTone, string> = {
  healthy: 'bg-success',
  warning: 'bg-warning',
  critical: 'bg-danger motion-safe:animate-pulse',
};

const BADGE_CLASSES: Record<HealthTone, string> = {
  healthy: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  critical: 'bg-danger-soft text-danger',
};

/** Headline for each failure cause. */
export const FAILURE_TITLES: Record<FailureCause, string> = {
  finder: 'Finder Subsystem Offline',
  block: 'Local Block Overflow',
  global: 'Global Budget Exhausted',
};

/**
 * Plain-language diagnostic for a failure.
 * @param failure - The cause.
 * @param analysis - The analysis it came from.
 * @returns The explanation.
 */
export function describeFailure(failure: FailureCause, analysis: DamageAnalysis): string {
  if (failure === 'finder') {
    return 'More than 20% of a 7×7 corner finder pattern is destroyed, so scanners cannot lock onto the grid, even though error correction budget remains.';
  }
  if (failure === 'block') {
    return `One interleaved Reed-Solomon block holds ${analysis.maxBlockDamage} damaged modules, more than its local budget of ${analysis.blockBudget}.`;
  }
  return `${analysis.damagedCount} damaged modules have used up the whole error correction budget of ${analysis.budget}.`;
}

/** Properties for {@link ScanHud}. */
interface ScanHudProps {
  /** Layer 1 analysis. */
  analysis: DamageAnalysis;
  /** Layer 2 verdict. */
  empirical: EmpiricalState;
  /** Whether a native BarcodeDetector is in use. */
  isNative: boolean;
  /** Whether the fallback payload was encoded because the requested payload failed. */
  usedFallback?: boolean;
}

/**
 * Dual-layer verification HUD: the analytical Reed-Solomon health bar and finder status
 * (Layer 1, updated synchronously on every damage event) beside the empirical scanner
 * verdict (Layer 2, from a real decoder).
 * @param props - HUD properties.
 * @returns The HUD card.
 */
export function ScanHud({ analysis, empirical, isNative, usedFallback }: ScanHudProps) {
  const tone = healthTone(analysis.healthPercent);
  const finderPercent = Math.round(analysis.worstFinderRatio * 100);

  return (
    <Card variant="control" className="space-y-5">
      <section aria-labelledby="arcade-hud-analytical">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 id="arcade-hud-analytical" className="text-sm font-bold text-fg">
            Damage it can still survive
          </h2>
          <span className={`rounded-md px-2 py-0.5 text-sm font-black tabular-nums ${BADGE_CLASSES[tone]}`} data-testid="arcade-health-percent">
            {analysis.healthPercent}%
          </span>
        </div>
        <div
          role="meter"
          aria-label="Damage it can still survive"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={analysis.healthPercent}
          aria-valuetext={`${analysis.healthPercent}% of its damage allowance left`}
          className="h-3 w-full overflow-hidden rounded-full bg-line"
        >
          <div className={`h-full rounded-full transition-[width] duration-150 ${BAR_CLASSES[tone]}`} data-tone={tone} style={{ width: `${analysis.healthPercent}%` }} />
        </div>
        <Disclosure summary="What is this?" className="mt-2 text-xs text-fg-muted" summaryClassName="font-semibold text-accent">
          <p className="mt-1">
            QR codes carry spare check data, so a scanner can rebuild squares that are missing or smudged. This bar shows how much damage is still within that spare allowance. Error correction is the name for this spare data.
          </p>
        </Disclosure>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-fg-muted">
          <div>
            <dt>Damaged modules</dt>
            <dd className="font-bold text-fg tabular-nums" data-testid="arcade-damaged-modules">
              {analysis.damagedCount} / {analysis.budget}
            </dd>
          </div>
          <div>
            <dt>Worst block</dt>
            <dd className="font-bold text-fg tabular-nums">
              {analysis.maxBlockDamage} / {analysis.blockBudget}
            </dd>
          </div>
          <div className="col-span-2">
            <dt>Finder patterns</dt>
            <dd className={`font-bold ${analysis.isFinderOffline ? 'text-danger' : 'text-fg'}`}>
              {analysis.isFinderOffline ? 'Finder Subsystem Offline' : 'Aligned'} ({finderPercent}% worst damage, limit 20%)
            </dd>
          </div>
        </dl>
        {analysis.failure && (
          <p className="mt-3 flex items-start gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Subsystem failure: {FAILURE_TITLES[analysis.failure]}
            </span>
          </p>
        )}
        {!analysis.failure && tone === 'critical' && (
          <p className="mt-3 flex items-start gap-2 rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>Damage is close to the correction limit.</span>
          </p>
        )}
      </section>

      <section aria-labelledby="arcade-hud-empirical" className="border-t border-line pt-4">
        <h2 id="arcade-hud-empirical" className="mb-2 flex items-center gap-2 text-sm font-bold text-fg">
          <ScanLine className="size-4 text-accent" aria-hidden="true" />
          Live scanner
        </h2>
        <EmpiricalBadge state={empirical} />
        <div className="mt-3 rounded-lg border border-line bg-surface p-3">
          <Eyebrow>Live readout</Eyebrow>
          <p className="truncate font-mono text-xs font-semibold text-fg" data-testid="arcade-readout">
            {empirical.status === 'scannable' && empirical.decoded ? empirical.decoded : <span className="text-danger italic">[No data decoded]</span>}
          </p>
        </div>
        {usedFallback && (
          <p className="mt-2 flex items-start gap-2 rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning" data-testid="arcade-hud-fallback-badge">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Scanner reads fallback default address <code className="font-mono font-semibold">{FALLBACK_PAYLOAD}</code> because input payload failed to encode.
            </span>
          </p>
        )}
        <p className="mt-2 text-xs text-fg-muted">
          {isNative ? 'Decoded by the native BarcodeDetector.' : 'Decoded off-thread by the Scannability Worker.'} Frames are downscaled to 256×256 and never leave this device.
        </p>
      </section>
    </Card>
  );
}

function EmpiricalBadge({ state }: { state: EmpiricalState }) {
  if (state.status === 'scannable') {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-success-line bg-success-soft px-3 py-2 text-sm font-black tracking-widest text-success" data-status="scannable">
        <ShieldCheck className="size-5 motion-safe:animate-pulse" aria-hidden="true" />
        Still scans
      </p>
    );
  }
  if (state.status === 'corrupted') {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-sm font-black tracking-widest text-danger" data-status="corrupted">
        <ShieldAlert className="size-5 motion-safe:animate-pulse" aria-hidden="true" />
        No longer scans
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 rounded-lg border border-line bg-surface-hover px-3 py-2 text-sm font-bold text-fg-soft" data-status={state.status}>
      <ScanLine className="size-5" aria-hidden="true" />
      {state.status === 'pending' ? 'Checking…' : 'Scanner unavailable'}
    </p>
  );
}
