"use client";

/**
 * Presentation viewer. Decks are generated as structured slides by the user's
 * AI provider and rendered here; "Export .pptx" builds a real PowerPoint file
 * in the background with pptxgenjs (no server). DeckCraft itself is not used:
 * it needs a backend and its API could not be verified.
 */
import { ChevronLeft, ChevronRight, Download, Expand, FileCode2, Loader2, NotebookText } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Citation, Slide } from "@/lib/types";
import { cn } from "@/lib/utils";

function SlideFace({ slide, index, total, citations, onCite }: { slide: Slide; index: number; total: number; citations?: Map<string, Citation>; onCite?: (c: Citation) => void }) {
  const cites = (slide.cites ?? []).map((l) => citations?.get(l.toUpperCase())).filter((c): c is Citation => !!c);
  return (
    <div className={cn("slide-face", `is-${slide.kind}`)}>
      <div className="slide-glow" aria-hidden />
      {slide.kind === "title" && (
        <div className="slide-center">
          <p className="slide-kicker">MARGINALIA</p>
          <h3 className="slide-title-xl">{slide.title}</h3>
          {slide.bullets[0] && <p className="slide-sub">{slide.bullets[0]}</p>}
        </div>
      )}
      {slide.kind === "section" && (
        <div className="slide-center">
          <p className="slide-num">{String(index + 1).padStart(2, "0")}</p>
          <h3 className="slide-title-xl">{slide.title}</h3>
        </div>
      )}
      {slide.kind === "quote" && (
        <div className="slide-center">
          <p className="slide-quote">“{slide.bullets[0] ?? slide.title}”</p>
          <p className="slide-sub">— {slide.bullets[1] ?? slide.title}</p>
        </div>
      )}
      {slide.kind === "content" && (
        <div className="slide-content">
          <h3 className="slide-title">{slide.title}</h3>
          <ul>{slide.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
        </div>
      )}
      <div className="slide-foot">
        <span>{cites.map((c) => (onCite ? <button key={c.label} type="button" onClick={() => onCite(c)}>{c.label}</button> : <span key={c.label}>{c.label}</span>))}</span>
        <span>{index + 1} / {total}</span>
      </div>
    </div>
  );
}

export function SlidesView({ title, slides, citations, onCite }: { title: string; slides: Slide[]; citations: Citation[]; onCite: (c: Citation) => void }) {
  const [i, setI] = useState(0);
  const [notes, setNotes] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const byLabel = new Map(citations.map((c) => [c.label.toUpperCase(), c]));
  const go = useCallback((n: number) => setI(Math.max(0, Math.min(slides.length - 1, n))), [slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight" || e.key === "PageDown") go(i + 1);
      if (e.key === "ArrowLeft" || e.key === "PageUp") go(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [i, go]);

  const exportPptx = async () => {
    setExporting(true);
    setError(null);
    try {
      const { default: PptxGenJS } = await import("pptxgenjs");
      const pptx = new PptxGenJS();
      pptx.layout = "LAYOUT_WIDE";
      pptx.title = title;
      const font = "Georgia";
      for (const s of slides) {
        const sl = pptx.addSlide();
        sl.background = { color: "0B0F17" };
        sl.addShape("rect", { x: 0, y: 7.2, w: 13.33, h: 0.3, fill: { color: "151B26" } });
        if (s.kind === "content") {
          sl.addText(s.title, { x: 0.7, y: 0.5, w: 12, h: 1, fontFace: font, fontSize: 32, color: "F5F1E8" });
          sl.addShape("line", { x: 0.7, y: 1.5, w: 1.4, h: 0, line: { color: "D9A955", width: 2 } });
          sl.addText(s.bullets.map((b) => ({ text: b, options: { bullet: { code: "25AA" }, breakLine: true } })), { x: 0.7, y: 1.8, w: 11.8, h: 5, fontSize: 20, color: "D7D1C2", paraSpaceAfter: 12, valign: "top" });
        } else if (s.kind === "quote") {
          sl.addText(`“${s.bullets[0] ?? s.title}”`, { x: 1.2, y: 1.8, w: 10.9, h: 3, fontFace: font, fontSize: 30, italic: true, color: "F5F1E8", align: "center", valign: "middle" });
          sl.addText(`— ${s.bullets[1] ?? ""}`, { x: 1.2, y: 5, w: 10.9, h: 0.6, fontSize: 16, color: "D9A955", align: "center" });
        } else {
          if (s.kind === "title") sl.addText("MARGINALIA", { x: 0.7, y: 2.1, w: 12, h: 0.4, fontSize: 12, color: "D9A955", charSpacing: 6, align: "center" });
          sl.addText(s.title, { x: 0.7, y: 2.6, w: 12, h: 1.6, fontFace: font, fontSize: 44, color: "F5F1E8", align: "center", valign: "middle" });
          if (s.kind === "title" && s.bullets[0]) sl.addText(s.bullets[0], { x: 1.5, y: 4.3, w: 10.3, h: 0.8, fontSize: 18, color: "B9BDC9", align: "center" });
        }
        if (s.notes) sl.addNotes(s.notes);
      }
      await pptx.writeFile({ fileName: `${title.replace(/[^\w\- ]+/g, "").trim() || "deck"}.pptx` });
    } catch (e) {
      setError(`PowerPoint export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const exportHtml = () => {
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const body = slides
      .map((s) => `<section class="${s.kind}"><h1>${esc(s.title)}</h1>${s.kind === "content" ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : s.bullets.map((b) => `<p>${esc(b)}</p>`).join("")}<aside>${esc(s.notes)}</aside></section>`)
      .join("");
    const html = `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{margin:0;background:#06080d;font-family:Georgia,serif}section{aspect-ratio:16/9;max-width:1100px;margin:24px auto;background:#0b0f17;color:#f5f1e8;padding:6% 7%;box-sizing:border-box;border-radius:12px;display:flex;flex-direction:column;justify-content:center}section.content{justify-content:flex-start}h1{font-weight:400;font-size:2.4em;margin:0 0 .6em}li,p{font:1.25em/1.6 system-ui;color:#d7d1c2}aside{display:none}@media print{section{page-break-after:always;margin:0;border-radius:0}}</style>${body}`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\- ]+/g, "").trim() || "deck"}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const s = slides[i];
  return (
    <div>
      <div ref={stage} className="slide-stage" tabIndex={0} aria-roledescription="slide" aria-label={`Slide ${i + 1} of ${slides.length}: ${s.title}`}>
        <SlideFace slide={s} index={i} total={slides.length} citations={byLabel} onCite={onCite} />
        <button type="button" className="slide-nav left" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous slide"><ChevronLeft size={20} /></button>
        <button type="button" className="slide-nav right" onClick={() => go(i + 1)} disabled={i === slides.length - 1} aria-label="Next slide"><ChevronRight size={20} /></button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="mr-auto font-mono text-xs text-paper-400">{i + 1} / {slides.length}</span>
        <button type="button" className={cn("btn h-8 px-2.5 text-xs", notes ? "btn-outline border-brass-400/60" : "btn-ghost")} onClick={() => setNotes((n) => !n)} aria-pressed={notes}><NotebookText size={13} /> Notes</button>
        <button type="button" className="btn btn-ghost h-8 px-2.5 text-xs" onClick={() => stage.current?.requestFullscreen?.()}><Expand size={13} /> Present</button>
        <button type="button" className="btn btn-ghost h-8 px-2.5 text-xs" onClick={exportHtml}><FileCode2 size={13} /> HTML</button>
        <button type="button" className="btn btn-primary h-8 px-2.5 text-xs" onClick={exportPptx} disabled={exporting}>{exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Export .pptx</button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-ember-400">{error}</p>}
      {notes && <p className="mt-2 rounded-xl border border-paper-50/10 bg-ink-900/60 p-3 text-sm leading-relaxed text-paper-200">{s.notes || "No speaker notes for this slide."}</p>}
      <div className="slide-thumbs" role="tablist" aria-label="Slides">
        {slides.map((sl, n) => (
          <button key={n} type="button" role="tab" aria-selected={n === i} aria-label={`Go to slide ${n + 1}`} onClick={() => go(n)} className={cn("slide-thumb", n === i && "is-active")}>
            <SlideFace slide={sl} index={n} total={slides.length} />
          </button>
        ))}
      </div>
    </div>
  );
}
