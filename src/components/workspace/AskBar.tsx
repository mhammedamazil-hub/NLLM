"use client";

import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { useWorkspace } from "@/lib/store";
import { NotebookCover } from "./NotebookCover";

/**
 * The bottom ask bar. Inside a notebook it sends straight to chat; on the
 * home screen it asks which notebook to ask in (no fake global answering).
 */
export function AskBar() {
  const activeNotebookId = useWorkspace((s) => s.activeNotebookId);
  const notebooks = useWorkspace((s) => s.notebooks);
  const openNotebook = useWorkspace((s) => s.openNotebook);
  const sendMessage = useWorkspace((s) => s.sendMessage);
  const generating = useWorkspace((s) => s.generating);
  const stop = useWorkspace((s) => s.stopGeneration);
  const setCenterTab = useWorkspace((s) => s.setCenterTab);
  const setMobileTab = useWorkspace((s) => s.setMobileTab);
  const setAddSourceOpen = useWorkspace((s) => s.setAddSourceOpen);
  const setCreateOpen = useWorkspace((s) => s.setCreateOpen);
  const skills = useWorkspace((s) => s.skills);
  const [draft, setDraft] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const sendInNotebook = async (notebookId: string, text: string) => {
    setPickerOpen(false);
    setDraft("");
    if (notebookId !== activeNotebookId) await openNotebook(notebookId);
    setCenterTab("chat");
    setMobileTab("chat");
    await sendMessage(text);
  };

  const submit = () => {
    const text = draft.trim();
    if (!text || generating) return;
    if (activeNotebookId) {
      setDraft("");
      setCenterTab("chat");
      setMobileTab("chat");
      void sendMessage(text);
    } else if (notebooks.length) {
      setPickerOpen((p) => !p);
    } else {
      setCreateOpen(true);
    }
  };

  const slash = draft.startsWith("/") && !/\s/.test(draft) ? skills.filter((s) => s.name.startsWith(draft.slice(1).toLowerCase())).slice(0, 6) : [];

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash.length && (e.key === "Tab" || (e.key === "Enter" && !draft.slice(1).length))) {
      e.preventDefault();
      setDraft(`/${slash[0].name} `);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="relative">
      {pickerOpen && !activeNotebookId && (
        <div className="absolute inset-x-0 bottom-full mb-2 overflow-hidden rounded-2xl border border-paper-50/12 bg-ink-900/95 shadow-lift backdrop-blur-md" role="dialog" aria-label="Choose a notebook">
          <p className="px-3 pt-2.5 text-[11px] uppercase tracking-wider text-paper-400">Ask in…</p>
          <ul className="max-h-56 overflow-y-auto p-1.5">
            {notebooks.map((nb) => (
              <li key={nb.id}>
                <button
                  type="button"
                  onClick={() => void sendInNotebook(nb.id, draft.trim())}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-paper-50/6"
                >
                  <NotebookCover title={nb.title} hue={nb.hue} className="h-8 w-8 shrink-0 rounded-lg" initialClassName="text-xl" />
                  <span className="truncate text-sm text-paper-100">{nb.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {slash.length > 0 && (
        <div className="skill-popover above" role="listbox" aria-label="Skills">
          {slash.map((sk) => (
            <button key={sk.id} type="button" role="option" aria-selected={false} onClick={() => setDraft(`/${sk.name} `)}>
              <b>/{sk.name}</b> <span>{sk.description}</span>
            </button>
          ))}
        </div>
      )}
      <GlassSurface preset="pill" className="ask-surface">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about your sources
          </label>
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              className="icon-btn mb-0.5 shrink-0"
              onClick={() => (activeNotebookId ? setAddSourceOpen(true) : setCreateOpen(true))}
              aria-label={activeNotebookId ? "Attach a source" : "Choose a notebook first"}
              title={activeNotebookId ? "Attach a source" : "Open or create a notebook to attach sources"}
              disabled={!activeNotebookId}
            >
              <Paperclip size={17} />
            </button>
            <textarea
              id="ask-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              placeholder="Ask anything about your sources…  ( / for skills)"
              rows={Math.min(4, Math.max(1, draft.split("\n").length))}
              className="ask-textarea"
            />
            {generating && activeNotebookId ? (
              <button type="button" className="btn btn-outline mb-0.5 h-10 shrink-0 px-3" onClick={stop} aria-label="Stop generating">
                <Square size={15} />
              </button>
            ) : (
              <button
                type="submit"
                className="send-button"
                disabled={!draft.trim()}
                aria-label={activeNotebookId ? "Send" : "Choose notebook and send"}
              >
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </form>
      </GlassSurface>
    </div>
  );
}
