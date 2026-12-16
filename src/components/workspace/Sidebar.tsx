"use client";

import { CircleHelp, Home, Plus, Search, Settings } from "lucide-react";
import { useEffect, useState } from "react";

/** Close the mobile drawer on Escape. */
function useFocusClose(open: boolean) {
  const setOpen = useWorkspace((s) => s.setSidebarOpen);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
}
import { GlassSurface } from "@/components/glass/GlassSurface";
import { Dialog } from "@/components/ui/Dialog";
import { getProvider } from "@/lib/ai/registry";
import { useWorkspace } from "@/lib/store";
import { cn, relativeTime } from "@/lib/utils";
import { NotebookCover } from "./NotebookCover";
import { Wordmark } from "./TopBar";

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const notebooks = useWorkspace((s) => s.notebooks);
  const activeNotebookId = useWorkspace((s) => s.activeNotebookId);
  const openNotebook = useWorkspace((s) => s.openNotebook);
  const setSearchOpen = useWorkspace((s) => s.setSearchOpen);
  const setCreateOpen = useWorkspace((s) => s.setCreateOpen);
  const setSettingsOpen = useWorkspace((s) => s.setSettingsOpen);
  const provider = useWorkspace((s) => s.provider);
  const [helpOpen, setHelpOpen] = useState(false);

  const providerName = provider ? getProvider(provider.providerId)?.name ?? provider.providerId : null;

  const goHome = () => {
    void openNotebook(null);
    onNavigate?.();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <button type="button" onClick={goHome} aria-label="Go to notebook library" className="sidebar-brand">
        <Wordmark />
        <span className="sidebar-tagline">Read deeper. Think in the margins.</span>
      </button>

      <button type="button" className={`sidebar-home ${!activeNotebookId ? "is-active" : ""}`} onClick={goHome}><Home size={18} /> Home</button>
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="mt-3 flex items-center gap-2.5 rounded-xl border border-paper-50/10 bg-ink-900/60 px-3 py-2 text-sm text-paper-400 transition-colors hover:border-paper-50/25 hover:text-paper-200"
      >
        <Search size={15} />
        <span className="min-w-0 flex-1 truncate whitespace-nowrap">Search</span>
        <span className="kbd ml-auto hidden shrink-0 whitespace-nowrap xl:inline">Ctrl K</span>
      </button>

      <button type="button" onClick={() => setCreateOpen(true)} className="btn-gold mt-3 w-full">
        <Plus size={16} /> New notebook
      </button>

      <p className="mt-5 mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-paper-400">
        My Notebooks <span className="text-paper-500">{notebooks.length > 0 && `· ${notebooks.length}`}</span>
      </p>
      <nav aria-label="Notebooks" className="min-h-0 flex-1 overflow-y-auto pb-2">
        <ul className="space-y-0.5">
          {notebooks.map((nb) => {
            const active = nb.id === activeNotebookId;
            return (
              <li key={nb.id}>
                <button
                  type="button"
                  onClick={() => {
                    void openNotebook(nb.id);
                    onNavigate?.();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl border-l-2 px-2 py-1.5 text-left transition-colors",
                    active
                      ? "border-brass-400 bg-paper-50/8"
                      : "border-transparent hover:bg-paper-50/5",
                  )}
                >
                  <NotebookCover title={nb.title} hue={nb.hue} className="h-9 w-9 shrink-0 rounded-lg" initialClassName="text-2xl" />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", active ? "text-paper-50" : "text-paper-200")}>{nb.title}</span>
                    <span className="block text-[11px] text-paper-500">
                      {nb.sample ? "Sample · " : ""}{relativeTime(nb.updatedAt)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {notebooks.length === 0 && (
            <li className="px-2 py-3 text-[13px] text-paper-500">No notebooks yet — create one to begin.</li>
          )}
        </ul>
      </nav>

      <div className="border-t border-paper-50/10 pt-3">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-xs hover:bg-paper-50/5"
          title={provider ? `${providerName} · ${provider.model}` : "Connect an AI provider"}
        >
          <span className={cn("h-2 w-2 shrink-0 rounded-full", provider ? "bg-tide-400" : "bg-brass-400")} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-paper-300">
            {provider ? `${providerName} · ${provider.model}` : "Connect AI"}
          </span>
        </button>
        <div className="mt-1 flex items-center gap-1 px-1 pb-1">
          <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setSettingsOpen(true)}>
            <Settings size={14} /> Settings
          </button>
          <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setHelpOpen(true)}>
            <CircleHelp size={14} /> Help
          </button>
        </div>
      </div>
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

export function Sidebar() {
  return (
    <GlassSurface preset="bar" as="aside" aria-label="Library sidebar" className="library-sidebar">
      <SidebarContent />
    </GlassSurface>
  );
}

export function SidebarDrawer() {
  const open = useWorkspace((s) => s.sidebarOpen);
  const setOpen = useWorkspace((s) => s.setSidebarOpen);
  useFocusClose(open);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Library">
      <button type="button" aria-label="Close library" className="absolute inset-0 bg-ink-950/70" onClick={() => setOpen(false)} />
      <div className="panel absolute inset-y-0 left-0 w-[300px] max-w-[85vw] overflow-y-auto rounded-r-2xl p-3 animate-fade-up">
        <SidebarContent onNavigate={() => setOpen(false)} />
      </div>
    </div>
  );
}

export function CreateNotebookDialog() {
  const open = useWorkspace((s) => s.createOpen);
  const setOpen = useWorkspace((s) => s.setCreateOpen);
  const createNotebook = useWorkspace((s) => s.createNotebook);
  const [draft, setDraft] = useState({ title: "", description: "" });

  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title="New notebook"
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-gold"
            disabled={!draft.title.trim()}
            onClick={() => {
              void createNotebook(draft);
              setDraft({ title: "", description: "" });
            }}
          >
            Create
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.title.trim()) return;
          void createNotebook(draft);
          setDraft({ title: "", description: "" });
        }}
      >
        <label className="block text-xs font-medium text-paper-300">
          Title
          <input
            className="field mt-1"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            autoFocus
            placeholder="e.g. Thesis reading, Q3 market research"
          />
        </label>
        <label className="mt-3 block text-xs font-medium text-paper-300">
          Description <span className="text-paper-500">(optional, shared with the AI)</span>
          <textarea
            className="field mt-1 min-h-[80px] resize-y"
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />
        </label>
      </form>
    </Dialog>
  );
}

function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Help & shortcuts" size="sm">
      <div className="space-y-4 text-sm text-paper-200">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-paper-400">Keyboard</h3>
          <ul className="mt-1.5 space-y-1.5">
            <li><span className="kbd">Ctrl/⌘ K</span> Search across notebooks, sources and notes</li>
            <li><span className="kbd">Enter</span> Send message · <span className="kbd">Shift Enter</span> New line</li>
            <li><span className="kbd">Esc</span> Close dialogs</li>
          </ul>
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-paper-400">Your data</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-paper-300">
            Everything lives in this browser&apos;s IndexedDB — notebooks, extracted source text, chats, notes and
            artifacts. There is no account and no cloud sync. Use Export (home screen) for backups; your API key is
            never included in exports.
          </p>
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-paper-400">AI providers</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-paper-300">
            Bring your own key in Settings. Gemini offers a free tier. Requests go straight from your browser to the
            provider — Marginalia has no server and never sees your key.
          </p>
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-paper-400">Citations</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-paper-300">
            Labels like [S1-2] point to the exact excerpt sent to the model. Click any chip to read it in the source
            viewer. Labels the model invents are shown struck-through as unverified.
          </p>
        </div>
      </div>
    </Dialog>
  );
}
