use arrow_cast::display::{ArrayFormatter, FormatOptions};
use memchr::memchr_iter;
use memmap2::Mmap;
use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
use rayon::prelude::*;
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatasetFormat {
    Csv,
    Tsv,
    Jsonl,
    Parquet,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ColumnKind {
    Number,
    Boolean,
    String,
    Object,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnMeta {
    pub index: usize,
    pub name: String,
    pub kind: ColumnKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatasetSummary {
    pub file_name: String,
    pub file_path: String,
    pub format: DatasetFormat,
    pub file_size_bytes: u64,
    pub total_rows: usize,
    pub filtered_rows: usize,
    pub columns: Vec<ColumnMeta>,
    pub load_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowItem {
    pub row_index: usize,
    pub cells: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowsPage {
    pub offset: usize,
    pub total_filtered: usize,
    pub rows: Vec<RowItem>,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FilterMode {
    Text,
    Regex,
    Query,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterResult {
    pub total_rows: usize,
    pub filtered_rows: usize,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopValue {
    pub value: String,
    pub count: usize,
    pub ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnStats {
    pub column: ColumnMeta,
    pub sampled_rows: usize,
    pub non_null_count: usize,
    pub null_count: usize,
    pub null_ratio: f64,
    pub distinct_count: usize,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub mean: Option<f64>,
    pub median: Option<f64>,
    pub top_values: Vec<TopValue>,
    pub elapsed_ms: f64,
}

enum Storage {
    /// Memory-mapped delimited text (CSV / TSV) with SIMD-indexed line start byte offsets.
    Delimited {
        mmap: Mmap,
        delimiter: u8,
        /// Byte offset of the start of each data row (excluding header).
        line_offsets: Vec<usize>,
    },
    /// Memory-mapped JSONL / NDJSON with SIMD-indexed line start byte offsets.
    Jsonl {
        mmap: Mmap,
        line_offsets: Vec<usize>,
        keys: Vec<String>,
    },
    /// Decoded Apache Parquet rows (columnar batches formatted cleanly).
    Parquet {
        rows: Vec<Vec<String>>,
    },
}

pub struct LoadedDataset {
    pub file_name: String,
    pub file_path: PathBuf,
    pub format: DatasetFormat,
    pub file_size_bytes: u64,
    pub columns: Vec<ColumnMeta>,
    storage: Storage,
    /// Active filtered row indices; `None` means all rows `[0..total_rows)`.
    filtered: Option<Vec<usize>>,
}

impl LoadedDataset {
    pub fn open(path: &Path) -> Result<(Self, f64), String> {
        let start = Instant::now();
        let meta = std::fs::metadata(path).map_err(|e| format!("Cannot read file metadata: {e}"))?;
        let file_size_bytes = meta.len();
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "dataset".to_string());

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        let format = match ext.as_str() {
            "tsv" | "tab" => DatasetFormat::Tsv,
            "jsonl" | "ndjson" => DatasetFormat::Jsonl,
            "parquet" | "pq" => DatasetFormat::Parquet,
            _ => DatasetFormat::Csv,
        };

        let (columns, storage) = match format {
            DatasetFormat::Csv | DatasetFormat::Tsv => load_delimited(path, format)?,
            DatasetFormat::Jsonl => load_jsonl(path)?,
            DatasetFormat::Parquet => load_parquet(path)?,
        };

        let elapsed = start.elapsed().as_secs_f64() * 1000.0;
        Ok((
            Self {
                file_name,
                file_path: path.to_path_buf(),
                format,
                file_size_bytes,
                columns,
                storage,
                filtered: None,
            },
            elapsed,
        ))
    }

    pub fn total_rows(&self) -> usize {
        match &self.storage {
            Storage::Delimited { line_offsets, .. } => line_offsets.len(),
            Storage::Jsonl { line_offsets, .. } => line_offsets.len(),
            Storage::Parquet { rows } => rows.len(),
        }
    }

    pub fn filtered_len(&self) -> usize {
        self.filtered
            .as_ref()
            .map(|v| v.len())
            .unwrap_or_else(|| self.total_rows())
    }

    pub fn summary(&self, load_ms: f64) -> DatasetSummary {
        DatasetSummary {
            file_name: self.file_name.clone(),
            file_path: self.file_path.to_string_lossy().into_owned(),
            format: self.format,
            file_size_bytes: self.file_size_bytes,
            total_rows: self.total_rows(),
            filtered_rows: self.filtered_len(),
            columns: self.columns.clone(),
            load_ms,
        }
    }

    fn read_row(&self, raw_idx: usize) -> Vec<String> {
        let col_count = self.columns.len();
        match &self.storage {
            Storage::Delimited {
                mmap,
                delimiter,
                line_offsets,
            } => {
                let Some(&start) = line_offsets.get(raw_idx) else {
                    return vec![String::new(); col_count];
                };
                let slice = line_slice(mmap, start);
                let mut fields = parse_csv_line(slice, *delimiter);
                fields.resize(col_count, String::new());
                fields
            }
            Storage::Jsonl {
                mmap,
                line_offsets,
                keys,
            } => {
                let Some(&start) = line_offsets.get(raw_idx) else {
                    return vec![String::new(); col_count];
                };
                let slice = line_slice(mmap, start);
                parse_jsonl_line(slice, keys)
            }
            Storage::Parquet { rows } => rows
                .get(raw_idx)
                .cloned()
                .unwrap_or_else(|| vec![String::new(); col_count]),
        }
    }

    fn raw_line_text(&self, raw_idx: usize) -> String {
        match &self.storage {
            Storage::Delimited {
                mmap, line_offsets, ..
            }
            | Storage::Jsonl {
                mmap, line_offsets, ..
            } => {
                let Some(&start) = line_offsets.get(raw_idx) else {
                    return String::new();
                };
                String::from_utf8_lossy(line_slice(mmap, start)).into_owned()
            }
            Storage::Parquet { rows } => rows
                .get(raw_idx)
                .map(|r| r.join(" "))
                .unwrap_or_default(),
        }
    }

    pub fn get_rows(&self, offset: usize, limit: usize) -> RowsPage {
        let start = Instant::now();
        let total_filtered = self.filtered_len();
        let end = (offset + limit).min(total_filtered);
        let mut rows = Vec::with_capacity(end.saturating_sub(offset));

        for view_idx in offset..end {
            let raw_idx = match &self.filtered {
                Some(indices) => indices[view_idx],
                None => view_idx,
            };
            rows.push(RowItem {
                row_index: raw_idx + 1,
                cells: self.read_row(raw_idx),
            });
        }

        RowsPage {
            offset,
            total_filtered,
            rows,
            elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
        }
    }

    pub fn filter(&mut self, query: &str, mode: FilterMode) -> Result<FilterResult, String> {
        let start = Instant::now();
        let trimmed = query.trim();
        let total_rows = self.total_rows();

        if trimmed.is_empty() {
            self.filtered = None;
            return Ok(FilterResult {
                total_rows,
                filtered_rows: total_rows,
                elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
            });
        }

        let matched: Vec<usize> = match mode {
            FilterMode::Text => {
                let needle = trimmed.to_ascii_lowercase();
                (0..total_rows)
                    .into_par_iter()
                    .filter(|&i| self.raw_line_text(i).to_ascii_lowercase().contains(&needle))
                    .collect()
            }
            FilterMode::Regex => {
                let re = RegexBuilder::new(trimmed)
                    .case_insensitive(true)
                    .build()
                    .map_err(|e| format!("Invalid regex: {e}"))?;
                (0..total_rows)
                    .into_par_iter()
                    .filter(|&i| re.is_match(&self.raw_line_text(i)))
                    .collect()
            }
            FilterMode::Query => {
                let clauses = parse_query_clauses(trimmed, &self.columns)?;
                (0..total_rows)
                    .into_par_iter()
                    .filter(|&i| {
                        let cells = self.read_row(i);
                        clauses.iter().all(|c| c.matches(&cells))
                    })
                    .collect()
            }
        };

        let filtered_rows = matched.len();
        self.filtered = Some(matched);

        Ok(FilterResult {
            total_rows,
            filtered_rows,
            elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
        })
    }

    pub fn column_stats(&self, col_index: usize) -> Result<ColumnStats, String> {
        let start = Instant::now();
        let column = self
            .columns
            .get(col_index)
            .cloned()
            .ok_or_else(|| "Column index out of range".to_string())?;

        let total = self.filtered_len();
        let sample_cap = total.min(250_000);
        let step = if total > sample_cap {
            (total as f64 / sample_cap as f64).max(1.0)
        } else {
            1.0
        };

        let mut non_null_count = 0usize;
        let mut null_count = 0usize;
        let mut freq: HashMap<String, usize> = HashMap::new();
        let mut nums: Vec<f64> = Vec::new();
        let mut sampled_rows = 0usize;

        let mut cursor = 0.0f64;
        while (cursor as usize) < total && sampled_rows < sample_cap {
            let view_idx = cursor as usize;
            let raw_idx = match &self.filtered {
                Some(indices) => indices[view_idx],
                None => view_idx,
            };
            let cells = self.read_row(raw_idx);
            let val = cells.get(col_index).map(|s| s.trim()).unwrap_or("");
            sampled_rows += 1;

            if val.is_empty() || val.eq_ignore_ascii_case("null") || val.eq_ignore_ascii_case("nan")
            {
                null_count += 1;
            } else {
                non_null_count += 1;
                if freq.len() < 50_000 || freq.contains_key(val) {
                    *freq.entry(val.to_string()).or_insert(0) += 1;
                }
                if let Ok(n) = val.parse::<f64>()
                    && n.is_finite()
                {
                    nums.push(n);
                }
            }
            cursor += step;
        }

        let distinct_count = freq.len();
        let mut pairs: Vec<(String, usize)> = freq.into_iter().collect();
        pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        pairs.truncate(6);

        let denom = non_null_count.max(1) as f64;
        let top_values = pairs
            .into_iter()
            .map(|(value, count)| TopValue {
                value,
                count,
                ratio: count as f64 / denom,
            })
            .collect();

        let (min, max, mean, median) = if !nums.is_empty() && nums.len() * 2 >= non_null_count {
            nums.sort_by(|a, b| a.total_cmp(b));
            let min_v = nums[0];
            let max_v = nums[nums.len() - 1];
            let sum: f64 = nums.iter().sum();
            let mean_v = sum / nums.len() as f64;
            let mid = nums.len() / 2;
            let med_v = if nums.len().is_multiple_of(2) {
                (nums[mid - 1] + nums[mid]) / 2.0
            } else {
                nums[mid]
            };
            (Some(min_v), Some(max_v), Some(mean_v), Some(med_v))
        } else {
            (None, None, None, None)
        };

        Ok(ColumnStats {
            column,
            sampled_rows,
            non_null_count,
            null_count,
            null_ratio: if sampled_rows > 0 {
                null_count as f64 / sampled_rows as f64
            } else {
                0.0
            },
            distinct_count,
            min,
            max,
            mean,
            median,
            top_values,
            elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
        })
    }

    pub fn export_filtered(&self, target: &Path, as_jsonl: bool) -> Result<usize, String> {
        let file = File::create(target).map_err(|e| format!("Cannot create export file: {e}"))?;
        let mut writer = BufWriter::new(file);
        let total = self.filtered_len();

        if !as_jsonl {
            let header: Vec<String> = self.columns.iter().map(|c| csv_escape(&c.name)).collect();
            writeln!(writer, "{}", header.join(","))
                .map_err(|e| format!("Write failed: {e}"))?;
        }

        for view_idx in 0..total {
            let raw_idx = match &self.filtered {
                Some(indices) => indices[view_idx],
                None => view_idx,
            };
            let cells = self.read_row(raw_idx);
            if as_jsonl {
                let mut map = serde_json::Map::with_capacity(self.columns.len());
                for (col, val) in self.columns.iter().zip(cells) {
                    map.insert(col.name.clone(), serde_json::Value::String(val));
                }
                serde_json::to_writer(&mut writer, &map)
                    .map_err(|e| format!("JSON serialize failed: {e}"))?;
                writeln!(writer).map_err(|e| format!("Write failed: {e}"))?;
            } else {
                let escaped: Vec<String> = cells.iter().map(|c| csv_escape(c)).collect();
                writeln!(writer, "{}", escaped.join(","))
                    .map_err(|e| format!("Write failed: {e}"))?;
            }
        }
        writer.flush().map_err(|e| format!("Flush failed: {e}"))?;
        Ok(total)
    }
}

fn load_delimited(path: &Path, format: DatasetFormat) -> Result<(Vec<ColumnMeta>, Storage), String> {
    let file = File::open(path).map_err(|e| format!("Cannot open file: {e}"))?;
    let mmap = unsafe { Mmap::map(&file).map_err(|e| format!("Failed to mmap file: {e}"))? };
    if mmap.is_empty() {
        return Err("File is empty".to_string());
    }

    let first_line = line_slice(&mmap, 0);
    let delimiter = if format == DatasetFormat::Tsv {
        b'\t'
    } else {
        detect_delimiter(first_line)
    };

    let headers = parse_csv_line(first_line, delimiter);
    if headers.is_empty() {
        return Err("No columns detected in header row".to_string());
    }

    let mut line_offsets = Vec::new();
    let len = mmap.len();
    for nl_pos in memchr_iter(b'\n', &mmap) {
        let next = nl_pos + 1;
        if next < len && mmap[next] != b'\r' && mmap[next] != b'\n' {
            line_offsets.push(next);
        }
    }

    let sample_rows: Vec<Vec<String>> = line_offsets
        .iter()
        .take(200)
        .map(|&off| parse_csv_line(line_slice(&mmap, off), delimiter))
        .collect();

    let columns = infer_column_meta(&headers, &sample_rows);

    Ok((
        columns,
        Storage::Delimited {
            mmap,
            delimiter,
            line_offsets,
        },
    ))
}

fn load_jsonl(path: &Path) -> Result<(Vec<ColumnMeta>, Storage), String> {
    let file = File::open(path).map_err(|e| format!("Cannot open JSONL file: {e}"))?;
    let mmap = unsafe { Mmap::map(&file).map_err(|e| format!("Failed to mmap file: {e}"))? };
    if mmap.is_empty() {
        return Err("JSONL file is empty".to_string());
    }

    let mut line_offsets = Vec::new();
    let len = mmap.len();
    if mmap[0] != b'\r' && mmap[0] != b'\n' {
        line_offsets.push(0);
    }
    for nl_pos in memchr_iter(b'\n', &mmap) {
        let next = nl_pos + 1;
        if next < len && mmap[next] != b'\r' && mmap[next] != b'\n' {
            line_offsets.push(next);
        }
    }

    let mut keys = Vec::new();
    let mut seen = HashMap::new();
    for &off in line_offsets.iter().take(200) {
        let slice = line_slice(&mmap, off);
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_slice::<serde_json::Value>(slice)
        {
            for k in map.keys() {
                if !seen.contains_key(k) {
                    seen.insert(k.clone(), keys.len());
                    keys.push(k.clone());
                }
            }
        }
    }
    if keys.is_empty() {
        keys.push("value".to_string());
    }

    let sample_rows: Vec<Vec<String>> = line_offsets
        .iter()
        .take(200)
        .map(|&off| parse_jsonl_line(line_slice(&mmap, off), &keys))
        .collect();

    let columns = infer_column_meta(&keys, &sample_rows);

    Ok((
        columns,
        Storage::Jsonl {
            mmap,
            line_offsets,
            keys,
        },
    ))
}

fn load_parquet(path: &Path) -> Result<(Vec<ColumnMeta>, Storage), String> {
    let file = File::open(path).map_err(|e| format!("Cannot open Parquet file: {e}"))?;
    let builder = ParquetRecordBatchReaderBuilder::try_new(file)
        .map_err(|e| format!("Invalid Parquet file: {e}"))?;
    let schema = builder.schema().clone();
    let reader = builder
        .with_batch_size(8192)
        .build()
        .map_err(|e| format!("Failed to build Parquet reader: {e}"))?;

    let mut rows: Vec<Vec<String>> = Vec::new();
    let options = FormatOptions::default();

    for batch_res in reader {
        let batch = batch_res.map_err(|e| format!("Parquet read error: {e}"))?;
        let formatters: Vec<ArrayFormatter> = (0..batch.num_columns())
            .map(|c| {
                ArrayFormatter::try_new(batch.column(c).as_ref(), &options)
                    .map_err(|e| format!("Arrow format error: {e}"))
            })
            .collect::<Result<Vec<_>, _>>()?;

        for row_idx in 0..batch.num_rows() {
            let mut row = Vec::with_capacity(batch.num_columns());
            for fmt in &formatters {
                row.push(fmt.value(row_idx).to_string());
            }
            rows.push(row);
        }
    }

    let headers: Vec<String> = schema.fields().iter().map(|f| f.name().clone()).collect();
    let sample_rows: Vec<Vec<String>> = rows.iter().take(200).cloned().collect();
    let columns = infer_column_meta(&headers, &sample_rows);

    Ok((columns, Storage::Parquet { rows }))
}

fn line_slice(mmap: &[u8], start: usize) -> &[u8] {
    let rest = &mmap[start..];
    let end = memchr::memchr(b'\n', rest).unwrap_or(rest.len());
    let mut slice = &rest[..end];
    if slice.ends_with(b"\r") {
        slice = &slice[..slice.len() - 1];
    }
    slice
}

fn detect_delimiter(line: &[u8]) -> u8 {
    let candidates = *b",;\t|";
    let mut best = b',';
    let mut best_count = 0usize;
    for &delim in &candidates {
        let count = line.iter().filter(|&&b| b == delim).count();
        if count > best_count {
            best_count = count;
            best = delim;
        }
    }
    best
}

pub fn parse_csv_line(line: &[u8], delimiter: u8) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = Vec::new();
    let mut in_quotes = false;
    let mut i = 0;

    while i < line.len() {
        let b = line[i];
        if in_quotes {
            if b == b'"' {
                if i + 1 < line.len() && line[i + 1] == b'"' {
                    current.push(b'"');
                    i += 2;
                    continue;
                } else {
                    in_quotes = false;
                }
            } else {
                current.push(b);
            }
        } else if b == b'"' && current.is_empty() {
            in_quotes = true;
        } else if b == delimiter {
            fields.push(String::from_utf8_lossy(&current).into_owned());
            current.clear();
        } else {
            current.push(b);
        }
        i += 1;
    }
    fields.push(String::from_utf8_lossy(&current).into_owned());
    fields
}

fn parse_jsonl_line(line: &[u8], keys: &[String]) -> Vec<String> {
    match serde_json::from_slice::<serde_json::Value>(line) {
        Ok(serde_json::Value::Object(map)) => keys
            .iter()
            .map(|k| match map.get(k) {
                None | Some(serde_json::Value::Null) => String::new(),
                Some(serde_json::Value::String(s)) => s.clone(),
                Some(other) => other.to_string(),
            })
            .collect(),
        Ok(other) => {
            let mut out = vec![String::new(); keys.len()];
            if !out.is_empty() {
                out[0] = other.to_string();
            }
            out
        }
        Err(_) => vec![String::new(); keys.len()],
    }
}

fn infer_column_meta(headers: &[String], sample_rows: &[Vec<String>]) -> Vec<ColumnMeta> {
    headers
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let mut non_empty = 0usize;
            let mut num_hits = 0usize;
            let mut bool_hits = 0usize;
            let mut obj_hits = 0usize;

            for row in sample_rows {
                let Some(val) = row.get(index) else {
                    continue;
                };
                let t = val.trim();
                if t.is_empty() || t.eq_ignore_ascii_case("null") {
                    continue;
                }
                non_empty += 1;
                if t.parse::<f64>().is_ok() {
                    num_hits += 1;
                } else if t.eq_ignore_ascii_case("true") || t.eq_ignore_ascii_case("false") {
                    bool_hits += 1;
                } else if (t.starts_with('{') && t.ends_with('}'))
                    || (t.starts_with('[') && t.ends_with(']'))
                {
                    obj_hits += 1;
                }
            }

            let kind = if non_empty == 0 {
                ColumnKind::String
            } else if num_hits * 10 >= non_empty * 8 {
                ColumnKind::Number
            } else if bool_hits * 10 >= non_empty * 8 {
                ColumnKind::Boolean
            } else if obj_hits * 10 >= non_empty * 8 {
                ColumnKind::Object
            } else {
                ColumnKind::String
            };

            ColumnMeta {
                index,
                name: name.trim().to_string(),
                kind,
            }
        })
        .collect()
}

fn csv_escape(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

enum QueryOp {
    Eq,
    Ne,
    Gt,
    Gte,
    Lt,
    Lte,
    Contains,
}

struct QueryClause {
    col_index: usize,
    op: QueryOp,
    raw_value: String,
    num_value: Option<f64>,
}

impl QueryClause {
    fn matches(&self, cells: &[String]) -> bool {
        let cell = cells.get(self.col_index).map(|s| s.trim()).unwrap_or("");
        match self.op {
            QueryOp::Eq => cell.eq_ignore_ascii_case(&self.raw_value),
            QueryOp::Ne => !cell.eq_ignore_ascii_case(&self.raw_value),
            QueryOp::Contains => cell
                .to_ascii_lowercase()
                .contains(&self.raw_value.to_ascii_lowercase()),
            QueryOp::Gt | QueryOp::Gte | QueryOp::Lt | QueryOp::Lte => {
                let (Ok(a), Some(b)) = (cell.parse::<f64>(), self.num_value) else {
                    return false;
                };
                match self.op {
                    QueryOp::Gt => a > b,
                    QueryOp::Gte => a >= b,
                    QueryOp::Lt => a < b,
                    QueryOp::Lte => a <= b,
                    _ => false,
                }
            }
        }
    }
}

fn parse_query_clauses(input: &str, columns: &[ColumnMeta]) -> Result<Vec<QueryClause>, String> {
    let mut clauses = Vec::new();
    for part in input.split("&&") {
        let expr = part.trim();
        if expr.is_empty() {
            continue;
        }
        let ops = [
            (">=", QueryOp::Gte),
            ("<=", QueryOp::Lte),
            ("!=", QueryOp::Ne),
            ("==", QueryOp::Eq),
            ("~", QueryOp::Contains),
            (">", QueryOp::Gt),
            ("<", QueryOp::Lt),
            ("=", QueryOp::Eq),
        ];

        let mut matched_op = None;
        for (sym, op) in ops {
            if let Some(pos) = expr.find(sym) {
                let col_name = expr[..pos].trim();
                let val_raw = expr[pos + sym.len()..]
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'');
                let col = columns
                    .iter()
                    .find(|c| c.name.eq_ignore_ascii_case(col_name))
                    .ok_or_else(|| format!("Unknown column '{col_name}'"))?;
                matched_op = Some(QueryClause {
                    col_index: col.index,
                    op,
                    raw_value: val_raw.to_string(),
                    num_value: val_raw.parse::<f64>().ok(),
                });
                break;
            }
        }
        match matched_op {
            Some(c) => clauses.push(c),
            None => {
                return Err(format!(
                    "Invalid query expression '{expr}'. Use e.g. amount > 500 && status == paid"
                ));
            }
        }
    }
    Ok(clauses)
}

pub fn generate_benchmark_csv(target: &Path, row_count: usize) -> Result<(), String> {
    let file = File::create(target).map_err(|e| format!("Cannot create benchmark CSV: {e}"))?;
    let mut w = BufWriter::with_capacity(1 << 20, file);
    writeln!(w, "id,timestamp,service,region,status,latency_ms,payload_bytes,amount_usd")
        .map_err(|e| e.to_string())?;

    let services = ["api-gateway", "auth-core", "ledger-sync", "search-idx", "billing-worker"];
    let regions = ["us-east-1", "eu-central-1", "ap-northeast-1", "sa-east-1"];
    let statuses = ["ok", "ok", "ok", "ok", "degraded", "timeout", "error"];

    let mut state: u64 = 0x5EED_CAFE_1234_5678;
    for i in 1..=row_count {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let svc = services[(state as usize) % services.len()];
        let reg = regions[((state >> 8) as usize) % regions.len()];
        let st = statuses[((state >> 16) as usize) % statuses.len()];
        let lat = ((state >> 24) % 950) as f64 / 10.0 + 1.2;
        let bytes = 256 + ((state >> 32) % 65536);
        let amount = ((state >> 40) % 250000) as f64 / 100.0;
        let sec = i % 60;
        let min = (i / 60) % 60;
        let hr = (i / 3600) % 24;
        writeln!(
            w,
            "{i},2026-12-25T{hr:02}:{min:02}:{sec:02}Z,{svc},{reg},{st},{lat:.1},{bytes},{amount:.2}"
        )
        .map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_quoted_csv_lines() {
        let fields = parse_csv_line(br#"101,"Acme, Corp","He said ""ok""",42.5"#, b',');
        assert_eq!(fields, vec!["101", "Acme, Corp", "He said \"ok\"", "42.5"]);
    }

    #[test]
    fn opens_filters_and_profiles_generated_csv() {
        let path = std::env::temp_dir().join("stratum_unit_test.csv");
        generate_benchmark_csv(&path, 2000).expect("generate csv");

        let (mut ds, _) = LoadedDataset::open(&path).expect("open csv");
        assert_eq!(ds.total_rows(), 2000);
        assert_eq!(ds.columns.len(), 8);

        let res = ds
            .filter("status == error && latency_ms > 20", FilterMode::Query)
            .expect("query filter");
        assert!(res.filtered_rows > 0 && res.filtered_rows < 2000);

        let stats = ds.column_stats(5).expect("latency stats");
        assert!(stats.min.is_some() && stats.max.is_some());

        let _ = std::fs::remove_file(&path);
    }
}
