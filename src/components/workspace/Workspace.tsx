"use client";
import { BookOpen, FileStack, MessageSquareText, NotebookPen, Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useSyncExternalStore } from "react";
import { GlassProvider } from "@/components/glass/GlassProvider";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { Toasts } from "@/components/ui/Toasts";
import { selectActiveNotebook, useWorkspace, type MobileTab } from "@/lib/store";
import { cn } from "@/lib/utils";
import { AddSourceDialog } from "./AddSourceDialog";
import { AskBar } from "./AskBar";
import { ChatPanel } from "./ChatPanel";
import { HomeDashboard } from "./HomeDashboard";
import { NotesPanel } from "./NotesPanel";
import { Sidebar, SidebarDrawer, CreateNotebookDialog } from "./Sidebar";
import { SourcesPanel } from "./SourcesPanel";
import { StudioPanel } from "./StudioPanel";
import { TopBar } from "./TopBar";
const SettingsDialog = dynamic(() => import("./SettingsDialog").then(m => m.SettingsDialog));
const SourceViewer = dynamic(() => import("./SourceViewer").then(m => m.SourceViewer));
const SearchDialog = dynamic(() => import("./SearchDialog").then(m => m.SearchDialog));
const query = "(min-width: 1024px)";
function subscribe(callback: () => void) {
  const media = matchMedia(query); media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function useDesktop() { return useSyncExternalStore(subscribe, () => matchMedia(query).matches, () => false); }

export default function Workspace() {
  const init = useWorkspace(s => s.init);
  const ready = useWorkspace(s => s.ready);
  const fatal = useWorkspace(s => s.fatal);
  const activeId = useWorkspace(s => s.activeNotebookId);
  const prefs = useWorkspace(s => s.prefs);
  const settingsOpen = useWorkspace(s => s.settingsOpen);
  const searchOpen = useWorkspace(s => s.searchOpen);
  const createOpen = useWorkspace(s => s.createOpen);
  const viewer = useWorkspace(s => s.viewer);
  const setSearchOpen = useWorkspace(s => s.setSearchOpen);
  useEffect(() => { void init(); }, [init]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [setSearchOpen]);
  return (
    <GlassProvider enabled={prefs.effects !== "off"} scene={prefs.glassScene ?? "ink"}>
      <div className="app-shell">
        <Sidebar />
        <div className="app-main">
          <TopBar />
          {!ready ? <div className="grid flex-1 place-items-center text-sm text-paper-300">Opening your library…</div>
            : fatal ? <div role="alert" className="m-auto max-w-lg p-6"><h1 className="font-display text-2xl">Storage unavailable</h1><p className="mt-3 text-sm">{fatal}. This app needs IndexedDB. Try a regular browser window.</p></div>
            : activeId ? <NotebookView key={activeId} /> : <HomeDashboard />}
        </div>
      </div>
      <SidebarDrawer /><Toasts /><AddSourceDialog />
      {createOpen && <CreateNotebookDialog />}
      {settingsOpen && <SettingsDialog />}
      {searchOpen && <SearchDialog />}
      {viewer && <SourceViewer />}
    </GlassProvider>
  );
}
const TABS = [
  { id: "sources", label: "Sources", icon: FileStack },
  { id: "chat", label: "Chat", icon: MessageSquareText },
  { id: "studio", label: "Studio", icon: Sparkles },
  { id: "notes", label: "Notes", icon: NotebookPen },
] as const;
function NotebookView() {
  const desktop = useDesktop();
  const notebook = useWorkspace(selectActiveNotebook);
  const centerTab = useWorkspace(s => s.centerTab);
  const mobileTab = useWorkspace(s => s.mobileTab);
  const setCenterTab = useWorkspace(s => s.setCenterTab);
  const setMobileTab = useWorkspace(s => s.setMobileTab);
  const sourcesOpen = useWorkspace(s => s.sourcesOpen);
  const setSourcesOpen = useWorkspace(s => s.setSourcesOpen);
  const sources = useWorkspace(s => s.sources);
  const view = desktop ? centerTab : mobileTab;
  const navigate = (tab: MobileTab) => {
    if (tab === "sources" && desktop) setSourcesOpen(!sourcesOpen);
    else { setMobileTab(tab); if (tab !== "sources") setCenterTab(tab); }
  };
  return (
    <div className="notebook-workspace">
      <GlassSurface preset="card" className="notebook-banner">
        <div className="min-w-0">
          <p className="eyebrow"><BookOpen size={12} /> YOUR RESEARCH SPACE{notebook?.sample && <span className="sample-tag">SAMPLE</span>}</p>
          <h1 className="notebook-title">{notebook?.title ?? "Notebook"}</h1>
          <p className="notebook-subtitle">{sources.filter(s => s.status === "ready").length} sources · Private on this device</p>
        </div>
        {desktop && <GlassSurface preset="pill" className="workspace-tabs" as="nav" role="tablist" aria-label="Notebook views">
          {TABS.map(tab => {
            const active = tab.id === "sources" ? sourcesOpen : view === tab.id;
            return <button key={tab.id} type="button" role="tab" aria-selected={active} onClick={() => navigate(tab.id)} className={cn("workspace-tab", active && "is-active")}><tab.icon size={17} />{tab.label}</button>;
          })}
        </GlassSurface>}
      </GlassSurface>
      <div className={cn("notebook-layout", desktop && sourcesOpen && "with-sources")}>
        <div className="work-column">
          {/* Exactly one instance: hidden duplicate editors previously lost data
              and hidden audio players cancelled the visible player's speech. */}
          <section aria-label={view[0].toUpperCase() + view.slice(1)} className="active-panel" key={view}>
            {view === "chat" ? <ChatPanel /> : view === "studio" ? <StudioPanel /> : view === "notes" ? <NotesPanel /> : <SourcesPanel />}
          </section>
          <div className="workspace-composer"><AskBar /></div>
        </div>
        {desktop && sourcesOpen && <aside aria-label="Sources" className="sources-rail"><SourcesPanel onClose={() => setSourcesOpen(false)} /></aside>}
      </div>
      {!desktop && <nav className="mobile-workspace-nav" aria-label="Workspace sections">
        <GlassSurface preset="pill" className="mobile-nav-surface">
          {TABS.map(tab => <button key={tab.id} type="button" onClick={() => navigate(tab.id)} aria-current={view === tab.id ? "page" : undefined} className={cn("mobile-tab", view === tab.id && "is-active")}><tab.icon size={18} /><span>{tab.label}</span>{tab.id === "sources" && sources.length > 0 && <span className="source-count">{sources.length}</span>}</button>)}
        </GlassSurface>
      </nav>}
    </div>
  );
}
