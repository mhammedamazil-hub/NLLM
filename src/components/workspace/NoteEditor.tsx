"use client";

import { ArrowLeft, Eye, PenLine, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "@/components/ui/Markdown";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { useWorkspace } from "@/lib/store";
import { cn, debounce } from "@/lib/utils";

/** Markdown note editor with autosave (600 ms debounce) and source linking. */
export function NoteEditor({ noteId, onBack }: { noteId: string; onBack: () => void }) {
  const note = useWorkspace((s) => s.notes.find((n) => n.id === noteId));
  const sources = useWorkspace((s) => s.sources);
  const updateNote = useWorkspace((s) => s.updateNote);
  const deleteNote = useWorkspace((s) => s.deleteNote);
  const openViewer = useWorkspace((s) => s.openViewer);
  const [title, setTitle] = useState(note?.title ?? "");
  const [content, setContent] = useState(note?.content ?? "");
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  const save = useMemo(
    () =>
      debounce((patch: { title: string; content: string }) => {
        void updateNote(noteId, patch).then(() => setSaved(true));
      }, 600),
    [noteId, updateNote],
  );

  useEffect(() => {
    if (note && !note.title && !note.content) titleRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  // Flush pending edits when leaving the editor.
  useEffect(() => {
    return () => save.flush();
  }, [save]);

  if (!note) {
    return (
      <div className="panel flex h-full flex-col items-center justify-center rounded-2xl text-sm text-paper-400">
        Note not found.
        <button type="button" className="btn btn-ghost mt-2" onClick={onBack}>
          Back
        </button>
      </div>
    );
  }

  const onChange = (patch: Partial<{ title: string; content: string }>) => {
    const next = { title: patch.title ?? title, content: patch.content ?? content };
    if (patch.title !== undefined) setTitle(patch.title);
    if (patch.content !== undefined) setContent(patch.content);
    setSaved(false);
    save(next);
  };

  const toggleSource = (id: string) => {
    const ids = note.sourceIds.includes(id) ? note.sourceIds.filter((x) => x !== id) : [...note.sourceIds, id];
    void updateNote(noteId, { sourceIds: ids });
  };

  return (
    <div className="panel flex h-full min-h-0 flex-col rounded-2xl">
      <header className="flex items-center gap-1 px-2 pt-3 pb-1">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to studio">
          <ArrowLeft size={18} />
        </button>
        <input
          ref={titleRef}
          value={title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="Untitled note"
          aria-label="Note title"
          className="min-w-0 flex-1 bg-transparent font-display text-lg text-paper-50 placeholder:text-paper-500 focus:outline-none"
        />
        <span className="mr-1 text-[11px] text-paper-500">{saved ? "Saved" : "Saving…"}</span>
        <button type="button" className="icon-btn" onClick={() => setPreview((p) => !p)} aria-label={preview ? "Edit" : "Preview"} title={preview ? "Edit" : "Preview"}>
          {preview ? <PenLine size={16} /> : <Eye size={16} />}
        </button>
        <button type="button" className="icon-btn" onClick={() => setConfirm(true)} aria-label="Delete note">
          <Trash2 size={16} />
        </button>
      </header>

      {preview ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {content.trim() ? <Markdown content={content} /> : <p className="text-sm text-paper-500">Nothing to preview yet.</p>}
        </div>
      ) : (
        <textarea
          value={content}
          onChange={(e) => onChange({ content: e.target.value })}
          placeholder="Write in Markdown…"
          aria-label="Note content"
          className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-[13.5px] leading-relaxed text-paper-100 placeholder:text-paper-500 focus:outline-none"
        />
      )}

      {sources.length > 0 && (
        <footer className="border-t border-paper-50/10 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wider text-paper-500">Linked sources</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {sources
              .filter((s) => s.status === "ready")
              .map((s) => {
                const linked = note.sourceIds.includes(s.id);
                return (
                  <span key={s.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => toggleSource(s.id)}
                      aria-pressed={linked}
                      className={cn(
                        "max-w-[160px] truncate rounded-l-md border px-2 py-0.5 text-[11px]",
                        linked ? "border-tide-400/50 bg-tide-500/15 text-tide-300" : "border-paper-50/12 text-paper-400 hover:text-paper-200",
                      )}
                    >
                      {s.name}
                    </button>
                    {linked && (
                      <button type="button" onClick={() => openViewer(s.id)} className="rounded-r-md border border-l-0 border-tide-400/50 px-1.5 py-0.5 text-[11px] text-tide-300 hover:bg-tide-500/15" aria-label={`Open ${s.name}`}>
                        ↗
                      </button>
                    )}
                  </span>
                );
              })}
          </div>
        </footer>
      )}

      <ConfirmDialog
        open={confirm}
        title="Delete this note?"
        message="The note will be permanently removed."
        confirmLabel="Delete"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          await deleteNote(noteId);
          onBack();
        }}
      />
    </div>
  );
}
