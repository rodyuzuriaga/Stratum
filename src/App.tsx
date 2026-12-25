import { useCallback, useEffect, useRef, useState } from "react";
import { DataGrid } from "./components/DataGrid";
import { FilterBar } from "./components/FilterBar";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { StatusBar } from "./components/StatusBar";
import { TopBar } from "./components/TopBar";
import {
  applyFilter,
  exportFiltered,
  fetchColumnStats,
  fetchRowsPage,
  generateNativeBenchmark,
  isDesktopRuntime,
  loadBuiltInDataset,
  openBrowserFile,
  openNativeFileDialog,
} from "./engine/adapter";
import type {
  ColumnStats,
  DatasetSummary,
  FilterMode,
  RowItem,
} from "./engine/types";

export default function App() {
  const isDesktop = isDesktopRuntime();
  const [summary, setSummary] = useState<DatasetSummary | null>(null);
  const [filteredRows, setFilteredRows] = useState(0);
  const [rows, setRows] = useState<RowItem[]>([]);
  const [pageOffset, setPageOffset] = useState(0);
  const [pageMs, setPageMs] = useState<number | null>(null);

  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("text");
  const [filterError, setFilterError] = useState<string | null>(null);
  const [queryMs, setQueryMs] = useState<number | null>(null);

  const [selectedRow, setSelectedRow] = useState<RowItem | null>(null);
  const [columnStats, setColumnStats] = useState<ColumnStats | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<{ offset: number; limit: number }>({ offset: 0, limit: 80 });

  const loadSlice = useCallback(async (offset: number, limit: number) => {
    try {
      const page = await fetchRowsPage(offset, limit);
      setRows(page.rows);
      setPageOffset(page.offset);
      setFilteredRows(page.totalFiltered);
      setPageMs(page.elapsedMs);
    } catch {
      // dataset not ready
    }
  }, []);

  const activateSummary = useCallback(
    async (next: DatasetSummary) => {
      setSummary(next);
      setFilteredRows(next.filteredRows);
      setQuery("");
      setFilterError(null);
      setQueryMs(null);
      setSelectedRow(null);
      setColumnStats(null);
      viewportRef.current = { offset: 0, limit: 80 };
      await loadSlice(0, 80);
    },
    [loadSlice]
  );

  // Boot with realistic 25k-row telemetry dataset so the app is immediately inspectable
  useEffect(() => {
    void loadBuiltInDataset("telemetry").then((s) => activateSummary(s));
  }, [activateSummary]);

  // Debounced filter execution (only when query or mode changes)
  const initialSummaryRef = useRef<DatasetSummary | null>(null);
  useEffect(() => {
    if (!summary) return;
    if (initialSummaryRef.current !== summary) {
      initialSummaryRef.current = summary;
      if (query.trim().length === 0) return;
    }
    const handle = window.setTimeout(() => {
      void applyFilter(query, filterMode)
        .then(async (res) => {
          setFilterError(null);
          setFilteredRows(res.filteredRows);
          setQueryMs(res.elapsedMs);
          setSelectedRow(null);
          viewportRef.current = { offset: 0, limit: viewportRef.current.limit };
          await loadSlice(0, viewportRef.current.limit);
        })
        .catch((err: unknown) => {
          setFilterError(err instanceof Error ? err.message : String(err));
        });
    }, 90);
    return () => window.clearTimeout(handle);
  }, [query, filterMode, summary, loadSlice]);

  const handleViewportChange = useCallback(
    (offset: number, limit: number) => {
      viewportRef.current = { offset, limit };
      if (!summary) return;
      void loadSlice(offset, limit);
    },
    [summary, loadSlice]
  );

  const handleOpenFile = useCallback(async () => {
    if (isDesktop) {
      try {
        const picked = await openNativeFileDialog();
        if (picked) await activateSummary(picked);
      } catch (err) {
        setFilterError(err instanceof Error ? err.message : String(err));
      }
    } else {
      fileInputRef.current?.click();
    }
  }, [isDesktop, activateSummary]);

  const handleLoadSample = useCallback(
    async (kind: "telemetry" | "jsonl" | "ledger") => {
      const next = await loadBuiltInDataset(kind);
      await activateSummary(next);
    },
    [activateSummary]
  );

  const handleGenerateBenchmark = useCallback(
    async (rowCount: number) => {
      try {
        const next = await generateNativeBenchmark(rowCount);
        await activateSummary(next);
      } catch (err) {
        setFilterError(err instanceof Error ? err.message : String(err));
      }
    },
    [activateSummary]
  );

  const handleInspectColumn = useCallback(async (colIndex: number) => {
    try {
      const stats = await fetchColumnStats(colIndex);
      setSelectedRow(null);
      setColumnStats(stats);
    } catch (err) {
      setFilterError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleSelectRow = useCallback((row: RowItem) => {
    setColumnStats(null);
    setSelectedRow(row);
  }, []);

  const handleExport = useCallback(async (format: "csv" | "jsonl") => {
    try {
      await exportFiltered(format);
    } catch (err) {
      setFilterError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Global keyboard shortcuts: Ctrl+F (filter), Ctrl+O (open), Escape (close drawer)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void handleOpenFile();
      } else if (e.key === "Escape") {
        setSelectedRow(null);
        setColumnStats(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleOpenFile]);

  return (
    <div
      className="w-screen h-screen flex flex-col bg-[#09090b] text-[#f4f4f5] overflow-hidden relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (!file) return;
        void openBrowserFile(file)
          .then((s) => activateSummary(s))
          .catch((err: unknown) =>
            setFilterError(err instanceof Error ? err.message : String(err))
          );
      }}
    >
      <TopBar
        summary={summary}
        isDesktop={isDesktop}
        onOpenFile={() => void handleOpenFile()}
        onLoadSample={(kind) => void handleLoadSample(kind)}
        onGenerateBenchmark={(n) => void handleGenerateBenchmark(n)}
        onExport={(fmt) => void handleExport(fmt)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.jsonl,.ndjson,.txt"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void openBrowserFile(file)
            .then((s) => activateSummary(s))
            .catch((err: unknown) =>
              setFilterError(err instanceof Error ? err.message : String(err))
            );
          e.target.value = "";
        }}
      />

      <FilterBar
        inputRef={filterInputRef}
        query={query}
        mode={filterMode}
        error={filterError}
        filteredRows={filteredRows}
        totalRows={summary?.totalRows ?? 0}
        queryMs={queryMs}
        onChangeQuery={setQuery}
        onChangeMode={setFilterMode}
        onClear={() => setQuery("")}
      />

      <main className="flex-1 min-h-0 flex overflow-hidden">
        {summary && (
          <DataGrid
            columns={summary.columns}
            totalRows={filteredRows}
            rows={rows}
            pageOffset={pageOffset}
            selectedRowIndex={selectedRow?.rowIndex ?? null}
            activeColumnIndex={columnStats?.column.index ?? null}
            onViewportChange={handleViewportChange}
            onSelectRow={handleSelectRow}
            onInspectColumn={(idx) => void handleInspectColumn(idx)}
          />
        )}

        <InspectorDrawer
          columns={summary?.columns ?? []}
          selectedRow={selectedRow}
          columnStats={columnStats}
          onClose={() => {
            setSelectedRow(null);
            setColumnStats(null);
          }}
        />
      </main>

      <StatusBar
        summary={summary}
        filteredRows={filteredRows}
        pageMs={pageMs}
        isDesktop={isDesktop}
      />

      {dragOver && (
        <div className="fixed inset-0 z-50 bg-[#09090b]/85 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="px-6 py-4 rounded-xl bg-[#111114] border border-white/20 text-[13px] font-medium text-[#f4f4f5]">
            Drop CSV, TSV, or JSONL file to inspect locally
          </div>
        </div>
      )}
    </div>
  );
}
