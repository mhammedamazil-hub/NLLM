"use client";

import { Plus, StickyNote } from "lucide-react";
import { NoteEditor } from "./NoteEditor";
import { useWorkspace } from "@/lib/store";
import { relativeTime } from "@/lib/utils";

/** Notes live here (list + editor), used by the desktop Notes tab and mobile. */
export function NotesPanel() {
  const notes = useWorkspace((s) => s.notes);
  const activeNoteId = useWorkspace((s) => s.activeNoteId);
  const setActiveNote = useWorkspace((s) => s.setActiveNote);
  const createNote = useWorkspace((s) => s.createNote);

  if (activeNoteId) return <NoteEditor noteId={activeNoteId} onBack={() => setActiveNote(null)} />;

  return (
    <div className="panel flex h-full min-h-0 flex-col rounded-2xl">
      <header className="flex items-center justify-between px-4 pt-4 pb-2">
        <div>
          <h2 className="font-display text-lg text-paper-50">Notes</h2>
          <p className="text-[11px] uppercase tracking-wider text-paper-500">
            {notes.length} note{notes.length === 1 ? "" : "s"} · autosaved
          </p>
        </div>
        <button type="button" className="btn btn-primary h-9 px-3" onClick={() => createNote()}>
          <Plus size={15} /> New note
        </button>
      </header>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {notes.length === 0 && (
          <li className="mt-2 rounded-xl border border-dashed border-paper-50/15 p-4 text-sm text-paper-300">
            <p className="font-medium text-paper-100">No notes yet</p>
            <p className="mt-1">Write in Markdown, link sources, and keep findings next to the material they came from.</p>
          </li>
        )}
        {notes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => setActiveNote(n.id)}
              className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-paper-50/5"
            >
              <StickyNote size={16} className="mt-0.5 shrink-0 text-brass-300" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-paper-100">{n.title || "Untitled note"}</span>
                <span className="block truncate text-[12px] text-paper-400">
                  {n.content.replace(/[#*`>]/g, "").slice(0, 100) || "Empty"}
                </span>
                <span className="block text-[11px] text-paper-500">
                  {relativeTime(n.updatedAt)}
                  {n.sourceIds.length > 0 && ` · ${n.sourceIds.length} linked source${n.sourceIds.length === 1 ? "" : "s"}`}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
