import type {
  ColumnKind,
  ColumnMeta,
  ColumnStats,
  DatasetFormat,
  DatasetSummary,
  FilterMode,
  FilterResult,
  RowItem,
  RowsPage,
  TopValue,
} from "./types";

interface QueryClause {
  colIndex: number;
  op: "==" | "!=" | ">" | ">=" | "<" | "<=" | "~";
  rawValue: string;
  numValue: number | null;
}

export function parseCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

export function detectDelimiter(headerLine: string): string {
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = 0;
  for (const delim of candidates) {
    let count = 0;
    for (let i = 0; i < headerLine.length; i++) {
      if (headerLine[i] === delim) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function inferColumnMeta(headers: string[], sampleRows: string[][]): ColumnMeta[] {
  return headers.map((rawName, index) => {
    let nonEmpty = 0;
    let numHits = 0;
    let boolHits = 0;
    let objHits = 0;

    for (const row of sampleRows) {
      const val = (row[index] ?? "").trim();
      if (!val || val.toLowerCase() === "null") continue;
      nonEmpty++;
      if (!Number.isNaN(Number(val))) {
        numHits++;
      } else if (val.toLowerCase() === "true" || val.toLowerCase() === "false") {
        boolHits++;
      } else if (
        (val.startsWith("{") && val.endsWith("}")) ||
        (val.startsWith("[") && val.endsWith("]"))
      ) {
        objHits++;
      }
    }

    let kind: ColumnKind = "string";
    if (nonEmpty > 0) {
      if (numHits * 10 >= nonEmpty * 8) kind = "number";
      else if (boolHits * 10 >= nonEmpty * 8) kind = "boolean";
      else if (objHits * 10 >= nonEmpty * 8) kind = "object";
    }

    return { index, name: rawName.trim(), kind };
  });
}

export function parseQueryClauses(input: string, columns: ColumnMeta[]): QueryClause[] {
  const clauses: QueryClause[] = [];
  const ops: Array<QueryClause["op"] | "="> = [">=", "<=", "!=", "==", "~", ">", "<", "="];

  for (const rawPart of input.split("&&")) {
    const expr = rawPart.trim();
    if (!expr) continue;

    let matched: QueryClause | null = null;
    for (const sym of ops) {
      const pos = expr.indexOf(sym);
      if (pos !== -1) {
        const colName = expr.slice(0, pos).trim();
        const valRaw = expr
          .slice(pos + sym.length)
          .trim()
          .replace(/^['"]|['"]$/g, "");
        const col = columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
        if (!col) {
          throw new Error(`Unknown column '${colName}'`);
        }
        const parsedNum = valRaw !== "" && !Number.isNaN(Number(valRaw)) ? Number(valRaw) : null;
        matched = {
          colIndex: col.index,
          op: sym === "=" ? "==" : sym,
          rawValue: valRaw,
          numValue: parsedNum,
        };
        break;
      }
    }

    if (!matched) {
      throw new Error(
        `Invalid query expression '${expr}'. Example: latency_ms > 40 && status == error`
      );
    }
    clauses.push(matched);
  }

  return clauses;
}

function matchClause(clause: QueryClause, cells: string[]): boolean {
  const cell = (cells[clause.colIndex] ?? "").trim();
  switch (clause.op) {
    case "==":
      return cell.toLowerCase() === clause.rawValue.toLowerCase();
    case "!=":
      return cell.toLowerCase() !== clause.rawValue.toLowerCase();
    case "~":
      return cell.toLowerCase().includes(clause.rawValue.toLowerCase());
    case ">":
    case ">=":
    case "<":
    case "<=": {
      if (clause.numValue === null || cell === "") return false;
      const num = Number(cell);
      if (Number.isNaN(num)) return false;
      if (clause.op === ">") return num > clause.numValue;
      if (clause.op === ">=") return num >= clause.numValue;
      if (clause.op === "<") return num < clause.numValue;
      return num <= clause.numValue;
    }
  }
}

export class WebTabularEngine {
  private fileName = "";
  private format: DatasetFormat = "csv";
  private fileSizeBytes = 0;
  private columns: ColumnMeta[] = [];
  private rows: string[][] = [];
  private rawLines: string[] = [];
  private filtered: number[] | null = null;

  loadText(fileName: string, text: string, formatHint?: DatasetFormat): DatasetSummary {
    const t0 = performance.now();
    this.fileName = fileName;
    this.fileSizeBytes = new Blob([text]).size;
    this.filtered = null;

    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    const format: DatasetFormat =
      formatHint ??
      (ext === "tsv" || ext === "tab"
        ? "tsv"
        : ext === "jsonl" || ext === "ndjson"
          ? "jsonl"
          : "csv");
    this.format = format;

    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length === 0) {
      throw new Error("File is empty");
    }

    if (format === "jsonl") {
      const keys: string[] = [];
      const seen = new Set<string>();
      const sampleCount = Math.min(lines.length, 200);
      for (let i = 0; i < sampleCount; i++) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            for (const k of Object.keys(parsed)) {
              if (!seen.has(k)) {
                seen.add(k);
                keys.push(k);
              }
            }
          }
        } catch {
          // ignore malformed sample line
        }
      }
      if (keys.length === 0) keys.push("value");

      this.rawLines = lines;
      this.rows = lines.map((line) => {
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return keys.map((k) => {
              const v = parsed[k];
              if (v === null || v === undefined) return "";
              return typeof v === "string" ? v : JSON.stringify(v);
            });
          }
          const out = new Array(keys.length).fill("");
          out[0] = String(parsed);
          return out;
        } catch {
          return new Array(keys.length).fill("");
        }
      });
      this.columns = inferColumnMeta(keys, this.rows.slice(0, 200));
    } else {
      const delim = format === "tsv" ? "\t" : detectDelimiter(lines[0]);
      const headers = parseCsvLine(lines[0], delim);
      if (headers.length === 0) {
        throw new Error("No columns detected in header row");
      }
      const dataLines = lines.slice(1);
      this.rawLines = dataLines;
      this.rows = dataLines.map((l) => {
        const parsed = parseCsvLine(l, delim);
        while (parsed.length < headers.length) parsed.push("");
        return parsed.slice(0, headers.length);
      });
      this.columns = inferColumnMeta(headers, this.rows.slice(0, 200));
    }

    const loadMs = performance.now() - t0;
    return {
      fileName: this.fileName,
      filePath: `local://${this.fileName}`,
      format: this.format,
      fileSizeBytes: this.fileSizeBytes,
      totalRows: this.rows.length,
      filteredRows: this.rows.length,
      columns: this.columns,
      loadMs,
    };
  }

  loadBuiltInDataset(kind: "telemetry" | "jsonl" | "ledger", count = 25000): DatasetSummary {
    const t0 = performance.now();
    this.filtered = null;

    let state = 0x5eed1234;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };

    if (kind === "jsonl") {
      const services = ["edge-router", "auth-token", "billing-api", "ingest-pipe", "cache-node"];
      const levels = ["info", "info", "info", "warn", "error"];
      const regions = ["us-east-1", "eu-west-1", "ap-southeast-1", "sa-east-1"];
      const rows: string[][] = new Array(count);
      const rawLines: string[] = new Array(count);
      const keys = ["event_id", "timestamp", "level", "service", "region", "duration_ms", "meta"];
      let bytes = 0;

      for (let i = 0; i < count; i++) {
        const n1 = next();
        const n2 = next();
        const svc = services[n1 % services.length];
        const lvl = levels[(n1 >>> 4) % levels.length];
        const reg = regions[(n1 >>> 8) % regions.length];
        const dur = (((n2 % 880) / 10) + 1.4).toFixed(1);
        const sec = String(i % 60).padStart(2, "0");
        const min = String(Math.floor(i / 60) % 60).padStart(2, "0");
        const hr = String(Math.floor(i / 3600) % 24).padStart(2, "0");
        const ts = `2026-12-25T${hr}:${min}:${sec}Z`;
        const meta = JSON.stringify({
          retry: lvl === "error" ? (n2 % 3) + 1 : 0,
          shard: (n2 >>> 12) % 16,
          tls: "1.3",
        });
        const id = `evt_${String(i + 1).padStart(7, "0")}`;
        const row = [id, ts, lvl, svc, reg, dur, meta];
        rows[i] = row;
        const line = `{"event_id":"${id}","timestamp":"${ts}","level":"${lvl}","service":"${svc}","region":"${reg}","duration_ms":${dur},"meta":${meta}}`;
        rawLines[i] = line;
        bytes += line.length + 1;
      }

      this.fileName = "audit-logs.jsonl";
      this.format = "jsonl";
      this.fileSizeBytes = bytes;
      this.rows = rows;
      this.rawLines = rawLines;
      this.columns = inferColumnMeta(keys, rows.slice(0, 200));
    } else if (kind === "ledger") {
      const currencies = ["USD", "EUR", "GBP", "JPY", "PEN"];
      const accounts = ["treasury-core", "settlement-eu", "merchant-pool", "clearing-us", "fx-desk"];
      const states = ["settled", "settled", "settled", "pending", "reversed"];
      const rows: string[][] = new Array(count);
      const rawLines: string[] = new Array(count);
      const headers = ["tx_id", "posted_at", "account", "currency", "state", "amount", "fee_bps"];
      let bytes = headers.join("\t").length + 1;

      for (let i = 0; i < count; i++) {
        const n1 = next();
        const n2 = next();
        const acc = accounts[n1 % accounts.length];
        const cur = currencies[(n1 >>> 5) % currencies.length];
        const st = states[(n1 >>> 9) % states.length];
        const amount = ((n2 % 950000) / 100 + 4.5).toFixed(2);
        const fee = String((n2 >>> 16) % 45 + 5);
        const id = `TX-${1000000 + i}`;
        const day = String((i % 28) + 1).padStart(2, "0");
        const posted = `2026-12-${day}`;
        const row = [id, posted, acc, cur, st, amount, fee];
        rows[i] = row;
        const line = row.join("\t");
        rawLines[i] = line;
        bytes += line.length + 1;
      }

      this.fileName = "financial-ledger.tsv";
      this.format = "tsv";
      this.fileSizeBytes = bytes;
      this.rows = rows;
      this.rawLines = rawLines;
      this.columns = inferColumnMeta(headers, rows.slice(0, 200));
    } else {
      const services = ["api-gateway", "auth-core", "ledger-sync", "search-idx", "billing-worker"];
      const regions = ["us-east-1", "eu-central-1", "ap-northeast-1", "sa-east-1"];
      const statuses = ["ok", "ok", "ok", "ok", "degraded", "timeout", "error"];
      const rows: string[][] = new Array(count);
      const rawLines: string[] = new Array(count);
      const headers = [
        "id",
        "timestamp",
        "service",
        "region",
        "status",
        "latency_ms",
        "payload_bytes",
        "amount_usd",
      ];
      let bytes = headers.join(",").length + 1;

      for (let i = 0; i < count; i++) {
        const n1 = next();
        const n2 = next();
        const svc = services[n1 % services.length];
        const reg = regions[(n1 >>> 5) % regions.length];
        const st = statuses[(n1 >>> 9) % statuses.length];
        const lat = (((n2 % 950) / 10) + 1.2).toFixed(1);
        const payload = String(256 + ((n2 >>> 10) % 65536));
        const amount = ((n2 % 250000) / 100).toFixed(2);
        const sec = String(i % 60).padStart(2, "0");
        const min = String(Math.floor(i / 60) % 60).padStart(2, "0");
        const hr = String(Math.floor(i / 3600) % 24).padStart(2, "0");
        const row = [
          String(i + 1),
          `2026-12-25T${hr}:${min}:${sec}Z`,
          svc,
          reg,
          st,
          lat,
          payload,
          amount,
        ];
        rows[i] = row;
        const line = row.join(",");
        rawLines[i] = line;
        bytes += line.length + 1;
      }

      this.fileName = "telemetry-events.csv";
      this.format = "csv";
      this.fileSizeBytes = bytes;
      this.rows = rows;
      this.rawLines = rawLines;
      this.columns = inferColumnMeta(headers, rows.slice(0, 200));
    }

    const loadMs = performance.now() - t0;
    return {
      fileName: this.fileName,
      filePath: `local://${this.fileName}`,
      format: this.format,
      fileSizeBytes: this.fileSizeBytes,
      totalRows: this.rows.length,
      filteredRows: this.rows.length,
      columns: this.columns,
      loadMs,
    };
  }

  getRows(offset: number, limit: number): RowsPage {
    const t0 = performance.now();
    const totalFiltered = this.filtered ? this.filtered.length : this.rows.length;
    const end = Math.min(offset + limit, totalFiltered);
    const out: RowItem[] = [];

    for (let i = offset; i < end; i++) {
      const rawIdx = this.filtered ? this.filtered[i] : i;
      out.push({
        rowIndex: rawIdx + 1,
        cells: this.rows[rawIdx],
      });
    }

    return {
      offset,
      totalFiltered,
      rows: out,
      elapsedMs: performance.now() - t0,
    };
  }

  filter(query: string, mode: FilterMode): FilterResult {
    const t0 = performance.now();
    const trimmed = query.trim();
    const totalRows = this.rows.length;

    if (!trimmed) {
      this.filtered = null;
      return {
        totalRows,
        filteredRows: totalRows,
        elapsedMs: performance.now() - t0,
      };
    }

    const matched: number[] = [];
    if (mode === "text") {
      const needle = trimmed.toLowerCase();
      for (let i = 0; i < totalRows; i++) {
        if (this.rawLines[i].toLowerCase().includes(needle)) {
          matched.push(i);
        }
      }
    } else if (mode === "regex") {
      let re: RegExp;
      try {
        re = new RegExp(trimmed, "i");
      } catch (e) {
        throw new Error(`Invalid regex: ${(e as Error).message}`);
      }
      for (let i = 0; i < totalRows; i++) {
        if (re.test(this.rawLines[i])) {
          matched.push(i);
        }
      }
    } else {
      const clauses = parseQueryClauses(trimmed, this.columns);
      for (let i = 0; i < totalRows; i++) {
        const cells = this.rows[i];
        if (clauses.every((c) => matchClause(c, cells))) {
          matched.push(i);
        }
      }
    }

    this.filtered = matched;
    return {
      totalRows,
      filteredRows: matched.length,
      elapsedMs: performance.now() - t0,
    };
  }

  getColumnStats(colIndex: number): ColumnStats {
    const t0 = performance.now();
    const column = this.columns[colIndex];
    if (!column) {
      throw new Error("Column index out of range");
    }

    const total = this.filtered ? this.filtered.length : this.rows.length;
    const freq = new Map<string, number>();
    const nums: number[] = [];
    let nonNullCount = 0;
    let nullCount = 0;

    for (let i = 0; i < total; i++) {
      const rawIdx = this.filtered ? this.filtered[i] : i;
      const val = (this.rows[rawIdx][colIndex] ?? "").trim();
      if (!val || val.toLowerCase() === "null" || val.toLowerCase() === "nan") {
        nullCount++;
      } else {
        nonNullCount++;
        freq.set(val, (freq.get(val) ?? 0) + 1);
        const n = Number(val);
        if (!Number.isNaN(n) && Number.isFinite(n)) {
          nums.push(n);
        }
      }
    }

    const pairs = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6);

    const denom = Math.max(1, nonNullCount);
    const topValues: TopValue[] = pairs.map(([value, count]) => ({
      value,
      count,
      ratio: count / denom,
    }));

    let min: number | null = null;
    let max: number | null = null;
    let mean: number | null = null;
    let median: number | null = null;

    if (nums.length > 0 && nums.length * 2 >= nonNullCount) {
      nums.sort((a, b) => a - b);
      min = nums[0];
      max = nums[nums.length - 1];
      let sum = 0;
      for (const n of nums) sum += n;
      mean = sum / nums.length;
      const mid = Math.floor(nums.length / 2);
      median = nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
    }

    return {
      column,
      sampledRows: total,
      nonNullCount,
      nullCount,
      nullRatio: total > 0 ? nullCount / total : 0,
      distinctCount: freq.size,
      min,
      max,
      mean,
      median,
      topValues,
      elapsedMs: performance.now() - t0,
    };
  }

  exportFilteredBlob(format: "csv" | "jsonl"): { blob: Blob; filename: string; count: number } {
    const total = this.filtered ? this.filtered.length : this.rows.length;
    const lines: string[] = [];

    if (format === "csv") {
      lines.push(this.columns.map((c) => csvEscape(c.name)).join(","));
      for (let i = 0; i < total; i++) {
        const rawIdx = this.filtered ? this.filtered[i] : i;
        lines.push(this.rows[rawIdx].map(csvEscape).join(","));
      }
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
      return { blob, filename: `${stripExt(this.fileName)}-filtered.csv`, count: total };
    } else {
      for (let i = 0; i < total; i++) {
        const rawIdx = this.filtered ? this.filtered[i] : i;
        const obj: Record<string, string> = {};
        const cells = this.rows[rawIdx];
        for (let c = 0; c < this.columns.length; c++) {
          obj[this.columns[c].name] = cells[c] ?? "";
        }
        lines.push(JSON.stringify(obj));
      }
      const blob = new Blob([lines.join("\n")], { type: "application/x-ndjson;charset=utf-8" });
      return { blob, filename: `${stripExt(this.fileName)}-filtered.jsonl`, count: total };
    }
  }
}

function csvEscape(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, "") || "stratum";
}
