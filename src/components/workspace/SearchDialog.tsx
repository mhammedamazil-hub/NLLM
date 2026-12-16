"use client";

import { BookOpen, FileText, Search, Sparkles, StickyNote } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { useWorkspace, type SearchResults } from "@/lib/store";
import { debounce } from "@/lib/utils";

/**
 * Global search (Ctrl/⌘+K) across notebooks, source names + extracted text,
 * notes and artifacts. Results deep-link into the right notebook and view.
 */
export function SearchDialog() {
  const open = useWorkspace((s) => s.searchOpen);
  const setOpen = useWorkspace((s) => s.setSearchOpen);
  const globalSearch = useWorkspace((s) => s.globalSearch);
  const deepLink = useWorkspace((s) => s.deepLink);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const run = debounce((q: string) => {
      if (q.trim().length < 2) {
        setResults(null);
        setBusy(false);
        return;
      }
      setBusy(true);
      void globalSearch(q).then((r) => {
        setResults(r);
        setBusy(false);
        setActive(0);
      });
    }, 220);
    run(query);
    return () => run.cancel();
  }, [query, globalSearch]);

  const flat: Array<{ key: string; label: string; sub: string; icon: typeof BookOpen; go: () => void }> = [];
  if (results) {
    results.notebooks.forEach((n) =>
      flat.push({ key: `nb-${n.id}`, label: n.title, sub: `Notebook · ${n.description || "no description"}`, icon: BookOpen, go: () => deepLink({ notebookId: n.id }) }),
    );
    results.sources.forEach(({ source, notebookTitle, snippet }) =>
      flat.push({
        key: `src-${source.id}`,
        label: source.name,
        sub: `Source · ${notebookTitle}${snippet ? ` — ${snippet}` : ""}`,
        icon: FileText,
        go: () => deepLink({ notebookId: source.notebookId, sourceId: source.id }),
      }),
    );
    results.notes.forEach(({ note, notebookTitle }) =>
      flat.push({
        key: `note-${note.id}`,
        label: note.title || "Untitled note",
        sub: `Note · ${notebookTitle}`,
        icon: StickyNote,
        go: () => deepLink({ notebookId: note.notebookId, noteId: note.id }),
      }),
    );
    results.artifacts.forEach(({ artifact, notebookTitle }) =>
      flat.push({
        key: `art-${artifact.id}`,
        label: artifact.title,
        sub: `Artifact · ${notebookTitle}`,
        icon: Sparkles,
        go: () => deepLink({ notebookId: artifact.notebookId, artifactId: artifact.id }),
      }),
    );
  }

  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Search" size="md" description="">
      <div className="-mt-1">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-paper-400" />
          <input
            ref={inputRef}
            autoFocus
            className="field pl-9"
            placeholder="Search notebooks, sources, notes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, flat.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter" && flat[active]) {
                e.preventDefault();
                void flat[active].go();
              }
            }}
            aria-label="Search everything"
            role="combobox"
            aria-controls="search-results"
            aria-expanded={flat.length > 0}
            aria-activedescendant={flat[active]?.key}
          />
        </div>
        <div id="search-results" className="mt-2 max-h-[50dvh] overflow-y-auto" role="listbox" aria-label="Results">
          {busy && <p className="px-1 py-3 text-sm text-paper-400">Searching…</p>}
          {!busy && results && flat.length === 0 && (
            <p className="px-1 py-3 text-sm text-paper-400">Nothing matches “{query}”.</p>
          )}
          {!busy && !results && <p className="px-1 py-3 text-sm text-paper-500">Type at least 2 characters. Source text is searched locally.</p>}
          <ul className="space-y-0.5 py-1">
            {flat.map((item, i) => {
              const Icon = item.icon;
              return (
                <li key={item.key} id={item.key} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(i)}
                    onClick={() => void item.go()}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left ${i === active ? "bg-paper-50/8" : ""}`}
                  >
                    <Icon size={15} className="mt-0.5 shrink-0 text-brass-300" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-paper-50">{item.label}</span>
                      <span className="block truncate text-xs text-paper-400">{item.sub}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
