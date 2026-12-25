<p align="center">
  <img src="./public/stratum.svg" alt="Stratum" width="84" height="84" />
</p>

<h1 align="center">Stratum</h1>

<p align="center">
  Instant memory-mapped viewer and profiler for multi-gigabyte CSV, TSV, JSONL, and Apache Parquet files.
</p>

<p align="center">
  <a href="https://github.com/rodyuzuriaga/Stratum/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/rodyuzuriaga/Stratum/ci.yml?style=flat-square&label=CI" alt="CI" /></a>
  <a href="https://github.com/rodyuzuriaga/Stratum/releases"><img src="https://img.shields.io/github/v/release/rodyuzuriaga/Stratum?style=flat-square&color=18181b" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-27272a?style=flat-square" alt="License" /></a>
  <img src="https://img.shields.io/badge/core-Rust%20%2B%20Tauri%20v2-18181b?style=flat-square" alt="Rust and Tauri v2" />
</p>

## Overview

Spreadsheets stall past a million rows and text editors freeze on 500 MB log files. Stratum maps CSV, TSV, and JSONL files directly into virtual memory (`memmap2`), indexes line offsets with SIMD (`memchr`), reads Apache Parquet natively via Arrow (`parquet` / `arrow-cast`), and renders only the visible viewport inside a virtualized grid.

Every operation runs locally with zero telemetry and zero cloud uploads.

## Capabilities

* **Memory-mapped I/O**: Opens multi-gigabyte CSV, TSV, and JSONL files in milliseconds without loading the full file into heap memory.
* **Native Apache Parquet**: Decodes Snappy, Zstd, Gzip, and LZ4 Parquet files directly in Rust without Python or JVM dependencies.
* **Parallel filtering**: Multi-core filtering via Rayon across three modes: plain text, case-insensitive regular expressions, and typed column queries (`latency_ms > 50 && status == error`).
* **Column profiler**: Click any column header to compute null rate, distinct count, min, max, mean, median, and top value frequency distribution.
* **Row inspector**: Click any row to inspect formatted fields and pretty-printed nested JSON payloads, with one-click copy.
* **Filtered export**: Export active filter results to CSV or JSONL via the native OS save dialog.

## Architecture

| Layer | Technology | Responsibility |
| :--- | :--- | :--- |
| Desktop engine | Rust, `memmap2`, `memchr`, `rayon`, `parquet`, `rfd` | Zero-copy file mapping, SIMD line indexing, Parquet decoding, parallel filtering, native file dialogs |
| Desktop shell | Tauri v2 (`custom-protocol`) | Lightweight native WebView2 binary with embedded frontend |
| Web & UI | TypeScript, React 19, Tailwind CSS v4 | Virtualized data grid, filter bar, column profiler, row inspector, local browser fallback |

## Building from source

Prerequisites: Node.js 22+ and Rust toolchain (stable).

```bash
git clone https://github.com/rodyuzuriaga/Stratum.git
cd Stratum
npm install
```

Run tests and production web build:

```bash
npm run typecheck
npm run test:unit
npm run build
npm run test:e2e
```

Build standalone native desktop executable:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --release --manifest-path src-tauri/Cargo.toml
```

## License

MIT. See [LICENSE](./LICENSE).
