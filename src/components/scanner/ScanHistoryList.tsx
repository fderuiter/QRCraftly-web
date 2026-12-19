import { Download, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Disclosure } from '../ui/Disclosure';
import { scanHeadline, type ScanDescription } from './describeScan';

interface ScanHistoryListProps {
  history: ScanDescription[];
  onOpen: (scan: ScanDescription) => void;
  onExport: () => void;
  onClear?: () => void;
}

/** This tab's recent results (#1101), each reopening its result sheet, with CSV export and clear. */
export function ScanHistoryList({ history, onOpen, onExport, onClear }: ScanHistoryListProps) {
  if (history.length === 0) return null;
  return (
    <Disclosure
      summary={<span>Recent scans in this tab ({history.length})</span>}
      className="border-t border-line-subtle px-4 py-3 text-sm"
      summaryClassName="text-fg-soft"
    >
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-fg-muted">Kept in memory only. Reloading the page clears them.</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={onExport}>
            <Download className="size-3.5" aria-hidden="true" />
            Export CSV
          </Button>
          {onClear && (
            <Button variant="ghost" size="sm" onClick={onClear}>
              <Trash2 className="size-3.5" aria-hidden="true" />
              Clear history
            </Button>
          )}
        </div>
      </div>
      <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto pr-1" data-testid="scan-history-list">
        {history.map((item) => (
          <li key={item.text}>
            <Button variant="ghost" size="sm" className="max-w-full" onClick={() => onOpen(item)}>
              <span className="truncate">{scanHeadline(item)}</span>
            </Button>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
