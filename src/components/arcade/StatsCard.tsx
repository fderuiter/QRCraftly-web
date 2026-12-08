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

import React from 'react';
import { Card } from '@/components/ui/Card';

/** A single label-value telemetry entry rendered inside {@link StatsCard}. */
export interface StatItem {
  /** Metric label shown in `<dt>`. */
  label: string;
  /** Metric value shown in `<dd>`. */
  value: React.ReactNode;
}

/** Properties for {@link StatsCard}. */
interface StatsCardProps {
  /** Telemetry entries to display in the two-column grid. */
  items: readonly StatItem[];
}

/**
 * Shared telemetry card displaying QR Arcade statistics in a two-column definition list.
 * @param props - Card properties.
 * @returns The stats card.
 */
export function StatsCard({ items }: StatsCardProps) {
  return (
    <Card variant="control">
      <h2 className="mb-3 text-sm font-bold text-fg">Stats</h2>
      <dl className="grid grid-cols-2 gap-3 text-xs text-fg-muted">
        {items.map((item) => (
          <div key={item.label}>
            <dt>{item.label}</dt>
            <dd className="font-bold text-fg">{item.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
