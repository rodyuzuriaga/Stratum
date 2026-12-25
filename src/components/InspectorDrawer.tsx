import { useState } from "react";
import { Check, Copy, X } from "lucide-react";
import type { ColumnMeta, ColumnStats, RowItem } from "../engine/types";

interface InspectorDrawerProps {
  columns: ColumnMeta[];
  selectedRow: RowItem | null;
  columnStats: ColumnStats | null;
  onClose: () => void;
}

function formatNumber(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "n/a";
  if (Math.abs(n) >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function tryFormatJson(val: string): string | null {
  const t = val.trim();
  if (!((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]")))) {
    return null;
  }
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return null;
  }
}

export function InspectorDrawer({
  columns,
  selectedRow,
  columnStats,
  onClose,
}: InspectorDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!selectedRow && !columnStats) return null;

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1400);
    });
  };

  return (
    <aside
      data-testid="inspector-drawer"
      aria-label={columnStats ? "Column profiler" : "Row inspector"}
      className="w-[340px] shrink-0 h-full bg-[#111114] border-l border-white/[0.08] flex flex-col min-h-0"
    >
      <div className="h-10 px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-medium text-[#f4f4f5] truncate">
            {columnStats
              ? `Column: ${columnStats.column.name}`
              : `Row #${selectedRow?.rowIndex.toLocaleString()}`}
          </span>
          {columnStats && (
            <span className="text-[11px] font-mono text-[#71717a]">
              {columnStats.column.kind}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {selectedRow && !columnStats && (
            <button
              type="button"
              onClick={() => {
                const obj: Record<string, string> = {};
                columns.forEach((c, i) => {
                  obj[c.name] = selectedRow.cells[i] ?? "";
                });
                copyText("__row__", JSON.stringify(obj, null, 2));
              }}
              className="h-7 px-2 rounded-md text-[11px] text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-white/[0.06] flex items-center gap-1"
            >
              {copiedKey === "__row__" ? (
                <>
                  <Check className="w-3 h-3" strokeWidth={1.75} />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" strokeWidth={1.5} />
                  <span>Copy JSON</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            aria-label="Close inspector"
            onClick={onClose}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#71717a] hover:text-[#f4f4f5] hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {columnStats ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <StatTile label="Non-null" value={columnStats.nonNullCount.toLocaleString()} />
              <StatTile
                label="Null rate"
                value={`${(columnStats.nullRatio * 100).toFixed(1)}%`}
              />
              <StatTile label="Distinct" value={columnStats.distinctCount.toLocaleString()} />
              <StatTile label="Profile time" value={`${columnStats.elapsedMs.toFixed(1)} ms`} />
            </div>

            {columnStats.min !== null && (
              <div className="space-y-2">
                <h3 className="text-[12px] font-medium text-[#a1a1aa]">Numeric distribution</h3>
                <div className="grid grid-cols-2 gap-2">
                  <StatTile label="Min" value={formatNumber(columnStats.min)} />
                  <StatTile label="Max" value={formatNumber(columnStats.max)} />
                  <StatTile label="Mean" value={formatNumber(columnStats.mean)} />
                  <StatTile label="Median" value={formatNumber(columnStats.median)} />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-[12px] font-medium text-[#a1a1aa]">Top values</h3>
              {columnStats.topValues.length === 0 ? (
                <p className="text-[12px] text-[#71717a]">No non-null values found.</p>
              ) : (
                <div className="space-y-2">
                  {columnStats.topValues.map((tv) => {
                    const maxCount = columnStats.topValues[0]?.count || 1;
                    const relativePct = (tv.count / maxCount) * 100;
                    return (
                      <div key={tv.value} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
                          <span className="text-[#e4e4e7] truncate" title={tv.value}>
                            {tv.value}
                          </span>
                          <span className="text-[#a1a1aa] tabular-nums shrink-0">
                            {tv.count.toLocaleString()} ({(tv.ratio * 100).toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#e4e4e7]"
                            style={{ width: `${Math.max(4, Math.min(100, relativePct))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          selectedRow && (
            <div className="space-y-3">
              {columns.map((col, idx) => {
                const raw = selectedRow.cells[idx] ?? "";
                const prettyJson = tryFormatJson(raw);
                const key = `field-${col.index}`;
                return (
                  <div
                    key={col.index}
                    className="rounded-lg bg-[#09090b] border border-white/[0.07] p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#a1a1aa] truncate">
                        {col.name}
                      </span>
                      <button
                        type="button"
                        aria-label={`Copy ${col.name}`}
                        onClick={() => copyText(key, raw)}
                        className="text-[#71717a] hover:text-[#f4f4f5] p-0.5 rounded"
                      >
                        {copiedKey === key ? (
                          <Check className="w-3 h-3" strokeWidth={1.75} />
                        ) : (
                          <Copy className="w-3 h-3" strokeWidth={1.5} />
                        )}
                      </button>
                    </div>
                    {prettyJson ? (
                      <pre className="text-[11px] font-mono text-[#e4e4e7] whitespace-pre-wrap break-all leading-relaxed">
                        {prettyJson}
                      </pre>
                    ) : (
                      <p className="text-[12px] font-mono text-[#f4f4f5] break-all">
                        {raw || <span className="text-[#52525b] italic">null</span>}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
    </aside>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[#09090b] border border-white/[0.07] p-2.5">
      <div className="text-[11px] text-[#71717a]">{label}</div>
      <div className="text-[13px] font-mono font-medium tabular-nums text-[#f4f4f5] mt-0.5">
        {value}
      </div>
    </div>
  );
}
