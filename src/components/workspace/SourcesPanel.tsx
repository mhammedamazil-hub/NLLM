"use client";

import { AlertCircle, FileText, Globe, Loader2, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useState, type DragEvent } from "react";
import { useWorkspace } from "@/lib/store";
import type { Source, SourceType } from "@/lib/types";
import { cn, formatBytes, formatChars } from "@/lib/utils";

type Filter = "all" | SourceType;

const FILTERS: Array<{ id: Filter; label: (counts: Record<Filter, number>) => string }> = [
  { id: "all", label: (c) => `All (${c.all})` },
  { id: "url", label: (c) => `Web (${c.url})` },
  { id: "pdf", label: (c) => `PDF (${c.pdf})` },
  { id: "txt", label: (c) => `Text (${c.txt + c.md + c.text})` },
];

/** Right-rail source manager: filters, context toggles, status, add. */
export function SourcesPanel({ onClose }: { onClose?: () => void }) {
  const sources = useWorkspace((s) => s.sources);
  const addFiles = useWorkspace((s) => s.addFiles);
  const setAddSourceOpen = useWorkspace((s) => s.setAddSourceOpen);
  const [filter, setFilter] = useState<Filter>("all");
  const [dragging, setDragging] = useState(false);

  const ready = sources.filter((s) => s.status === "ready");
  const enabledChars = ready.filter((s) => s.enabled).reduce((n, s) => n + s.charCount, 0);

  const counts: Record<Filter, number> = {
    all: sources.length,
    url: 0,
    pdf: 0,
    txt: 0,
    md: 0,
    text: 0,
  };
  sources.forEach((s) => {
    counts[s.type] = (counts[s.type] ?? 0) + 1;
  });

  const visible = sources.filter((s) => {
    if (filter === "all") return true;
    if (filter === "txt") return s.type === "txt" || s.type === "md" || s.type === "text";
    return s.type === filter;
  });

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) await addFiles(files);
  };

  return (
    <div
      className={cn("panel flex h-full min-h-0 flex-col rounded-2xl", dragging && "ring-2 ring-brass-400/70")}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="flex items-center justify-between px-4 pt-4 pb-1">
        <div>
          <h2 className="font-display text-lg text-paper-50">Sources</h2>
          <p className="text-[11px] uppercase tracking-wider text-paper-500">
            {ready.length} ready · {formatChars(enabledChars)} in context
          </p>
        </div>
        {onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Hide sources panel">
            <X size={17} />
          </button>
        )}
      </header>

      <div className="flex gap-1 px-3 pt-2" role="tablist" aria-label="Filter sources by type">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            role="tab"
            type="button"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              "whitespace-nowrap rounded-full px-2 py-1.5 text-[10px] transition-colors",
              filter === f.id ? "bg-brass-400 font-semibold text-ink-950" : "text-paper-400 hover:bg-paper-50/6 hover:text-paper-200",
            )}
          >
            {f.label(counts)}
          </button>
        ))}
      </div>

      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-2.5">
        {sources.length === 0 && (
          <li className="mt-1 rounded-xl border border-dashed border-paper-50/15 p-4 text-sm text-paper-300">
            <p className="font-medium text-paper-100">No sources yet</p>
            <p className="mt-1">Drop PDF, TXT or Markdown files here, paste text, or import a public web page.</p>
          </li>
        )}
        {visible.map((s) => (
          <SourceRow key={s.id} source={s} />
        ))}
        {sources.length > 0 && visible.length === 0 && (
          <li className="px-1 py-3 text-sm text-paper-500">No sources of this type.</li>
        )}
      </ul>

      <div className="px-3 pb-3">
        <button type="button" className="btn-gold w-full" onClick={() => setAddSourceOpen(true)}>
          <Plus size={16} /> Add Sources
        </button>
      </div>
    </div>
  );
}

function SourceRow({ source }: { source: Source }) {
  const toggle = useWorkspace((s) => s.toggleSource);
  const remove = useWorkspace((s) => s.removeSource);
  const retry = useWorkspace((s) => s.retrySource);
  const openViewer = useWorkspace((s) => s.openViewer);
  const Icon = source.type === "url" ? Globe : FileText;

  return (
    <li
      className={cn(
        "group flex items-start gap-2.5 rounded-xl border border-paper-50/8 bg-ink-900/50 px-2.5 py-2 transition-colors hover:border-paper-50/15",
        source.status === "error" && "border-ember-500/30",
      )}
    >
      <label className="mt-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center" title={source.enabled ? "Included in AI context" : "Excluded from AI context"}>
        <input
          type="checkbox"
          className="peer sr-only"
          checked={source.enabled}
          disabled={source.status !== "ready"}
          onChange={(e) => toggle(source.id, e.target.checked)}
          aria-label={`Include ${source.name} in context`}
        />
        <span className="grid h-4 w-4 place-items-center rounded border border-paper-50/25 peer-checked:border-brass-400 peer-checked:bg-brass-400 peer-disabled:opacity-40 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brass-400">
          {source.enabled && <span className="h-1.5 w-1.5 rounded-[1px] bg-ink-950" />}
        </span>
      </label>

      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => source.status === "ready" && openViewer(source.id)}
        disabled={source.status !== "ready"}
        title={source.status === "ready" ? "View extracted text" : undefined}
      >
        <span className="flex items-center gap-1.5">
          {source.status === "processing" ? (
            <Loader2 size={14} className="shrink-0 animate-spin text-brass-400" />
          ) : source.status === "error" ? (
            <AlertCircle size={14} className="shrink-0 text-ember-400" />
          ) : (
            <Icon size={14} className="shrink-0 text-paper-400" />
          )}
          <span className={cn("truncate text-sm", source.enabled && source.status === "ready" ? "text-paper-100" : "text-paper-400")}>
            {source.name}
          </span>
        </span>
        <span className="mt-0.5 block pl-5 text-[11px] text-paper-500">
          <span className="uppercase">{source.type}</span>
          {source.meta.sizeBytes ? ` · ${formatBytes(source.meta.sizeBytes)}` : ""}
          {source.status === "ready" && ` · ${formatChars(source.charCount)}${source.meta.pages ? ` · ${source.meta.pages} pages` : ""}`}
          {source.status === "processing" && " · extracting text…"}
        </span>
        {source.status === "error" && <span className="mt-1 block pl-5 text-[11px] leading-snug text-ember-400">{source.error}</span>}
      </button>

      <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        {source.status === "error" && (
          <button type="button" className="icon-btn h-7 w-7" onClick={() => retry(source.id)} aria-label="Retry">
            <RefreshCw size={13} />
          </button>
        )}
        <button type="button" className="icon-btn h-7 w-7" onClick={() => remove(source.id)} aria-label={`Remove ${source.name}`}>
          <Trash2 size={13} />
        </button>
      </div>
    </li>
  );
}
