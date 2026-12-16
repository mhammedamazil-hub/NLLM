"use client";

import { Check, Copy, Eraser, RefreshCw, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/ui/Markdown";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { selectActiveNotebook, selectAiReady, useWorkspace } from "@/lib/store";
import type { Message } from "@/lib/types";
import { cn, copyToClipboard } from "@/lib/utils";

const SUGGESTIONS = [
  "Give me a concise overview of all sources.",
  "What are the key terms and how are they defined?",
  "Where do the sources disagree or leave gaps?",
  "Create a timeline of events mentioned.",
];

/** Message list. The composer lives in AskBar below this panel. */
export function ChatPanel() {
  const messages = useWorkspace((s) => s.messages);
  const generating = useWorkspace((s) => s.generating);
  const sendMessage = useWorkspace((s) => s.sendMessage);
  const clearChat = useWorkspace((s) => s.clearChat);
  const aiReady = useWorkspace(selectAiReady);
  const setSettingsOpen = useWorkspace((s) => s.setSettingsOpen);
  const notebook = useWorkspace(selectActiveNotebook);
  const readySources = useWorkspace((s) => s.sources.filter((x) => x.status === "ready" && x.enabled).length);

  const [confirmClear, setConfirmClear] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // Keep the view pinned to the newest token unless the user scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");

  return (
    <div className="panel flex h-full min-h-0 flex-col rounded-2xl">
      <header className="flex items-center justify-between px-4 pt-4 pb-2">
        <div>
          <h2 className="font-display text-lg text-paper-50">Research chat</h2>
          <p className="text-[11px] uppercase tracking-wider text-paper-500">
            {readySources ? `${readySources} source${readySources === 1 ? "" : "s"} in context` : "no sources in context"}
          </p>
        </div>
        {messages.length > 0 && (
          <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setConfirmClear(true)}>
            <Eraser size={14} /> Clear
          </button>
        )}
      </header>

      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4" role="log" aria-live="polite" aria-busy={generating}>
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-xl flex-col justify-center py-8">
            <p className="font-display text-2xl text-paper-50">
              {notebook?.title ? `Ask ${notebook.title}` : "Ask your sources"}
            </p>
            <p className="mt-2 text-sm text-paper-300">
              Answers are grounded in the sources you&apos;ve enabled and carry clickable citations back to the exact excerpt.
              Long answers continue automatically if the model hits its output limit.
            </p>
            {!aiReady && (
              <div className="mt-4 rounded-xl border border-brass-400/40 bg-brass-400/8 p-3 text-sm text-paper-100">
                Chat needs an AI provider.{" "}
                <button type="button" className="font-medium text-brass-300 underline underline-offset-2" onClick={() => setSettingsOpen(true)}>
                  Add your API key in Settings
                </button>
                . Sources and notes work without one.
              </div>
            )}
            <ul className="mt-5 grid gap-2 sm:grid-cols-2">
              {SUGGESTIONS.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!aiReady) {
                        setSettingsOpen(true);
                        return;
                      }
                      void sendMessage(s);
                    }}
                    className="w-full rounded-xl border border-paper-50/10 px-3 py-2.5 text-left text-sm text-paper-200 transition-colors hover:border-paper-50/25 hover:bg-paper-50/5"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="mx-auto max-w-3xl space-y-5 pt-2">
            {messages.map((m) => (
              <MessageItem key={m.id} message={m} isLast={m.id === lastAssistant?.id} />
            ))}
          </ol>
        )}
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="Clear this conversation?"
        message="All messages in this notebook's chat will be deleted. Sources, notes and artifacts are kept."
        confirmLabel="Clear chat"
        danger
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          setConfirmClear(false);
          await clearChat();
        }}
      />
    </div>
  );
}

function MessageItem({ message, isLast }: { message: Message; isLast: boolean }) {
  const openViewer = useWorkspace((s) => s.openViewer);
  const deleteMessage = useWorkspace((s) => s.deleteMessage);
  const createNote = useWorkspace((s) => s.createNote);
  const streaming = useWorkspace((s) => s.streamingId === message.id);
  const regenerate = useWorkspace((s) => s.regenerateLast);
  const [copied, setCopied] = useState(false);
  const isUser = message.role === "user";

  const usedCitations = message.citations.filter((c) => message.content.includes(`[${c.label}]`));

  return (
    <li className={cn("animate-fade-up flex flex-col", isUser ? "items-end" : "items-start")}>
      {isUser ? (
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-paper-50/10 px-4 py-2.5 text-[15px] text-paper-50">
          {message.skill && <span className="skill-chip">/{message.skill}</span>}
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
      ) : (
        <div className="w-full">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-paper-500">
            <span className="h-1.5 w-1.5 rounded-full bg-tide-400" aria-hidden />
            Marginalia{message.model ? ` · ${message.model}` : ""}
          </div>
          <div className="mt-1.5">
            {message.content ? (
              <Markdown content={message.content} citations={message.citations} onCitationClick={(c) => openViewer(c.sourceId, c.chunkIndex)} />
            ) : streaming ? (
              <span className="inline-flex gap-1 py-2" aria-label="Thinking">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-paper-300" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-paper-300" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-paper-300" />
              </span>
            ) : null}
            {streaming && message.content && <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-brass-400 align-middle" aria-hidden />}
          </div>
          {message.error && (
            <div role="alert" className="mt-2 rounded-lg border border-ember-500/40 bg-ember-500/10 px-3 py-2 text-sm text-paper-100">
              {message.error}
            </div>
          )}
          {!streaming && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {usedCitations.length > 0 && (
                <span className="mr-2 text-[11px] text-paper-500">
                  {usedCitations.length} citation{usedCitations.length === 1 ? "" : "s"} from{" "}
                  {new Set(usedCitations.map((c) => c.sourceName)).size} source
                  {new Set(usedCitations.map((c) => c.sourceName)).size === 1 ? "" : "s"}
                </span>
              )}
              {message.content && (
                <>
                  <button
                    type="button"
                    className="icon-btn h-7 w-7"
                    aria-label="Copy answer"
                    title="Copy"
                    onClick={async () => {
                      if (await copyToClipboard(message.content)) {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1200);
                      }
                    }}
                  >
                    {copied ? <Check size={14} className="text-tide-400" /> : <Copy size={14} />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn h-7 w-7"
                    aria-label="Save as note"
                    title="Save as note"
                    onClick={() =>
                      createNote({
                        title: message.content.replace(/[#*`>\[\]]/g, "").split("\n").find((l) => l.trim())?.slice(0, 80) ?? "Saved answer",
                        content: message.content,
                        sourceIds: Array.from(new Set(usedCitations.map((c) => c.sourceId))),
                      })
                    }
                  >
                    <StickyNote size={14} />
                  </button>
                </>
              )}
              {isLast && <button type="button" className="icon-btn h-7 w-7" onClick={() => regenerate()} aria-label="Regenerate last answer"><RefreshCw size={14} /></button>}
              {!isLast && (
                <button type="button" className="icon-btn h-7 w-7" aria-label="Delete message" title="Delete" onClick={() => deleteMessage(message.id)}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
