"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useId, type ReactNode } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}

/** Accessible modal built on the native <dialog> element (focus trap + Esc for free). */
export function Dialog({ open, onClose, title, description, children, footer, size = "md" }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    el.addEventListener("cancel", handleCancel);
    return () => el.removeEventListener("cancel", handleCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] bg-transparent p-0 text-paper-100 outline-none backdrop:bg-ink-950/70 backdrop:backdrop-blur-[2px]"
      style={{ maxWidth: size === "sm" ? 440 : size === "lg" ? 880 : 640 }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <GlassSurface preset="dialog" className="animate-fade-up flex max-h-[92dvh] flex-col overflow-hidden">
          <header className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
            <div>
              <h2 id={titleId} className="font-display text-xl text-paper-50">
                {title}
              </h2>
              {description && <p className="mt-1 text-sm text-paper-300">{description}</p>}
            </div>
            <button type="button" className="icon-btn -mr-2" onClick={onClose} aria-label="Close dialog">
              <X size={18} />
            </button>
          </header>
          <div className={cn("min-h-0 flex-1 overflow-y-auto px-6 pb-5")}>{children}</div>
          {footer && <footer className="flex items-center justify-end gap-2 border-t border-paper-50/10 px-6 py-4">{footer}</footer>}
        </GlassSurface>
      )}
    </dialog>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", danger, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={cn("btn", danger ? "btn-danger" : "btn-primary")} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm text-paper-200">{message}</p>
    </Dialog>
  );
}
