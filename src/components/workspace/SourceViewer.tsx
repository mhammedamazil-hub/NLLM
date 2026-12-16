"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { chunkText } from "@/lib/ai/context";
import { getSourceText, useWorkspace } from "@/lib/store";
import { cn, formatChars } from "@/lib/utils";

/**
 * Shows the exact extracted text of a source, split into the same chunks the
 * AI receives, with the cited chunk highlighted and scrolled into view.
 */
export function SourceViewer() {
  const viewer = useWorkspace((s) => s.viewer);
  const close = useWorkspace((s) => s.closeViewer);
  const source = useWorkspace((s) => s.sources.find((x) => x.id === viewer?.sourceId));
  const [loaded, setLoaded] = useState<{ sourceId: string; chunks: string[] } | null>(null);
  const targetRef = useRef<HTMLLIElement>(null);
  const chunks = loaded && loaded.sourceId === viewer?.sourceId ? loaded.chunks : null;

  useEffect(() => {
    let alive = true;
    if (!viewer) return;
    const sourceId = viewer.sourceId;
    getSourceText(sourceId).then((t) => {
      if (alive) setLoaded({ sourceId, chunks: chunkText(t) });
    });
    return () => {
      alive = false;
    };
  }, [viewer]);

  useEffect(() => {
    if (chunks && targetRef.current) targetRef.current.scrollIntoView({ block: "center" });
  }, [chunks]);

  if (!viewer || !source) return null;
  const highlighted = viewer.chunkIndex;

  return (
    <Dialog
      open
      onClose={close}
      title={source.name}
      size="lg"
      description={`${source.type.toUpperCase()} · ${formatChars(source.charCount)} · ${chunks?.length ?? "…"} excerpts${
        highlighted ? ` · showing excerpt ${highlighted}` : ""
      }`}
    >
      {source.meta.url && (
        <a href={source.meta.url} target="_blank" rel="noreferrer noopener" className="mb-3 inline-flex items-center gap-1 text-xs text-tide-300 hover:underline">
          <ExternalLink size={12} /> {source.meta.url}
        </a>
      )}
      {!chunks ? (
        <p className="text-sm text-paper-400">Loading text…</p>
      ) : (
        <ol className="space-y-2">
          {chunks.map((c, i) => {
            const idx = i + 1;
            const hit = highlighted === idx;
            return (
              <li key={idx} ref={hit ? targetRef : undefined}>
                <div className={cn("rounded-lg border px-3 py-2", hit ? "border-tide-400/60 bg-tide-500/10" : "border-paper-50/8")}>
                  <span className={cn("font-mono text-[10px] font-semibold", hit ? "text-tide-300" : "text-paper-500")}>excerpt {idx}</span>
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-paper-200">{c}</pre>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Dialog>
  );
}
