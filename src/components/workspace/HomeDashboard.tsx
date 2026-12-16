"use client";

/**
 * Home — the only marketing-ish surface in the app, so it follows a strict
 * minimalist contract:
 *   1 primary goal (start a notebook), 4 hero elements, max 3 cards per row,
 *   progressive disclosure (utilities live in the footer), 60-30-10 colour and
 *   one accent used only for the primary action + active nav marker.
 */
import { ArrowRight, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { selectAiReady, useWorkspace } from "@/lib/store";
import type { Notebook } from "@/lib/types";
import { relativeTime } from "@/lib/utils";
import { NotebookCover } from "./NotebookCover";

const BENEFITS = [
  { title: "Bring your sources", body: "PDFs, text, Markdown and pages, parsed on this device." },
  { title: "Ask grounded questions", body: "Every answer cites the excerpt it came from." },
  { title: "Leave with something", body: "Guides, maps, slides, lessons and audio." },
];

export function HomeDashboard() {
  const notebooks = useWorkspace((s) => s.notebooks);
  const openNotebook = useWorkspace((s) => s.openNotebook);
  const deleteNotebook = useWorkspace((s) => s.deleteNotebook);
  const setCreateOpen = useWorkspace((s) => s.setCreateOpen);
  const exportAll = useWorkspace((s) => s.exportAll);
  const importAll = useWorkspace((s) => s.importAll);
  const createSample = useWorkspace((s) => s.createSampleNotebook);
  const setSettingsOpen = useWorkspace((s) => s.setSettingsOpen);
  const aiReady = useWorkspace(selectAiReady);
  const [pendingDelete, setPendingDelete] = useState<Notebook | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <main className="home">
      {/* Hero: headline, subheadline, one CTA + text link, one visual. */}
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero-copy">
          <h1 id="home-title">Read deeper. Think in the margins.</h1>
          <p>Import your sources, ask grounded questions, and leave with notes you can trust.</p>
          <div className="home-hero-actions">
            <button type="button" className="btn-gold" onClick={() => setCreateOpen(true)}>
              New notebook
            </button>
            <button
              type="button"
              className="home-link"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await createSample();
                setBusy(false);
              }}
            >
              Load sample notebook
            </button>
          </div>
        </div>
        <figure className="home-hero-visual">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/hero-tide.jpg" alt="Abstract ink and gold light field" width={1200} height={900} />
          <figcaption>
            <span className={aiReady ? "dot is-ready" : "dot"} aria-hidden />
            {aiReady ? "AI connected" : "Local workspace — add your AI key in Settings"}
          </figcaption>
        </figure>
      </section>

      {notebooks.length > 0 && (
        <section className="home-section" aria-labelledby="recent-title">
          <div className="home-section-head">
            <h2 id="recent-title">Recent notebooks</h2>
            <span>{notebooks.length}</span>
          </div>
          <ul className="home-cards">
            {notebooks.slice(0, 6).map((nb) => (
              <li key={nb.id}>
                <GlassSurface
                  preset="card"
                  interactive
                  role="link"
                  tabIndex={0}
                  aria-label={nb.title}
                  onClick={() => openNotebook(nb.id)}
                  onKeyDown={(e: React.KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openNotebook(nb.id);
                    }
                  }}
                  className="home-card"
                >
                  <NotebookCover title={nb.title} hue={nb.hue} className="home-card-cover" initialClassName="text-5xl" />
                  <span className="home-card-body">
                    <strong>{nb.title}</strong>
                    <small>
                      {nb.sample ? "Sample · " : ""}
                      {relativeTime(nb.updatedAt)}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="home-card-delete"
                    aria-label={`Delete ${nb.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(nb);
                    }}
                  >
                    ×
                  </button>
                </GlassSurface>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="home-section" aria-labelledby="how-title">
        <h2 id="how-title" className="sr-only">
          How Marginalia works
        </h2>
        <ol className="home-benefits">
          {BENEFITS.map((b, i) => (
            <li key={b.title}>
              <span className="benefit-index" aria-hidden>
                0{i + 1}
              </span>
              <strong>{b.title}</strong>
              <p>{b.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer className="home-footer">
        <p>Local-first. Nothing leaves this browser except requests to your own AI provider.</p>
        <div className="home-footer-links">
          <button type="button" onClick={() => exportAll()}>Export</button>
          <button type="button" onClick={() => fileRef.current?.click()}><Upload size={12} /> Import</button>
          <button type="button" onClick={() => setSettingsOpen(true)}>Settings</button>
          <a href="https://ai.google.dev/gemini-api/docs/api-key" target="_blank" rel="noreferrer noopener">
            Get an API key <ArrowRight size={12} />
          </a>
        </div>
      </footer>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await importAll(f);
          e.target.value = "";
        }}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        title={`Delete "${pendingDelete?.title}"?`}
        message="This permanently removes the notebook with its sources, chat, notes, artifacts and spaces from this browser. Export first if you want a copy."
        confirmLabel="Delete notebook"
        danger
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (pendingDelete) await deleteNotebook(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </main>
  );
}
