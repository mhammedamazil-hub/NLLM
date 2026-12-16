"use client";

import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useWorkspace } from "@/lib/store";
import { cn } from "@/lib/utils";

export function Toasts() {
  const toasts = useWorkspace((s) => s.toasts);
  const dismiss = useWorkspace((s) => s.dismissToast);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto animate-fade-up flex w-full max-w-md items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lift backdrop-blur-md",
            t.tone === "error" && "border-ember-500/40 bg-ink-900/90 text-paper-100",
            t.tone === "success" && "border-tide-500/40 bg-ink-900/90 text-paper-100",
            t.tone === "info" && "border-paper-50/15 bg-ink-900/90 text-paper-100",
          )}
        >
          <span className="mt-0.5 shrink-0">
            {t.tone === "error" ? (
              <AlertTriangle size={16} className="text-ember-400" />
            ) : t.tone === "success" ? (
              <CheckCircle2 size={16} className="text-tide-400" />
            ) : (
              <Info size={16} className="text-paper-300" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t.title}</p>
            {t.detail && <p className="mt-0.5 text-paper-300 break-words">{t.detail}</p>}
          </div>
          <button type="button" className="icon-btn -mr-2 -mt-1 h-7 w-7" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
