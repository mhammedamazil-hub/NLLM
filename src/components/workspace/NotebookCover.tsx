"use client";

import { cn } from "@/lib/utils";

/**
 * Deterministic cover art for a notebook: layered ink gradients derived from
 * the notebook's hue, hairline rules and a serif initial. Procedural (no
 * stock, no two notebooks alike) and honest — it never pretends to depict
 * the notebook's contents.
 */
export function NotebookCover({
  title,
  hue,
  className,
  initialClassName,
}: {
  title: string;
  hue: number;
  className?: string;
  initialClassName?: string;
}) {
  const initial = (title.trim()[0] ?? "M").toUpperCase();
  const h = ((hue % 360) + 360) % 360;
  return (
    <div
      aria-hidden
      className={cn("relative overflow-hidden", className)}
      style={{
        background: [
          `radial-gradient(120% 90% at 85% 10%, hsl(${h} 60% 42% / 0.55), transparent 55%)`,
          `radial-gradient(100% 100% at 10% 100%, hsl(${(h + 40) % 360} 55% 30% / 0.5), transparent 60%)`,
          `linear-gradient(150deg, hsl(${h} 35% 16%), hsl(${(h + 200) % 360} 40% 8%))`,
        ].join(","),
      }}
    >
      <div
        className="absolute inset-0 opacity-40"
        style={{
          background:
            "repeating-linear-gradient(115deg, transparent 0 14px, rgba(245,241,232,0.05) 14px 15px)",
        }}
      />
      <div
        className="absolute inset-0"
        style={{ boxShadow: "inset 0 0 0 1px rgba(245,241,232,0.10), inset 0 1px 0 rgba(245,241,232,0.12)" }}
      />
      <span
        className={cn(
          "absolute -bottom-2 right-1 font-display italic leading-none text-paper-50/25 select-none",
          initialClassName ?? "text-6xl",
        )}
      >
        {initial}
      </span>
    </div>
  );
}
