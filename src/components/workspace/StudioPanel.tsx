"use client";
import {
  AlertTriangle, ArrowUpRight, BookMarked, Brain, Check, FileQuestion, FileText, Headphones, Layers, ListTree, Loader2,
  MessageCircleQuestion, MessagesSquare, Network, Pencil, Plus, Presentation, RotateCw, Shapes, StickyNote, Trash2, X,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { ARTIFACT_SPECS } from "@/lib/ai/artifacts";
import { LAB_TEMPLATES } from "@/lib/lab";
import { selectAiReady, useWorkspace } from "@/lib/store";
import type { ArtifactKind, SpaceTemplate } from "@/lib/types";
import { cn, relativeTime } from "@/lib/utils";
import { ArtifactView } from "./ArtifactView";
import { SpaceView } from "./SpaceView";

export const ARTIFACT_ICONS: Record<ArtifactKind, LucideIcon> = {
  summary: FileText, study_guide: BookMarked, faq: MessageCircleQuestion, briefing: Layers, outline: ListTree,
  flashcards: Brain, quiz: FileQuestion, mindmap: Network, audio_overview: Headphones, audio_debate: MessagesSquare,
  slides: Presentation, lesson: Shapes,
};
const CREATE: Array<{ kind: ArtifactKind; hint: string }> = [
  { kind: "audio_overview", hint: "Two hosts · interrupt anytime" },
  { kind: "audio_debate", hint: "Opposing views · ask questions" },
  { kind: "mindmap", hint: "Zoomable, source-linked" },
  { kind: "slides", hint: "View · export .pptx" },
  { kind: "lesson", hint: "Chalk in your handwriting" },
];
const STUDY: ArtifactKind[] = ["summary", "study_guide", "faq", "briefing", "outline", "flashcards", "quiz"];

export function StudioPanel() {
  const artifacts = useWorkspace((s) => s.artifacts);
  const jobs = useWorkspace((s) => s.artifactJobs);
  const generate = useWorkspace((s) => s.generateArtifact);
  const createNote = useWorkspace((s) => s.createNote);
  const active = useWorkspace((s) => s.activeArtifactId);
  const setActive = useWorkspace((s) => s.setActiveArtifact);
  const spaces = useWorkspace((s) => s.spaces);
  const activeSpace = useWorkspace((s) => s.activeSpaceId);
  const setActiveSpace = useWorkspace((s) => s.setActiveSpace);
  const createSpace = useWorkspace((s) => s.createSpace);
  const renameSpace = useWorkspace((s) => s.renameSpace);
  const deleteSpace = useWorkspace((s) => s.deleteSpace);
  const spaceJobs = useWorkspace((s) => s.spaceJobs);
  const aiReady = useWorkspace(selectAiReady);
  const ready = useWorkspace((s) => s.sources.filter((x) => x.status === "ready" && x.enabled).length);
  const failure = useWorkspace((s) => s.artifactError);
  const clearFailure = useWorkspace((s) => s.clearArtifactError);
  const settings = useWorkspace((s) => s.setSettingsOpen);
  const addSource = useWorkspace((s) => s.setAddSourceOpen);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [template, setTemplate] = useState<SpaceTemplate>("threejs");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  if (activeSpace) return <SpaceView spaceId={activeSpace} onBack={() => setActiveSpace(null)} />;
  if (active) return <ArtifactView artifactId={active} onBack={() => setActive(null)} />;

  const run = (kind: ArtifactKind) => {
    if (!ready) { addSource(true); return; }
    if (!aiReady) { settings(true); return; }
    void generate(kind);
  };
  const title = (k: ArtifactKind) => ARTIFACT_SPECS.find((s) => s.kind === k)!.title;

  return (
    <div className="panel studio-panel">
      <header className="panel-heading compact">
        <div><h2>Studio</h2><p>{ready} source{ready === 1 ? "" : "s"} selected{!aiReady && <> · <button type="button" className="text-brass-300 underline-offset-2 hover:underline" onClick={() => settings(true)}>connect AI</button></>}</p></div>
        <button type="button" className="btn btn-ghost text-xs" onClick={() => createNote()}><StickyNote size={15} />Note</button>
      </header>
      <div className="panel-scroll studio-scroll">
        <div className="create-grid">
          {CREATE.map(({ kind, hint }) => {
            const Icon = ARTIFACT_ICONS[kind];
            const busy = !!jobs[kind];
            return (
              <GlassSurface key={kind} as="button" type="button" preset="card" interactive disabled={busy} onClick={() => run(kind)} aria-label={`Generate ${title(kind).toLowerCase()}`} className="create-tile">
                <span className="tool-icon">{busy ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} />}</span>
                <span className="min-w-0"><strong>{title(kind)}</strong><small>{busy ? "Creating…" : hint}</small></span>
              </GlassSurface>
            );
          })}
        </div>
        <div className="study-pills" aria-label="Study formats">
          {STUDY.map((kind) => {
            const Icon = ARTIFACT_ICONS[kind];
            return (
              <button key={kind} type="button" className="study-pill" disabled={!!jobs[kind]} onClick={() => run(kind)} aria-label={`Generate ${title(kind).toLowerCase()}`}>
                {jobs[kind] ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />} {title(kind)}
              </button>
            );
          })}
        </div>

        {failure && (
          <div role="alert" className="artifact-failure">
            <div className="flex items-start gap-2"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-ember-400" />
              <div className="min-w-0 flex-1"><p className="text-sm font-medium">{failure.title}</p><p className="mt-1 text-sm text-paper-200">{failure.detail}</p>
                {failure.raw && <details className="mt-2"><summary className="cursor-pointer text-xs">Inspect provider output</summary><pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-xs">{failure.raw}</pre></details>}
                <div className="mt-3 flex gap-2"><button type="button" className="btn btn-outline text-xs" onClick={() => run(failure.kind)}><RotateCw size={13} />Try again</button><button type="button" className="btn btn-ghost text-xs" onClick={clearFailure}><X size={13} />Dismiss</button></div>
              </div>
            </div>
          </div>
        )}

        <div className="studio-section-title"><span>BUILD SPACES</span>
          <button type="button" className="new-space" onClick={() => setCreating((c) => !c)} aria-expanded={creating}><Plus size={13} /> New space</button>
        </div>
        {creating && (
          <form className="space-create" onSubmit={async (e) => { e.preventDefault(); await createSpace(newName || LAB_TEMPLATES[template].label, template); setNewName(""); setCreating(false); }}>
            <input className="field" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name it — e.g. Refraction in 3D" aria-label="Space name" />
            <div className="template-pick" role="radiogroup" aria-label="Space type">
              {(Object.keys(LAB_TEMPLATES) as SpaceTemplate[]).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={template === t} onClick={() => setTemplate(t)} className={cn(template === t && "is-on")}>
                  <b>{LAB_TEMPLATES[t].label}</b><span>{LAB_TEMPLATES[t].description}</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2"><button type="button" className="btn btn-ghost text-xs" onClick={() => setCreating(false)}>Cancel</button><button type="submit" className="btn btn-primary text-xs">Create space</button></div>
          </form>
        )}
        {spaces.length === 0 && !creating && (
          <p className="text-[12px] leading-relaxed text-paper-400">A space is where the AI codes with your sources — a 3D explainer (with Blender export), a study game, a web tool or Python analysis — and you preview it live.</p>
        )}
        <ul className="space-y-1">
          {spaces.map((sp) => (
            <li key={sp.id} className="space-row">
              <span className="space-badge">{LAB_TEMPLATES[sp.template].short}</span>
              {renaming === sp.id ? (
                <form className="flex min-w-0 flex-1 gap-1" onSubmit={async (e) => { e.preventDefault(); await renameSpace(sp.id, renameValue); setRenaming(null); }}>
                  <input className="field h-8 py-1" autoFocus value={renameValue} onChange={(e) => setRenameValue(e.target.value)} aria-label={`New name for ${sp.name}`} />
                  <button type="submit" className="icon-btn" aria-label="Save name"><Check size={15} /></button>
                </form>
              ) : (
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setActiveSpace(sp.id)} aria-label={`Open space ${sp.name}`}>
                  <strong className="block truncate text-[13px] font-medium">{sp.name}</strong>
                  <small className="text-[10px] text-paper-400">{spaceJobs[sp.id] ? "Building…" : sp.versions.length ? `v${sp.current + 1} · ${relativeTime(sp.updatedAt)}` : "Empty · tell the AI what to build"}</small>
                </button>
              )}
              <button type="button" className="icon-btn h-7 w-7" onClick={() => { setRenaming(sp.id); setRenameValue(sp.name); }} aria-label={`Rename ${sp.name}`}><Pencil size={13} /></button>
              <button type="button" className="icon-btn h-7 w-7" onClick={() => deleteSpace(sp.id)} aria-label={`Delete ${sp.name}`}><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>

        <div className="studio-section-title saved-heading"><span>YOUR CREATIONS</span><span>{artifacts.length}</span></div>
        {artifacts.length === 0 ? <p className="text-[12px] text-paper-400">Generated materials are saved here.</p> : (
          <ul className="space-y-0.5">{artifacts.map((a) => { const Icon = ARTIFACT_ICONS[a.kind]; return (
            <li key={a.id}><button type="button" onClick={() => setActive(a.id)} className="saved-artifact"><Icon size={17} /><span><strong>{a.title}</strong><small>{relativeTime(a.updatedAt)}</small></span><ArrowUpRight size={14} /></button></li>
          ); })}</ul>
        )}
      </div>
    </div>
  );
}
