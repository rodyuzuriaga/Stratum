import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart2 } from "lucide-react";
import type { ColumnMeta, RowItem } from "../engine/types";

interface DataGridProps {
  columns: ColumnMeta[];
  totalRows: number;
  rows: RowItem[];
  pageOffset: number;
  selectedRowIndex: number | null;
  activeColumnIndex: number | null;
  onViewportChange: (offset: number, limit: number) => void;
  onSelectRow: (row: RowItem) => void;
  onInspectColumn: (colIndex: number) => void;
}

const ROW_HEIGHT = 32;
const OVERSCAN = 12;
const GUTTER_WIDTH = 68;

function kindBadge(kind: ColumnMeta["kind"]): string {
  switch (kind) {
    case "number":
      return "#";
    case "boolean":
      return "0/1";
    case "object":
      return "{}";
    default:
      return "Aa";
  }
}

export function DataGrid({
  columns,
  totalRows,
  rows,
  pageOffset,
  selectedRowIndex,
  activeColumnIndex,
  onViewportChange,
  onSelectRow,
  onInspectColumn,
}: DataGridProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);

  const colWidths = useMemo(() => {
    return columns.map((col) => {
      if (col.kind === "number") return 132;
      if (col.kind === "object") return 260;
      if (col.name.includes("time") || col.name.includes("date")) return 196;
      return 168;
    });
  }, [columns]);

  const totalWidth = useMemo(
    () => GUTTER_WIDTH + colWidths.reduce((acc, w) => acc + w, 0),
    [colWidths]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateHeight = () => setViewportHeight(el.clientHeight || 640);
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;

  useEffect(() => {
    onViewportChange(visibleStart, Math.max(60, visibleCount));
  }, [visibleStart, visibleCount, onViewportChange]);

  // Reset scroll to top when dataset or filter shrinks below current scroll
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, totalRows * ROW_HEIGHT - viewportHeight);
    if (el.scrollTop > maxScroll) {
      el.scrollTop = 0;
      setScrollTop(0);
    }
  }, [totalRows, viewportHeight]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const totalHeight = totalRows * ROW_HEIGHT;

  if (totalRows === 0) {
    return (
      <div
        data-testid="data-grid"
        className="flex-1 flex flex-col items-center justify-center bg-[#09090b] text-center p-8"
      >
        <p className="text-[13px] font-medium text-[#f4f4f5]">No matching rows</p>
        <p className="text-[12px] text-[#71717a] mt-1">
          Adjust or clear the filter expression to view records.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      data-testid="data-grid"
      role="grid"
      aria-label="Tabular dataset"
      aria-rowcount={totalRows}
      aria-colcount={columns.length + 1}
      className="flex-1 min-h-0 overflow-auto bg-[#09090b] relative select-text"
    >
      <div style={{ width: `${totalWidth}px`, minWidth: "100%" }}>
        {/* Sticky column header */}
        <div
          role="row"
          className="sticky top-0 z-20 h-9 bg-[#111114] border-b border-white/[0.08] flex items-center select-none"
        >
          <div
            role="columnheader"
            style={{ width: `${GUTTER_WIDTH}px` }}
            className="shrink-0 h-full px-3 flex items-center justify-end text-[11px] font-mono text-[#71717a] border-r border-white/[0.06]"
          >
            #
          </div>
          {columns.map((col, idx) => {
            const isActive = activeColumnIndex === col.index;
            return (
              <button
                key={col.index}
                type="button"
                role="columnheader"
                onClick={() => onInspectColumn(col.index)}
                style={{ width: `${colWidths[idx]}px` }}
                title={`Profile column ${col.name}`}
                className={`shrink-0 h-full px-3 flex items-center justify-between gap-2 border-r border-white/[0.06] text-left transition-colors ${
                  isActive
                    ? "bg-white/[0.08] text-[#f4f4f5]"
                    : "text-[#d4d4d8] hover:bg-white/[0.04]"
                }`}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[10px] font-mono text-[#71717a] shrink-0">
                    {kindBadge(col.kind)}
                  </span>
                  <span className="text-[12px] font-medium truncate">{col.name}</span>
                </span>
                <BarChart2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? "text-[#f4f4f5]" : "text-[#52525b]"
                  }`}
                  strokeWidth={1.5}
                />
              </button>
            );
          })}
        </div>

        {/* Virtualized rows viewport */}
        <div style={{ height: `${totalHeight}px`, position: "relative" }}>
          {rows.map((row, idx) => {
            const viewIndex = pageOffset + idx;
            const isSelected = selectedRowIndex === row.rowIndex;
            return (
              <div
                key={row.rowIndex}
                role="row"
                aria-rowindex={row.rowIndex}
                aria-selected={isSelected}
                onClick={() => onSelectRow(row)}
                style={{
                  position: "absolute",
                  top: `${viewIndex * ROW_HEIGHT}px`,
                  left: 0,
                  right: 0,
                  height: `${ROW_HEIGHT}px`,
                }}
                className={`flex items-center border-b border-white/[0.04] cursor-pointer transition-colors ${
                  isSelected
                    ? "bg-white/[0.09]"
                    : viewIndex % 2 === 1
                      ? "bg-white/[0.015] hover:bg-white/[0.045]"
                      : "hover:bg-white/[0.045]"
                }`}
              >
                <div
                  role="gridcell"
                  style={{ width: `${GUTTER_WIDTH}px` }}
                  className="shrink-0 h-full px-3 flex items-center justify-end text-[11px] font-mono tabular-nums text-[#71717a] border-r border-white/[0.05] select-none"
                >
                  {row.rowIndex.toLocaleString()}
                </div>

                {columns.map((col, cIdx) => {
                  const val = row.cells[cIdx] ?? "";
                  const isNumeric = col.kind === "number";
                  const isEmpty = val.length === 0;
                  return (
                    <div
                      key={col.index}
                      role="gridcell"
                      style={{ width: `${colWidths[cIdx]}px` }}
                      className={`shrink-0 h-full px-3 flex items-center text-[12px] font-mono border-r border-white/[0.04] truncate ${
                        isNumeric ? "justify-end tabular-nums text-[#e4e4e7]" : "text-[#d4d4d8]"
                      }`}
                    >
                      {isEmpty ? (
                        <span className="text-[#52525b] italic">null</span>
                      ) : (
                        <span className="truncate">{val}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
