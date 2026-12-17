"use client";

import { ArrowLeft, Maximize2, Minimize2, Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Eye, PenLine, RotateCcw, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Markdown } from "@/components/ui/Markdown";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { getSpec } from "@/lib/ai/artifacts";
import { stripCitationsRust } from "@/lib/ai/rust-core";
import { useWorkspace } from "@/lib/store";
import type { Artifact, Citation, Flashcard, MindMapNode, QuizQuestion } from "@/lib/types";
import { cn, copyToClipboard, debounce, truncate } from "@/lib/utils";
import { useFullscreen } from "@/lib/useFullscreen";
import { AudioOverview } from "./AudioOverview";
import { Blackboard } from "./Blackboard";
import { MindMapCanvas } from "./MindMapCanvas";
import { SlidesView } from "./SlidesView";

export function ArtifactView({ artifactId, onBack }: { artifactId: string; onBack: () => void }) {
  const artifact = useWorkspace((s) => s.artifacts.find((a) => a.id === artifactId));
  const updateArtifact = useWorkspace((s) => s.updateArtifact);
  const deleteArtifact = useWorkspace((s) => s.deleteArtifact);
  const createNote = useWorkspace((s) => s.createNote);
  const openViewer = useWorkspace((s) => s.openViewer);
  const askAudio = useWorkspace((s) => s.askAudio);
  const askTeacher = useWorkspace((s) => s.askTeacher);
  const sendMessage = useWorkspace((s) => s.sendMessage);
  const setCenterTab = useWorkspace((s) => s.setCenterTab);
  const setMobileTab = useWorkspace((s) => s.setMobileTab);
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exportText, setExportText] = useState<{ artifact: Artifact; content: string } | null>(null);
  const { ref: fsRef, isFull, focus: fsFocus, toggle: toggleFs } = useFullscreen<HTMLDivElement>();
  const live = useWorkspace((s) => !!s.liveTail[artifactId] || !!s.liveInsert[artifactId]);
  useEffect(() => {
    if (!artifact) return;
    let active = true;
    void artifactToMarkdown(artifact).then((content) => {
      if (active) setExportText({ artifact, content });
    }).catch((error: unknown) => console.error("Rust citation cleanup failed", error));
    return () => { active = false; };
  }, [artifact]);

  if (!artifact) {
    return (
      <div className="panel flex h-full flex-col items-center justify-center rounded-2xl text-sm text-paper-400">
        Artifact not found.
        <button type="button" className="btn btn-ghost mt-2" onClick={onBack}>
          Back
        </button>
      </div>
    );
  }

  const spec = getSpec(artifact.kind);
  const exportReady = exportText?.artifact === artifact;
  const asMarkdown = exportReady ? exportText.content : "";
  const openCite = (c: Citation) => openViewer(c.sourceId, c.chunkIndex);

  return (
    <div ref={fsRef} className={cn("panel flex h-full min-h-0 flex-col rounded-2xl", fsFocus && "is-focus")} data-fullscreen={isFull || undefined}>
      <header className="flex items-center gap-1 px-2 pt-3 pb-2">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to studio">
          <ArrowLeft size={18} />
        </button>
        <input
          defaultValue={artifact.title}
          onBlur={(e) => e.target.value.trim() && e.target.value !== artifact.title && updateArtifact(artifact.id, { title: e.target.value.trim() })}
          aria-label="Artifact title"
          className="min-w-0 flex-1 bg-transparent font-display text-lg text-paper-50 focus:outline-none"
        />
        <button
          type="button"
          className="icon-btn"
          title="Copy as Markdown"
          aria-label="Copy as Markdown"
          disabled={!exportReady}
          onClick={async () => {
            if (await copyToClipboard(asMarkdown)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }
          }}
        >
          {copied ? <Check size={16} className="text-tide-400" /> : <Copy size={16} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Save as note"
          aria-label="Save as note"
          disabled={!exportReady}
          onClick={() => createNote({ title: artifact.title, content: asMarkdown, sourceIds: Array.from(new Set(artifact.citations.map((c) => c.sourceId))) })}
        >
          <StickyNote size={16} />
        </button>
        {live && <span className="live-badge" role="status"><span className="live-dot" aria-hidden /> LIVE</span>}
        <button type="button" className="icon-btn" onClick={() => void toggleFs()} aria-label={isFull ? "Exit full screen" : "Full screen"} title={isFull ? "Exit full screen (Esc)" : "Full screen"}>
          {isFull ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button type="button" className="icon-btn" onClick={() => setConfirm(true)} aria-label="Delete artifact">
          <Trash2 size={16} />
        </button>
      </header>
      <p className="px-4 text-[11px] uppercase tracking-wider text-paper-500">
        {spec.title}
        {artifact.model ? ` · ${artifact.model}` : ""} · {artifact.citations.length} excerpts used
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {artifact.data.kind === "markdown" && (
          <MarkdownArtifact
            key={artifact.id}
            artifact={artifact}
            markdown={artifact.data.markdown}
            onChange={(markdown) => updateArtifact(artifact.id, { data: { kind: "markdown", markdown } })}
            onCite={openCite}
          />
        )}
        {artifact.data.kind === "flashcards" && <Flashcards key={artifact.id} cards={artifact.data.cards} />}
        {artifact.data.kind === "quiz" && <Quiz key={artifact.id} questions={artifact.data.questions} />}
        {artifact.data.kind === "mindmap" && (
          <MindMapCanvas
            key={artifact.id}
            root={artifact.data.root}
            citations={artifact.citations}
            onCite={openCite}
            onAsk={(label) => {
              setCenterTab("chat");
              setMobileTab("chat");
              void sendMessage(`Explain "${label}" from my sources and how it connects to the rest of the topic.`);
            }}
          />
        )}
        {artifact.data.kind === "audio" && (
          <AudioOverview
            key={artifact.id}
            artifactId={artifact.id}
            citations={artifact.citations}
            onCite={openCite}
            title={artifact.title}
            debate={artifact.kind === "audio_debate"}
            onAsk={(q, at) => askAudio(artifact.id, q, at)}
          />
        )}
        {artifact.data.kind === "slides" && <SlidesView key={artifact.id} title={artifact.title} slides={artifact.data.slides} citations={artifact.citations} onCite={openCite} />}
        {artifact.data.kind === "lesson" && (
          <Blackboard key={artifact.id} artifactId={artifact.id} title={artifact.data.title} steps={artifact.data.steps} onAsk={(q, after) => askTeacher(artifact.id, q, after)} />
        )}

        {artifact.citations.length > 0 && <References citations={artifact.citations} onOpen={openCite} />}
      </div>

      <ConfirmDialog
        open={confirm}
        title="Delete this artifact?"
        message="It will be permanently removed from the notebook."
        confirmLabel="Delete"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          await deleteArtifact(artifact.id);
          onBack();
        }}
      />
    </div>
  );
}

/* ---------- References: every excerpt the model actually received ---------- */

export function References({ citations, onOpen }: { citations: Citation[]; onOpen: (c: Citation) => void }) {
  const bySource = useMemo(() => {
    const map = new Map<string, { name: string; items: Citation[] }>();
    for (const c of citations) {
      const entry = map.get(c.sourceId) ?? { name: c.sourceName, items: [] };
      entry.items.push(c);
      map.set(c.sourceId, entry);
    }
    return [...map.entries()];
  }, [citations]);

  return (
    <section aria-label="References" className="mt-6 border-t border-paper-50/10 pt-4">
      <h3 className="font-display text-base text-paper-50">References</h3>
      <p className="mt-0.5 text-xs text-paper-400">
        These {citations.length} excerpts were shared as context. Inline citation chips identify the excerpts actually cited by the model.
      </p>
      <ul className="mt-2.5 space-y-2">
        {bySource.map(([sourceId, group]) => (
          <li key={sourceId} className="rounded-xl border border-paper-50/10 p-2.5">
            <p className="truncate text-[13px] font-medium text-paper-100">{group.name}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {group.items.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => onOpen(c)}
                  title={truncate(c.quote, 200)}
                  className="inline-flex items-center gap-1 rounded-md border border-tide-400/40 bg-tide-500/10 px-2 py-1 font-mono text-[11px] text-tide-300 hover:bg-tide-500/25"
                >
                  {c.label} <ExternalLink size={10} />
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- Markdown (editable) ---------- */

function MarkdownArtifact({
  artifact,
  markdown,
  onChange,
  onCite,
}: {
  artifact: Artifact;
  markdown: string;
  onChange: (md: string) => void;
  onCite: (c: Citation) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(markdown);
  const save = useMemo(() => debounce((md: string) => onChange(md), 500), [onChange]);
  useEffect(() => () => save.flush(), [save]);

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setEditing((e) => !e)}>
          {editing ? <Eye size={14} /> : <PenLine size={14} />} {editing ? "Preview" : "Edit"}
        </button>
      </div>
      {editing ? (
        <textarea
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            save(e.target.value);
          }}
          aria-label="Artifact markdown"
          className="field min-h-[60vh] w-full resize-y font-mono text-[13px] leading-relaxed"
        />
      ) : (
        <Markdown content={draft} citations={artifact.citations} onCitationClick={onCite} />
      )}
    </div>
  );
}

/* ---------- Flashcards ---------- */

function Flashcards({ cards }: { cards: Flashcard[] }) {
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState<Set<number>>(new Set());
  const card = cards[i];

  const go = (n: number) => {
    setFlipped(false);
    setI((n + cards.length) % cards.length);
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="flip-scene">
        <button
          type="button"
          onClick={() => setFlipped((f) => !f)}
          aria-label={flipped ? "Show front" : "Show back"}
          className={cn("flip-card relative block h-64 w-full text-left", flipped && "is-flipped")}
        >
          <div className="flip-face absolute inset-0 flex flex-col rounded-2xl border border-paper-50/12 bg-ink-800/80 p-5">
            <span className="text-[11px] uppercase tracking-wider text-paper-500">Front · {i + 1}/{cards.length}</span>
            <span className="mt-3 flex-1 font-display text-xl leading-snug text-paper-50">{card.front}</span>
            <span className="text-xs text-paper-500">Tap to flip</span>
          </div>
          <div className="flip-face flip-back absolute inset-0 flex flex-col rounded-2xl border border-tide-400/40 bg-tide-600/20 p-5">
            <span className="text-[11px] uppercase tracking-wider text-tide-300">Back</span>
            <span className="mt-3 flex-1 overflow-y-auto text-[15px] leading-relaxed text-paper-50">{card.back}</span>
          </div>
        </button>
      </div>
      <div className="mt-4 flex items-center justify-between">
        <button type="button" className="icon-btn" onClick={() => go(i - 1)} aria-label="Previous card">
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          className={cn("btn h-8 px-3 text-xs", known.has(i) ? "btn-outline border-tide-400/50 text-tide-300" : "btn-outline")}
          onClick={() =>
            setKnown((k) => {
              const n = new Set(k);
              if (n.has(i)) n.delete(i);
              else n.add(i);
              return n;
            })
          }
        >
          <Check size={13} /> {known.has(i) ? "Known" : "Mark known"} · {known.size}/{cards.length}
        </button>
        <button type="button" className="icon-btn" onClick={() => go(i + 1)} aria-label="Next card">
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        {cards.map((_, idx) => (
          <button
            key={idx}
            type="button"
            aria-label={`Card ${idx + 1}`}
            onClick={() => go(idx)}
            className={cn("h-1.5 flex-1 rounded-full", idx === i ? "bg-brass-400" : known.has(idx) ? "bg-tide-500" : "bg-paper-50/15")}
          />
        ))}
      </div>
    </div>
  );
}

/* ---------- Quiz ---------- */

function Quiz({ questions }: { questions: QuizQuestion[] }) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const answered = Object.keys(answers).length;
  const correct = questions.filter((q, i) => answers[i] === q.answer).length;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between rounded-xl border border-paper-50/10 px-3 py-2 text-sm">
        <span className="text-paper-300">
          {answered}/{questions.length} answered · <span className="text-tide-300">{correct} correct</span>
        </span>
        <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setAnswers({})}>
          <RotateCcw size={13} /> Reset
        </button>
      </div>
      {questions.map((q, qi) => {
        const picked = answers[qi];
        return (
          <fieldset key={qi} className="rounded-xl border border-paper-50/10 p-3">
            <legend className="px-1 text-sm font-medium text-paper-50">
              {qi + 1}. {q.question}
            </legend>
            <div className="mt-2 space-y-1.5">
              {q.options.map((opt, oi) => {
                const isPicked = picked === oi;
                const reveal = picked !== undefined;
                const isAnswer = oi === q.answer;
                return (
                  <label
                    key={oi}
                    className={cn(
                      "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors",
                      !reveal && "border-paper-50/10 hover:bg-paper-50/5",
                      reveal && isAnswer && "border-tide-400/60 bg-tide-500/15 text-paper-50",
                      reveal && isPicked && !isAnswer && "border-ember-500/60 bg-ember-500/10",
                      reveal && !isPicked && !isAnswer && "border-paper-50/5 text-paper-400",
                    )}
                  >
                    <input
                      type="radio"
                      name={`q${qi}`}
                      className="mt-1 accent-brass-400"
                      checked={isPicked}
                      disabled={reveal}
                      onChange={() => setAnswers((a) => ({ ...a, [qi]: oi }))}
                    />
                    <span>
                      <span className="mr-1.5 font-mono text-[11px] text-paper-500">{String.fromCharCode(65 + oi)}</span>
                      {opt}
                    </span>
                  </label>
                );
              })}
            </div>
            {picked !== undefined && q.explanation && (
              <p className="mt-2 rounded-lg bg-paper-50/5 px-3 py-2 text-[13px] leading-relaxed text-paper-200">
                <span className={cn("font-medium", picked === q.answer ? "text-tide-300" : "text-ember-400")}>
                  {picked === q.answer ? "Correct. " : "Not quite. "}
                </span>
                {q.explanation}
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

/* ---------- Serialisation ---------- */

function mindMapToMarkdown(node: MindMapNode, depth = 0): string {
  const cites = node.cites?.length ? ` [${node.cites.join(", ")}]` : "";
  const line = `${"  ".repeat(depth)}- ${node.label}${cites}`;
  return [line, ...(node.children ?? []).map((c) => mindMapToMarkdown(c, depth + 1))].join("\n");
}

export async function artifactToMarkdown(a: Artifact): Promise<string> {
  switch (a.data.kind) {
    case "markdown":
      return `# ${a.title}\n\n${await stripCitationsRust(a.data.markdown)}`;
    case "flashcards":
      return `# ${a.title}\n\n${a.data.cards.map((c, i) => `**${i + 1}. ${c.front}**\n\n${c.back}`).join("\n\n")}`;
    case "quiz":
      return `# ${a.title}\n\n${a.data.questions
        .map(
          (q, i) =>
            `**${i + 1}. ${q.question}**\n${q.options.map((o, oi) => `- ${String.fromCharCode(65 + oi)}. ${o}`).join("\n")}\n\n_Answer: ${String.fromCharCode(65 + q.answer)} — ${q.explanation}_`,
        )
        .join("\n\n")}`;
    case "mindmap":
      return `# ${a.title}\n\n${mindMapToMarkdown(a.data.root)}`;
    case "audio": {
      const segments = await Promise.all(a.data.segments.map(async (s) =>
        `**${s.speaker === "You" ? "You" : `Host ${s.speaker}`}:** ${await stripCitationsRust(s.text)}`,
      ));
      return `# ${a.title}\n\n${segments.join("\n\n")}`;
    }
    case "slides":
      return `# ${a.title}\n\n${a.data.slides.map((s, i) => `## ${i + 1}. ${s.title}\n${s.bullets.map((b) => `- ${b}`).join("\n")}${s.notes ? `\n\n> ${s.notes}` : ""}`).join("\n\n")}`;
    case "lesson":
      return `# ${a.data.title}\n\n${a.data.steps.map((s, i) => `**Step ${i + 1}**\n\n\`\`\`\n${s.board.join("\n")}\n\`\`\`\n\n${s.say}`).join("\n\n")}`;
  }
}
