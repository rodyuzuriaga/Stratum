#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;

use engine::{
    ColumnStats, DatasetSummary, FilterMode, FilterResult, LoadedDataset, RowsPage,
};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

struct AppState {
    dataset: Mutex<Option<LoadedDataset>>,
}

#[tauri::command]
async fn open_file_dialog(state: State<'_, AppState>) -> Result<Option<DatasetSummary>, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter(
                "Tabular Datasets",
                &["csv", "tsv", "jsonl", "ndjson", "parquet"],
            )
            .pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(path) = picked else {
        return Ok(None);
    };

    let (ds, load_ms) = tauri::async_runtime::spawn_blocking(move || LoadedDataset::open(&path))
        .await
        .map_err(|e| e.to_string())??;

    let summary = ds.summary(load_ms);
    let mut guard = state.dataset.lock().map_err(|e| e.to_string())?;
    *guard = Some(ds);
    Ok(Some(summary))
}

#[tauri::command]
async fn open_file_path(
    path: String,
    state: State<'_, AppState>,
) -> Result<DatasetSummary, String> {
    let pb = PathBuf::from(path);
    let (ds, load_ms) = tauri::async_runtime::spawn_blocking(move || LoadedDataset::open(&pb))
        .await
        .map_err(|e| e.to_string())??;
    let summary = ds.summary(load_ms);
    let mut guard = state.dataset.lock().map_err(|e| e.to_string())?;
    *guard = Some(ds);
    Ok(summary)
}

#[tauri::command]
async fn generate_benchmark(
    rows: usize,
    state: State<'_, AppState>,
) -> Result<DatasetSummary, String> {
    let clamped = rows.clamp(1_000, 2_000_000);
    let target = std::env::temp_dir().join(format!("stratum-benchmark-{clamped}.csv"));
    let target_clone = target.clone();

    let (ds, load_ms) = tauri::async_runtime::spawn_blocking(move || {
        engine::generate_benchmark_csv(&target_clone, clamped)?;
        LoadedDataset::open(&target_clone)
    })
    .await
    .map_err(|e| e.to_string())??;

    let summary = ds.summary(load_ms);
    let mut guard = state.dataset.lock().map_err(|e| e.to_string())?;
    *guard = Some(ds);
    Ok(summary)
}

#[tauri::command]
fn get_rows(offset: usize, limit: usize, state: State<'_, AppState>) -> Result<RowsPage, String> {
    let guard = state.dataset.lock().map_err(|e| e.to_string())?;
    let ds = guard
        .as_ref()
        .ok_or_else(|| "No dataset loaded".to_string())?;
    Ok(ds.get_rows(offset, limit.min(500)))
}

#[tauri::command]
fn filter_dataset(
    query: String,
    mode: FilterMode,
    state: State<'_, AppState>,
) -> Result<FilterResult, String> {
    let mut guard = state.dataset.lock().map_err(|e| e.to_string())?;
    let ds = guard
        .as_mut()
        .ok_or_else(|| "No dataset loaded".to_string())?;
    ds.filter(&query, mode)
}

#[tauri::command]
fn get_column_stats(
    col_index: usize,
    state: State<'_, AppState>,
) -> Result<ColumnStats, String> {
    let guard = state.dataset.lock().map_err(|e| e.to_string())?;
    let ds = guard
        .as_ref()
        .ok_or_else(|| "No dataset loaded".to_string())?;
    ds.column_stats(col_index)
}

#[tauri::command]
async fn export_filtered_dialog(
    format: String,
    state: State<'_, AppState>,
) -> Result<Option<usize>, String> {
    let as_jsonl = format.eq_ignore_ascii_case("jsonl");
    let ext = if as_jsonl { "jsonl" } else { "csv" };
    let filter_name = if as_jsonl {
        "JSON Lines"
    } else {
        "CSV Spreadsheet"
    };
    let default_name = format!("stratum-export.{ext}");

    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&default_name)
            .add_filter(filter_name, &[ext])
            .save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(mut path) = picked else {
        return Ok(None);
    };
    if path.extension().is_none() {
        path.set_extension(ext);
    }

    let guard = state.dataset.lock().map_err(|e| e.to_string())?;
    let ds = guard
        .as_ref()
        .ok_or_else(|| "No dataset loaded".to_string())?;
    let count = ds.export_filtered(&path, as_jsonl)?;
    Ok(Some(count))
}

fn main() {
    tauri::Builder::default()
        .manage(AppState {
            dataset: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            open_file_dialog,
            open_file_path,
            generate_benchmark,
            get_rows,
            filter_dataset,
            get_column_stats,
            export_filtered_dialog
        ])
        .run(tauri::generate_context!())
        .expect("error while running Stratum");
}
