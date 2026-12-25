import { describe, expect, it } from "vitest";
import { detectDelimiter, parseCsvLine, WebTabularEngine } from "../../src/engine/webEngine";

describe("Stratum tabular engine", () => {
  it("parses RFC-4180 quoted CSV fields with escaped quotes", () => {
    const row = parseCsvLine('101,"Acme, Corp","He said ""ok""",42.5', ",");
    expect(row).toEqual(["101", "Acme, Corp", 'He said "ok"', "42.5"]);
  });

  it("detects semicolon and tab delimiters automatically", () => {
    expect(detectDelimiter("id;name;amount;status")).toBe(";");
    expect(detectDelimiter("id\tname\tamount\tstatus")).toBe("\t");
  });

  it("filters rows using Text, Regex, and structured Query modes", () => {
    const engine = new WebTabularEngine();
    const summary = engine.loadBuiltInDataset("telemetry", 5000);
    expect(summary.totalRows).toBe(5000);
    expect(summary.columns.length).toBe(8);

    const textRes = engine.filter("billing-worker", "text");
    expect(textRes.filteredRows).toBeGreaterThan(0);
    expect(textRes.filteredRows).toBeLessThan(5000);

    const regexRes = engine.filter("error|timeout", "regex");
    expect(regexRes.filteredRows).toBeGreaterThan(0);

    const queryRes = engine.filter("latency_ms > 50 && status == error", "query");
    expect(queryRes.filteredRows).toBeGreaterThan(0);
    const page = engine.getRows(0, 20);
    for (const r of page.rows) {
      expect(r.cells[4]).toBe("error");
      expect(Number(r.cells[5])).toBeGreaterThan(50);
    }
  });

  it("computes numeric column statistics and top values", () => {
    const engine = new WebTabularEngine();
    engine.loadBuiltInDataset("telemetry", 4000);
    const stats = engine.getColumnStats(5); // latency_ms
    expect(stats.column.name).toBe("latency_ms");
    expect(stats.nonNullCount).toBe(4000);
    expect(stats.nullCount).toBe(0);
    expect(stats.min).not.toBeNull();
    expect(stats.max).not.toBeNull();
    expect(stats.mean).not.toBeNull();
    expect(stats.median).not.toBeNull();
    expect(stats.topValues.length).toBeGreaterThan(0);
  });

  it("loads JSONL and preserves nested JSON objects", () => {
    const engine = new WebTabularEngine();
    const summary = engine.loadText(
      "events.jsonl",
      '{"id":1,"meta":{"shard":4}}\n{"id":2,"meta":{"shard":9}}\n'
    );
    expect(summary.format).toBe("jsonl");
    expect(summary.totalRows).toBe(2);
    expect(summary.columns[1].kind).toBe("object");
    const page = engine.getRows(0, 2);
    expect(page.rows[0].cells[1]).toBe('{"shard":4}');
  });
});
