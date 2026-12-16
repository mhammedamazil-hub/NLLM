"use client";

import { ArrowLeft, Box, Maximize2, Minimize2, Code2, Download, Eye, Loader2, Pencil, Play, RotateCcw, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { LAB_TEMPLATES, buildSrcdoc, downloadText, slugify, type LabSource } from "@/lib/lab";
import { getSourceText, useWorkspace } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useFullscreen } from "@/lib/useFullscreen";

interface RuntimeLine {
  run: string;
  type: string;
  text: string;
  at: number;
}

const HELP = `Commands:
  <anything>   tell the AI what to build or change (supports /skills)
  run          re-run the current version
  undo         go back one version
  clear        clear runtime output
  help         show this help`;

export function SpaceView({ spaceId, onBack }: { spaceId: string; onBack: () => void }) {
  const space = useWorkspace((s) => s.spaces.find((x) => x.id === spaceId));
  const sources = useWorkspace((s) => s.sources);
  const skills = useWorkspace((s) => s.skills);
  const busy = useWorkspace((s) => !!s.spaceJobs[spaceId]);
  const build = useWorkspace((s) => s.buildInSpace);
  const rename = useWorkspace((s) => s.renameSpace);
  const remove = useWorkspace((s) => s.deleteSpace);
  const revert = useWorkspace((s) => s.revertSpace);
  const saveCode = useWorkspace((s) => s.saveSpaceCode);
  const logSpace = useWorkspace((s) => s.logSpace);
  const [input, setInput] = useState("");
  const [runtime, setRuntime] = useState<RuntimeLine[]>([]);
  const [runKey, setRunKey] = useState(0);
  const [tab, setTab] = useState<"console" | "preview" | "code" | "bpy">("preview");
  const [payload, setPayload] = useState<LabSource[]>([]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(space?.name ?? "");
  const [draftState, setDraftState] = useState<{ v: number; text: string } | null>(null);
  const runTag = useRef("");
  const [confirm, setConfirm] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const { ref: fsRef, isFull, focus: fsFocus, toggle: toggleFs } = useFullscreen<HTMLDivElement>();
  const logEnd = useRef<HTMLDivElement>(null);

  // Sources passed into the sandbox (text only, bounded).
  const readyKey = sources.filter((s) => s.status === "ready" && s.enabled).map((s) => s.id).join(",");
  useEffect(() => {
    let alive = true;
    const ready = sources.filter((s) => s.status === "ready" && s.enabled);
    void Promise.all(ready.map(async (s, i) => ({ label: `S${i + 1}`, name: s.name, text: (await getSourceText(s.id)).slice(0, 80_000) }))).then((list) => {
      let budget = 240_000;
      const out = list.map((x) => {
        const text = x.text.slice(0, Math.max(0, budget));
        budget -= text.length;
        return { ...x, text };
      });
      if (alive) setPayload(out);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyKey]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { __marginaliaLab?: number; type?: string; text?: string };
      if (!d || d.__marginaliaLab !== 1) return;
      setRuntime((r) => [...r, { run: runTag.current, type: d.type ?? "log", text: String(d.text ?? "").slice(0, 2000), at: Date.now() }].slice(-300));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const version = space ? space.versions[space.current] : undefined;
  const srcdoc = useMemo(() => (space && version ? buildSrcdoc(space.template, version.code, payload) : null), [space, version, payload]);

  const currentRun = `${space?.current ?? -1}:${runKey}:${payload.length}`;
  useEffect(() => { runTag.current = currentRun; }, [currentRun]);
  const visibleRuntime = runtime.filter((r) => r.run === currentRun);
  const draft = draftState && draftState.v === space?.current ? draftState.text : null;
  const setDraft = (text: string | null) => setDraftState(text === null || !space ? null : { v: space.current, text });

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "nearest" });
  }, [space?.log.length, visibleRuntime.length, busy]);

  if (!space) return <div className="panel grid h-full place-items-center rounded-2xl text-sm text-paper-400">Space not found.</div>;
  const info = LAB_TEMPLATES[space.template];
  const suggestions = info.suggestions;
  const slashMatches = input.startsWith("/") && !input.includes(" ") ? skills.filter((s) => s.name.startsWith(input.slice(1).toLowerCase())).slice(0, 5) : [];

  const submit = async () => {
    const cmd = input.trim();
    if (!cmd || busy) return;
    setInput("");
    if (cmd === "run") { setRunKey((k) => k + 1); return; }
    if (cmd === "clear") { setRuntime((r) => r.filter((x) => x.run !== currentRun)); return; }
    if (cmd === "undo") { await revert(spaceId); return; }
    if (cmd === "help") { await logSpace(spaceId, "system", HELP); return; }
    await build(spaceId, cmd);
    setTab((t) => (t === "console" ? "preview" : t));
  };

  const ext = space.template === "python" ? "py" : "html";
  const lines = [
    ...space.log.map((l) => ({ kind: l.role, text: l.text, at: l.at })),
    ...visibleRuntime.map((r) => ({ kind: `rt-${r.type}`, text: r.text, at: r.at })),
  ].sort((a, b) => a.at - b.at);

  const consolePane = (
    <div className="lab-console">
      <div className="lab-log" role="log" aria-live="polite" aria-label="Space console">
        <p className="lab-line system">{`marginalia lab · ${info.label.toLowerCase()} · ${payload.length} source${payload.length === 1 ? "" : "s"} mounted as SOURCES`}</p>
        {!space.log.length && (
          <div className="mt-3 space-y-1.5">
            <p className="lab-line system">Try:</p>
            {suggestions.map((s) => (
              <button key={s} type="button" className="lab-suggestion" onClick={() => setInput(s)}>› {s}</button>
            ))}
          </div>
        )}
        {lines.map((l, i) => (
          <p key={i} className={cn("lab-line", l.kind)}>
            {l.kind === "user" ? <span className="lab-prompt">› </span> : l.kind === "ai" ? <span className="lab-ai">✓ </span> : l.kind === "error" || l.kind === "rt-error" ? <span className="lab-err">✗ </span> : l.kind.startsWith("rt-") ? <span className="lab-rt">│ </span> : null}
            {l.text}
          </p>
        ))}
        {busy && <p className="lab-line ai"><Loader2 size={12} className="mr-1 inline animate-spin" />Building with your sources…</p>}
        <div ref={logEnd} />
      </div>
      <form className="lab-input" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {slashMatches.length > 0 && (
          <div className="skill-popover" role="listbox" aria-label="Skills">
            {slashMatches.map((s) => (
              <button key={s.id} type="button" role="option" aria-selected={false} onClick={() => setInput(`/${s.name} `)}><b>/{s.name}</b> <span>{s.description}</span></button>
            ))}
          </div>
        )}
        <span className="lab-prompt" aria-hidden>›</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Tab" && slashMatches[0]) { e.preventDefault(); setInput(`/${slashMatches[0].name} `); } }}
          placeholder={busy ? "Building…" : version ? "Describe a change, or type help" : "Describe what to build…"}
          aria-label="Tell the AI what to build"
          disabled={busy}
          spellCheck={false}
        />
        <button type="submit" className="send-button h-8! w-8!" disabled={busy || !input.trim()} aria-label="Run command">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} className="ml-0.5" />}
        </button>
      </form>
    </div>
  );

  const previewPane = srcdoc ? (
    <iframe
      key={`${space.current}-${runKey}-${payload.length}`}
      ref={frame}
      title={`${space.name} preview`}
      className="lab-frame"
      sandbox="allow-scripts allow-pointer-lock"
      srcDoc={srcdoc}
    />
  ) : (
    <div className="lab-empty">
      <Box size={26} />
      <p>Nothing built yet.</p>
      <span>Describe what you want in the console. The AI writes the code; it runs here, sandboxed.</span>
    </div>
  );

  const codePane = version ? (
    <div className="flex h-full min-h-0 flex-col">
      <textarea
        className="lab-code"
        value={draft ?? version.code}
        onChange={(e) => setDraft(e.target.value)}
        spellCheck={false}
        aria-label="Program source"
      />
      {draft !== null && draft !== version.code && (
        <div className="flex justify-end gap-2 border-t border-paper-50/10 p-2">
          <button type="button" className="btn btn-ghost h-8 text-xs" onClick={() => setDraft(null)}>Discard</button>
          <button type="button" className="btn btn-primary h-8 text-xs" onClick={async () => { await saveCode(spaceId, draft); setTab("preview"); }}>Save & run</button>
        </div>
      )}
    </div>
  ) : previewPane;

  const tabs: Array<{ id: typeof tab; label: string; icon: typeof Eye; desktop?: boolean }> = [
    { id: "console", label: "Console", icon: SquareTerminal },
    { id: "preview", label: "Preview", icon: Eye, desktop: true },
    { id: "code", label: "Code", icon: Code2, desktop: true },
    ...(version?.bpy ? [{ id: "bpy" as const, label: "Blender", icon: Box, desktop: true }] : []),
  ];

  return (
    <div ref={fsRef} className={cn("panel flex h-full min-h-0 flex-col rounded-2xl", fsFocus && "is-focus")} data-fullscreen={isFull || undefined}>
      <header className="flex items-center gap-1.5 border-b border-paper-50/10 px-2 py-2">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to studio"><ArrowLeft size={18} /></button>
        {editing ? (
          <form className="min-w-0 flex-1" onSubmit={async (e) => { e.preventDefault(); setEditing(false); await rename(spaceId, name); }}>
            <input className="field h-8 py-1" autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={async () => { if (!editing) return; setEditing(false); await rename(spaceId, name); }} aria-label="Space name" />
          </form>
        ) : (
          <button type="button" className="group flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => { setName(space.name); setEditing(true); }} aria-label={`Rename ${space.name}`}>
            <span className="space-badge">{info.short}</span>
            <span className="truncate font-display text-lg text-paper-50">{space.name}</span>
            <Pencil size={12} className="shrink-0 text-paper-400 opacity-60 group-hover:opacity-100" />
          </button>
        )}
        {version && <span className="hidden font-mono text-[11px] text-paper-400 sm:inline">v{space.current + 1}/{space.versions.length}</span>}
        <button type="button" className="icon-btn" onClick={() => setRunKey((k) => k + 1)} disabled={!version} aria-label="Re-run"><RotateCcw size={15} /></button>
        <button type="button" className="icon-btn" disabled={!version} aria-label="Download code" onClick={() => version && downloadText(`${slugify(space.name)}.${ext}`, version.code)}><Download size={15} /></button>
        <button type="button" className="icon-btn" onClick={() => void toggleFs()} aria-label={isFull ? "Exit full screen" : "Full screen"}>{isFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        <button type="button" className="icon-btn" onClick={() => setConfirm(true)} aria-label="Delete space"><Trash2 size={15} /></button>
      </header>

      <div className="lab-tabs" role="tablist" aria-label="Space panes">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn(t.id === "console" && "lab-tab-mobile", tab === t.id && "is-active")}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      <div className="lab-body">
        <div className={cn("lab-left", tab === "console" && "is-shown")}>{consolePane}</div>
        <div className={cn("lab-right", tab !== "console" && "is-shown")}>
          {tab === "code" ? codePane : tab === "bpy" && version?.bpy ? (
            <div className="flex h-full min-h-0 flex-col">
              <p className="border-b border-paper-50/10 px-3 py-2 text-xs text-paper-300">
                Blender can&apos;t run in a browser. Run this in Blender → Scripting → New → paste → Run Script to rebuild the scene.
              </p>
              <textarea className="lab-code" readOnly value={version.bpy} aria-label="Blender bpy script" />
              <div className="flex justify-end border-t border-paper-50/10 p-2">
                <button type="button" className="btn btn-primary h-8 text-xs" onClick={() => downloadText(`${slugify(space.name)}_blender.py`, version.bpy!)}><Download size={13} /> Download .py</button>
              </div>
            </div>
          ) : previewPane}
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        title={`Delete "${space.name}"?`}
        message="All versions and the console history of this space will be removed."
        confirmLabel="Delete space"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); await remove(spaceId); onBack(); }}
      />
    </div>
  );
}
