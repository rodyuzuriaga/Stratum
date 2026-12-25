import type {
  ColumnStats,
  DatasetSummary,
  FilterMode,
  FilterResult,
  RowsPage,
} from "./types";
import { WebTabularEngine } from "./webEngine";

interface TauriGlobal {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

function getTauriInvoke(): TauriGlobal["core"] | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __TAURI__?: TauriGlobal };
  return w.__TAURI__?.core?.invoke ? w.__TAURI__.core : null;
}

export function isDesktopRuntime(): boolean {
  return getTauriInvoke() !== null;
}

const webEngine = new WebTabularEngine();
let usingNativeDataset = false;

export async function openNativeFileDialog(): Promise<DatasetSummary | null> {
  const tauri = getTauriInvoke();
  if (!tauri) return null;
  const summary = await tauri.invoke<DatasetSummary | null>("open_file_dialog");
  if (summary) {
    usingNativeDataset = true;
  }
  return summary;
}

export async function openBrowserFile(file: File): Promise<DatasetSummary> {
  const text = await file.text();
  usingNativeDataset = false;
  return webEngine.loadText(file.name, text);
}

export async function loadBuiltInDataset(
  kind: "telemetry" | "jsonl" | "ledger"
): Promise<DatasetSummary> {
  usingNativeDataset = false;
  return webEngine.loadBuiltInDataset(kind, kind === "telemetry" ? 25000 : kind === "ledger" ? 15000 : 10000);
}

export async function generateNativeBenchmark(rows: number): Promise<DatasetSummary> {
  const tauri = getTauriInvoke();
  if (tauri) {
    const summary = await tauri.invoke<DatasetSummary>("generate_benchmark", { rows });
    usingNativeDataset = true;
    return summary;
  }
  usingNativeDataset = false;
  return webEngine.loadBuiltInDataset("telemetry", Math.min(rows, 100000));
}

export async function fetchRowsPage(offset: number, limit: number): Promise<RowsPage> {
  const tauri = getTauriInvoke();
  if (tauri && usingNativeDataset) {
    return tauri.invoke<RowsPage>("get_rows", { offset, limit });
  }
  return webEngine.getRows(offset, limit);
}

export async function applyFilter(query: string, mode: FilterMode): Promise<FilterResult> {
  const tauri = getTauriInvoke();
  if (tauri && usingNativeDataset) {
    return tauri.invoke<FilterResult>("filter_dataset", { query, mode });
  }
  return webEngine.filter(query, mode);
}

export async function fetchColumnStats(colIndex: number): Promise<ColumnStats> {
  const tauri = getTauriInvoke();
  if (tauri && usingNativeDataset) {
    return tauri.invoke<ColumnStats>("get_column_stats", { colIndex });
  }
  return webEngine.getColumnStats(colIndex);
}

export async function exportFiltered(format: "csv" | "jsonl"): Promise<number | null> {
  const tauri = getTauriInvoke();
  if (tauri && usingNativeDataset) {
    return tauri.invoke<number | null>("export_filtered_dialog", { format });
  }
  const { blob, filename, count } = webEngine.exportFilteredBlob(format);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return count;
}
