export type DatasetFormat = "csv" | "tsv" | "jsonl" | "parquet";
export type ColumnKind = "number" | "boolean" | "string" | "object";
export type FilterMode = "text" | "regex" | "query";

export interface ColumnMeta {
  index: number;
  name: string;
  kind: ColumnKind;
}

export interface DatasetSummary {
  fileName: string;
  filePath: string;
  format: DatasetFormat;
  fileSizeBytes: number;
  totalRows: number;
  filteredRows: number;
  columns: ColumnMeta[];
  loadMs: number;
}

export interface RowItem {
  rowIndex: number;
  cells: string[];
}

export interface RowsPage {
  offset: number;
  totalFiltered: number;
  rows: RowItem[];
  elapsedMs: number;
}

export interface FilterResult {
  totalRows: number;
  filteredRows: number;
  elapsedMs: number;
}

export interface TopValue {
  value: string;
  count: number;
  ratio: number;
}

export interface ColumnStats {
  column: ColumnMeta;
  sampledRows: number;
  nonNullCount: number;
  nullCount: number;
  nullRatio: number;
  distinctCount: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  topValues: TopValue[];
  elapsedMs: number;
}
