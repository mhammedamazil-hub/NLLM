"use client";

import { Menu, Pencil, Search, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { ConfirmDialog, Dialog } from "@/components/ui/Dialog";
import { getProvider } from "@/lib/ai/registry";
import { selectActiveNotebook, selectAiReady, useWorkspace } from "@/lib/store";
import { cn } from "@/lib/utils";

export function Wordmark() {
  return <span className="wordmark"><svg width="29" height="29" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M14 7C11 3 6 3 2 5v19c4-2 9-2 12 1 3-3 8-3 12-1V5c-4-2-9-2-12 2Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="M14 7v18" stroke="currentColor" strokeWidth="1.5"/></svg><span>Marginalia</span></span>;
}

export function TopBar() {
  const notebook = useWorkspace(selectActiveNotebook);
  const aiReady = useWorkspace(selectAiReady);
  const provider = useWorkspace((s) => s.provider);
  const setSettingsOpen = useWorkspace((s) => s.setSettingsOpen);
  const setSearchOpen = useWorkspace((s) => s.setSearchOpen);
  const setSidebarOpen = useWorkspace((s) => s.setSidebarOpen);
  const openNotebook = useWorkspace((s) => s.openNotebook);
  const updateNotebook = useWorkspace((s) => s.updateNotebook);
  const deleteNotebook = useWorkspace((s) => s.deleteNotebook);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState({ title: "", description: "" });

  const providerName = provider ? getProvider(provider.providerId)?.name ?? provider.providerId : null;

  return (
    <header className="workspace-topbar">
      <button type="button" className="icon-btn mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open library"><Menu size={20} /></button>
      <button type="button" onClick={() => openNotebook(null)} className="mobile-wordmark" aria-label="Go to notebook library"><Wordmark /></button>
      <GlassSurface as="button" preset="pill" type="button" className="search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search across your notebooks">
        <Search size={18} /><span>Search across your notebooks…</span><kbd>Ctrl K</kbd>
      </GlassSurface>
      <div className="topbar-actions">
        {notebook && <button type="button" className="icon-btn" aria-label={`Rename or describe ${notebook.title}`} onClick={() => { setDraft({ title: notebook.title, description: notebook.description }); setEditOpen(true); }}><Pencil size={16} /></button>}
        <button type="button" className="ai-status" aria-label={aiReady ? "AI configured — provider settings" : "Connect AI"} onClick={() => setSettingsOpen(true)} title={provider ? `${providerName} · ${provider.model}` : "Add your API key"}><span className={cn("status-dot", aiReady && "configured")} /><span className="ai-status-label">{aiReady ? "AI configured" : "Connect AI"}</span></button>
        <button type="button" onClick={() => setSettingsOpen(true)} className="icon-btn" aria-label="Settings"><Settings size={20} /></button>
      </div>

      {notebook && (
        <Dialog
          open={editOpen}
          onClose={() => setEditOpen(false)}
          title="Notebook details"
          size="sm"
          footer={
            <>
              <button type="button" className="btn btn-ghost mr-auto text-ember-400" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} /> Delete
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setEditOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await updateNotebook(notebook.id, { title: draft.title.trim() || notebook.title, description: draft.description });
                  setEditOpen(false);
                }}
              >
                Save
              </button>
            </>
          }
        >
          <label className="block text-xs font-medium text-paper-300">
            Title
            <input className="field mt-1" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />
          </label>
          <label className="mt-3 block text-xs font-medium text-paper-300">
            Description <span className="text-paper-500">(given to the AI as context)</span>
            <textarea
              className="field mt-1 min-h-[88px] resize-y"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              placeholder="What is this notebook for?"
            />
          </label>
          <ConfirmDialog
            open={confirmDelete}
            title={`Delete "${notebook.title}"?`}
            message="This permanently removes the notebook, its sources, chat history, notes and artifacts from this browser."
            confirmLabel="Delete notebook"
            danger
            onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => {
              setConfirmDelete(false);
              setEditOpen(false);
              await deleteNotebook(notebook.id);
            }}
          />
        </Dialog>
      )}
    </header>
  );
}
