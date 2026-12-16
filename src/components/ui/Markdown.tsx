"use client";

import { memo, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { linkifyCitations } from "@/lib/ai/context";
import type { Citation } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MarkdownProps {
  content: string;
  citations?: Citation[];
  onCitationClick?: (c: Citation) => void;
  className?: string;
}

/**
 * Renders markdown with GFM + syntax highlighting. `[S1-2]` tokens become
 * chips only when they resolve to a chunk that was really sent to the model;
 * otherwise they render struck-through as "unverified" so nothing is faked.
 */
function MarkdownInner({ content, citations, onCitationClick, className }: MarkdownProps) {
  const source = useMemo(() => (citations ? linkifyCitations(content) : content), [content, citations]);
  const byLabel = useMemo(() => new Map((citations ?? []).map((c) => [c.label, c])), [citations]);

  const components = useMemo<Components>(
    () => ({
      a({ href, children, ...props }) {
        if (href?.startsWith("#cite:")) {
          const label = href.slice(6);
          const cite = byLabel.get(label);
          if (!cite) {
            return (
              <span className="cite-chip cite-chip-unverified" title="This label was not among the excerpts sent to the model">
                {label}
              </span>
            );
          }
          return (
            <button
              type="button"
              className="cite-chip"
              title={`${cite.sourceName} — excerpt ${cite.chunkIndex}`}
              onClick={() => onCitationClick?.(cite)}
            >
              {label}
            </button>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer noopener" {...props}>
            {children}
          </a>
        );
      },
    }),
    [byLabel, onCitationClick],
  );

  return (
    <div className={cn("prose-ink", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownInner);
