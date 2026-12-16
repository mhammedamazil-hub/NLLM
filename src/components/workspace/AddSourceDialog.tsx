"use client";

import { ClipboardPaste, Link2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { Dialog } from "@/components/ui/Dialog";
import { ACCEPT_FILES } from "@/lib/parsers";
import { useWorkspace } from "@/lib/store";
import { cn, formatChars } from "@/lib/utils";

/** Add files / pasted text / web pages. Opened from the sources panel and the ask bar. */
export function AddSourceDialog() {
  const open = useWorkspace((s) => s.addSourceOpen);
  const setOpen = useWorkspace((s) => s.setAddSourceOpen);
  const addFiles = useWorkspace((s) => s.addFiles);
  const addPastedText = useWorkspace((s) => s.addPastedText);
  const addUrl = useWorkspace((s) => s.addUrl);
  const allowProxy = useWorkspace((s) => s.prefs.allowReaderProxy);
  const [tab, setTab] = useState<"paste" | "url">("paste");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setOpen(false);
    setName("");
    setText("");
    setUrl("");
  };

  return (
    <>
      <Dialog open={open} onClose={close} title="Add a source" description="Files are parsed locally in your browser. Nothing is uploaded anywhere.">
        <div className="grid grid-cols-3 gap-2">
          <GlassSurface as="button" preset="button" interactive type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-1.5 p-3 text-xs text-paper-100">
            <Upload size={18} className="text-brass-300" />
            Files
            <span className="text-[10px] text-paper-400">PDF · TXT · MD</span>
          </GlassSurface>
          <button type="button" onClick={() => setTab("paste")} className={cn("flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs", tab === "paste" ? "border-brass-400/60 bg-paper-50/6 text-paper-50" : "border-paper-50/10 text-paper-300 hover:bg-paper-50/4")}>
            <ClipboardPaste size={18} />
            Paste text
            <span className="text-[10px] text-paper-400">Notes · transcripts</span>
          </button>
          <button type="button" onClick={() => setTab("url")} className={cn("flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs", tab === "url" ? "border-brass-400/60 bg-paper-50/6 text-paper-50" : "border-paper-50/10 text-paper-300 hover:bg-paper-50/4")}>
            <Link2 size={18} />
            Web page
            <span className="text-[10px] text-paper-400">Public URL</span>
          </button>
        </div>

        {tab === "paste" ? (
          <form
            className="mt-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!text.trim()) return;
              await addPastedText(name, text);
              close();
            }}
          >
            <input className="field" placeholder="Title (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Source title" />
            <textarea className="field mt-2 min-h-[200px] resize-y font-mono text-[13px]" placeholder="Paste text here…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Pasted text" />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-paper-500">{formatChars(text.length)}</span>
              <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
                Add text
              </button>
            </div>
          </form>
        ) : (
          <form
            className="mt-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!url.trim()) return;
              await addUrl(url.trim());
              close();
            }}
          >
            <input className="field" type="url" placeholder="https://example.com/article" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Web page URL" required />
            <p className="mt-2 text-xs leading-relaxed text-paper-400">
              Pages are fetched straight from your browser, so sites that block cross-origin requests will fail with a clear error.
              {allowProxy
                ? " The public reader proxy fallback is enabled in Settings."
                : " If that happens, paste the text instead or enable the reader-proxy fallback in Settings → Behaviour."}
            </p>
            <div className="mt-3 flex justify-end">
              <button type="submit" className="btn btn-primary" disabled={!url.trim()}>
                Import page
              </button>
            </div>
          </form>
        )}
      </Dialog>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT_FILES}
        className="sr-only"
        tabIndex={-1}
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) await addFiles(files);
          e.target.value = "";
          close();
        }}
      />
    </>
  );
}
