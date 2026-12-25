import type { DatasetSummary } from "../engine/types";

interface StatusBarProps {
  summary: DatasetSummary | null;
  filteredRows: number;
  pageMs: number | null;
  isDesktop: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StatusBar({ summary, filteredRows, pageMs, isDesktop }: StatusBarProps) {
  return (
    <footer
      data-testid="status-bar"
      className="h-7 shrink-0 px-3 bg-[#09090b] border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#71717a] select-none"
    >
      <div className="flex items-center gap-3 min-w-0">
        {summary ? (
          <>
            <span className="text-[#a1a1aa]">
              {summary.columns.length} cols
            </span>
            <span>{formatBytes(summary.fileSizeBytes)}</span>
            <span>
              {filteredRows.toLocaleString()} / {summary.totalRows.toLocaleString()} rows
            </span>
            <span>Indexed in {summary.loadMs.toFixed(1)} ms</span>
            {pageMs !== null && <span className="hidden md:inline">Slice {pageMs.toFixed(2)} ms</span>}
          </>
        ) : (
          <span>Ready</span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span>{isDesktop ? "Native mmap" : "Browser local"}</span>
        <span className="text-[#a1a1aa]">Local only</span>
      </div>
    </footer>
  );
}
