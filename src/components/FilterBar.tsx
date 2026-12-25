import type { RefObject } from "react";
import { Search, X } from "lucide-react";
import type { FilterMode } from "../engine/types";

interface FilterBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  mode: FilterMode;
  error: string | null;
  filteredRows: number;
  totalRows: number;
  queryMs: number | null;
  onChangeQuery: (value: string) => void;
  onChangeMode: (mode: FilterMode) => void;
  onClear: () => void;
}

const MODES: Array<{ id: FilterMode; label: string; placeholder: string }> = [
  { id: "text", label: "Text", placeholder: "Search across all columns" },
  { id: "regex", label: "Regex", placeholder: "Regular expression, e.g. error|timeout" },
  {
    id: "query",
    label: "Query",
    placeholder: "Filter expression, e.g. latency_ms > 50 && status == error",
  },
];

export function FilterBar({
  inputRef,
  query,
  mode,
  error,
  filteredRows,
  totalRows,
  queryMs,
  onChangeQuery,
  onChangeMode,
  onClear,
}: FilterBarProps) {
  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0];
  const isFiltered = query.trim().length > 0;

  return (
    <div className="shrink-0 px-3 py-2 bg-[#09090b] border-b border-white/[0.08] flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="flex items-center rounded-lg bg-[#111114] border border-white/[0.08] p-0.5 shrink-0">
          {MODES.map((m) => {
            const active = m.id === mode;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeMode(m.id)}
                className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors ${
                  active
                    ? "bg-white/[0.12] text-[#f4f4f5]"
                    : "text-[#71717a] hover:text-[#d4d4d8]"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 text-[#71717a] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.5}
          />
          <input
            ref={inputRef}
            type="text"
            aria-label="Filter rows"
            data-testid="filter-input"
            value={query}
            onChange={(e) => onChangeQuery(e.target.value)}
            placeholder={activeMode.placeholder}
            spellCheck={false}
            className="w-full h-8 pl-8 pr-16 rounded-lg bg-[#111114] border border-white/[0.08] focus:border-white/25 text-[12px] font-mono text-[#f4f4f5] placeholder:text-[#52525b] outline-none transition-colors"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={onClear}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded flex items-center justify-center text-[#71717a] hover:text-[#f4f4f5] hover:bg-white/[0.06]"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          ) : (
            <span className="keycap absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
              Ctrl+F
            </span>
          )}
        </div>

        <div className="hidden sm:flex items-center gap-2 text-[12px] font-mono tabular-nums text-[#a1a1aa] shrink-0">
          <span data-testid="match-count">
            {isFiltered
              ? `${filteredRows.toLocaleString()} / ${totalRows.toLocaleString()} rows`
              : `${totalRows.toLocaleString()} rows`}
          </span>
          {queryMs !== null && isFiltered && (
            <span className="text-[#71717a]">{queryMs.toFixed(1)} ms</span>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-2.5 py-1.5 rounded-lg bg-[#271215] border border-[#5c2129] text-[12px] font-mono text-[#fca5a5]"
        >
          {error}
        </div>
      )}
    </div>
  );
}
