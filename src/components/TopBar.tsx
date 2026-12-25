import { useState } from "react";
import { ChevronDown, Database, Download, FolderOpen, Layers } from "lucide-react";
import type { DatasetSummary } from "../engine/types";

interface TopBarProps {
  summary: DatasetSummary | null;
  isDesktop: boolean;
  onOpenFile: () => void;
  onLoadSample: (kind: "telemetry" | "jsonl" | "ledger") => void;
  onGenerateBenchmark: (rows: number) => void;
  onExport: (format: "csv" | "jsonl") => void;
}

export function TopBar({
  summary,
  isDesktop,
  onOpenFile,
  onLoadSample,
  onGenerateBenchmark,
  onExport,
}: TopBarProps) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  return (
    <header className="h-12 shrink-0 px-3 bg-[#09090b] border-b border-white/[0.08] flex items-center justify-between gap-3 select-none">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <img src="./stratum.svg" alt="Stratum" className="w-6 h-6 rounded-md" />
          <span className="text-[13px] font-medium tracking-[-0.01em] text-[#f4f4f5]">
            Stratum
          </span>
        </div>

        <span className="h-4 w-px bg-white/[0.08]" aria-hidden="true" />

        {summary ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              data-testid="active-filename"
              className="text-[12px] font-mono text-[#f4f4f5] truncate max-w-[260px]"
              title={summary.filePath}
            >
              {summary.fileName}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[11px] font-mono text-[#a1a1aa]">
              {summary.format.toUpperCase()}
            </span>
          </div>
        ) : (
          <span className="text-[12px] text-[#71717a]">No dataset loaded</span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <div className="relative">
          <button
            type="button"
            aria-expanded={samplesOpen}
            aria-haspopup="menu"
            onClick={() => {
              setSamplesOpen((v) => !v);
              setExportOpen(false);
            }}
            className="h-8 px-2.5 rounded-lg bg-[#111114] border border-white/[0.08] text-[12px] font-medium text-[#f4f4f5] hover:bg-[#18181b] flex items-center gap-1.5 transition-colors"
          >
            <Database className="w-3.5 h-3.5 text-[#a1a1aa]" strokeWidth={1.5} />
            <span>Datasets</span>
            <ChevronDown className="w-3.5 h-3.5 text-[#71717a]" strokeWidth={1.5} />
          </button>

          {samplesOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setSamplesOpen(false)} />
              <div
                role="menu"
                aria-label="Sample datasets"
                className="absolute right-0 mt-2 w-64 rounded-xl bg-[#111114] border border-white/[0.1] p-1.5 shadow-2xl z-40"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSamplesOpen(false);
                    onLoadSample("telemetry");
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.06] flex flex-col gap-0.5"
                >
                  <span className="text-[12px] font-medium text-[#f4f4f5]">
                    Telemetry events (CSV)
                  </span>
                  <span className="text-[11px] text-[#71717a]">
                    25,000 rows, 8 columns
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSamplesOpen(false);
                    onLoadSample("jsonl");
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.06] flex flex-col gap-0.5"
                >
                  <span className="text-[12px] font-medium text-[#f4f4f5]">
                    Audit logs (JSONL)
                  </span>
                  <span className="text-[11px] text-[#71717a]">
                    10,000 rows with nested JSON
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSamplesOpen(false);
                    onLoadSample("ledger");
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.06] flex flex-col gap-0.5"
                >
                  <span className="text-[12px] font-medium text-[#f4f4f5]">
                    Financial ledger (TSV)
                  </span>
                  <span className="text-[11px] text-[#71717a]">
                    15,000 multi-currency entries
                  </span>
                </button>

                <div className="my-1 border-t border-white/[0.08]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSamplesOpen(false);
                    onGenerateBenchmark(isDesktop ? 500_000 : 100_000);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.06] flex items-center justify-between"
                >
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[12px] font-medium text-[#f4f4f5]">
                      {isDesktop ? "Benchmark 500k CSV" : "Benchmark 100k CSV"}
                    </span>
                    <span className="text-[11px] text-[#71717a]">
                      {isDesktop ? "Generate on disk and mmap" : "Generate in memory"}
                    </span>
                  </span>
                  <Layers className="w-3.5 h-3.5 text-[#71717a]" strokeWidth={1.5} />
                </button>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenFile}
          className="h-8 px-2.5 rounded-lg bg-[#111114] border border-white/[0.08] text-[12px] font-medium text-[#f4f4f5] hover:bg-[#18181b] flex items-center gap-1.5 transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#a1a1aa]" strokeWidth={1.5} />
          <span>Open file</span>
        </button>

        <div className="relative">
          <button
            type="button"
            disabled={!summary}
            aria-expanded={exportOpen}
            aria-haspopup="menu"
            onClick={() => {
              setExportOpen((v) => !v);
              setSamplesOpen(false);
            }}
            className="h-8 px-3 rounded-lg bg-[#f4f4f5] hover:bg-white disabled:opacity-40 text-[#09090b] text-[12px] font-medium flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Export</span>
          </button>

          {exportOpen && summary && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setExportOpen(false)} />
              <div
                role="menu"
                aria-label="Export filtered rows"
                className="absolute right-0 mt-2 w-52 rounded-xl bg-[#111114] border border-white/[0.1] p-1.5 shadow-2xl z-40"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportOpen(false);
                    onExport("csv");
                  }}
                  className="w-full h-9 px-2.5 rounded-lg text-[12px] text-[#f4f4f5] hover:bg-white/[0.06] flex items-center justify-between"
                >
                  <span>Export filtered CSV</span>
                  <span className="text-[11px] font-mono text-[#71717a]">.csv</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportOpen(false);
                    onExport("jsonl");
                  }}
                  className="w-full h-9 px-2.5 rounded-lg text-[12px] text-[#f4f4f5] hover:bg-white/[0.06] flex items-center justify-between"
                >
                  <span>Export filtered JSONL</span>
                  <span className="text-[11px] font-mono text-[#71717a]">.jsonl</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
