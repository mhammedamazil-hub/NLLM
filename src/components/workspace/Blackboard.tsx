"use client";

import { ChevronLeft, ChevronRight, Download, Hand, Loader2, Pause, PenLine, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import {
  HW_CHARS,
  drawLine,
  extractGlyphs,
  layoutLine,
  loadGlyphImages,
  templateDataUrl,
  wrapLine,
  type CropRect,
  type GlyphImages,
} from "@/lib/handwriting";
import { useWorkspace } from "@/lib/store";
import type { HandwritingFont, LessonStep } from "@/lib/types";
import { cn } from "@/lib/utils";

let measureCtx: CanvasRenderingContext2D | null = null;
function measurer() {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  return measureCtx!;
}

/** Paints a chalkboard background once per size (texture + smudges). */
function paintBoard(g: CanvasRenderingContext2D, w: number, h: number) {
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#1d2b25");
  grad.addColorStop(1, "#14201b");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 18; i++) {
    const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 160;
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, "rgba(255,255,255,0.035)");
    s.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = s;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < (w * h) / 900; i++) {
    g.fillStyle = `rgba(255,255,255,${rnd() * 0.04})`;
    g.fillRect(rnd() * w, rnd() * h, 1, 1);
  }
  g.strokeStyle = "rgba(0,0,0,0.35)";
  g.lineWidth = 10;
  g.strokeRect(5, 5, w - 10, h - 10);
}

export function Blackboard({
  artifactId,
  title,
  steps,
  onAsk,
}: {
  artifactId: string;
  title: string;
  steps: LessonStep[];
  onAsk: (question: string, after: number) => Promise<number | null>;
}) {
  // Live lessons start teaching immediately (step one as soon as it streams in).
  const [autoStart] = useState(() => useWorkspace.getState().autoplayId === artifactId);
  const consumeAutoplay = useWorkspace((s) => s.consumeAutoplay);
  const generating = useWorkspace((s) => !!s.liveTail[artifactId]);
  const answering = useWorkspace((s) => !!s.liveInsert[artifactId]);
  useEffect(() => { consumeAutoplay(artifactId); }, [artifactId, consumeAutoplay]);
  const font = useWorkspace((s) => s.handwriting);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [images, setImages] = useState<GlyphImages>(new Map());
  const [step, setStep] = useState(0);
  // Paused boards show the full step; Play animates the chalk from the start.
  const [chars, setChars] = useState(() => (autoStart ? 0 : 1e6));
  const [playing, setPlaying] = useState(autoStart);
  const [voice, setVoice] = useState(true);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const [setupOpen, setSetupOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const spoken = useRef(-1);
  const speechDone = useRef(true);

  useEffect(() => {
    let alive = true;
    void loadGlyphImages(font).then((m) => alive && setImages(m));
    return () => { alive = false; };
  }, [font]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setSize({ w, h: Math.max(260, Math.round(w * 0.56)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); }, []);

  // Lay out the current step's lines (word-wrapped) with the same metrics used to draw.
  const lines = useMemo(() => {
    const g = measurer();
    const S = Math.max(26, Math.min(74, size.w / 15));
    const maxW = size.w - S * 1.6;
    const cur = steps[step];
    const raw = step === 0 ? [title, ...(cur?.board ?? [])] : cur?.board ?? [];
    const wrapped = raw.flatMap((l, i) => wrapLine(g, l, i === 0 && step === 0 ? S * 1.15 : S, font, maxW).map((t) => ({ t, title: i === 0 && step === 0 })));
    return { S, items: wrapped.map((x) => ({ ...x, ...layoutLine(g, x.t, x.title ? S * 1.15 : S, font) })) };
  }, [steps, step, size.w, title, font]);
  const totalChars = lines.items.reduce((n, l) => n + l.placed.length, 0);

  const render = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== size.w * dpr) { c.width = size.w * dpr; c.height = size.h * dpr; }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintBoard(g, size.w, size.h);
    const { S, items } = lines;
    let y = S * 0.55, left = chars;
    for (const l of items) {
      const sz = l.title ? S * 1.15 : S;
      const n = Math.min(left, l.placed.length);
      drawLine(g, l.placed, n, S * 0.8, y, sz, font, images);
      if (l.title && n === l.placed.length) {
        g.strokeStyle = "rgba(240,200,120,0.75)";
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(S * 0.8, y + sz * 0.98);
        g.quadraticCurveTo(S * 0.8 + l.width / 2, y + sz * 1.06, S * 0.8 + l.width, y + sz * 0.96);
        g.stroke();
      }
      left -= l.placed.length;
      y += sz * 1.12;
      if (left <= 0) break;
    }
    g.fillStyle = "rgba(255,255,255,0.35)";
    g.font = "12px ui-sans-serif,system-ui";
    g.fillText(`${step + 1} / ${steps.length}`, size.w - 54, size.h - 16);
  }, [lines, chars, size, font, images, step, steps.length]);

  useEffect(render, [render]);

  // Writing animation + narration.
  useEffect(() => {
    if (!playing) return;
    const cur = steps[step];
    if (spoken.current !== step && cur) {
      spoken.current = step;
      if (voice && typeof speechSynthesis !== "undefined" && cur.say) {
        speechDone.current = false;
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(cur.say);
        u.rate = 1;
        u.onend = u.onerror = () => { speechDone.current = true; };
        speechSynthesis.speak(u);
      } else speechDone.current = true;
    } else if (!voice) speechDone.current = true;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setChars((c) => Math.min(totalChars, c + dt * 0.018));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, step, totalChars, voice, steps]);

  // Auto-advance once writing and narration are both done.
  useEffect(() => {
    if (!playing || chars < totalChars) return;
    const id = setInterval(() => {
      if (!speechDone.current) return;
      const st = useWorkspace.getState();
      const art = st.artifacts.find((a) => a.id === artifactId);
      const total = art && art.data.kind === "lesson" ? art.data.steps.length : steps.length;
      const ins = st.liveInsert[artifactId];
      // A streamed answer is still arriving right after this step: wait for it.
      if (ins && step + 1 >= ins.from + ins.count) return;
      if (step < total - 1) { clearInterval(id); setStep((s) => s + 1); setChars(0); }
      else if (!st.liveTail[artifactId] && !ins) { clearInterval(id); setPlaying(false); }
    }, 250);
    return () => clearInterval(id);
  }, [playing, chars, totalChars, step, steps.length, artifactId]);

  const go = (n: number) => {
    speechSynthesis?.cancel();
    spoken.current = -1;
    setStep(Math.max(0, Math.min(steps.length - 1, n)));
    setChars(playing ? 0 : 1e6);
  };

  const ask = async () => {
    if (!question.trim()) return;
    setBusy(true);
    setPlaying(false);
    speechSynthesis?.cancel();
    const at = await onAsk(question.trim(), step);
    setBusy(false);
    if (at !== null) {
      setQuestion("");
      setAsking(false);
      spoken.current = -1;
      setStep(at);
      setChars(0);
      setPlaying(true);
    }
  };

  const glyphCount = font ? Object.keys(font.glyphs).length : 0;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn btn-outline h-8 px-2.5 text-xs" onClick={() => setSetupOpen(true)}>
          <PenLine size={13} /> {font ? `Your handwriting · ${glyphCount}/${HW_CHARS.length}` : "Use my handwriting"}
        </button>
        <span className="text-[11px] text-paper-400">{font ? "Writing in your handwriting" : "Using chalk script — add your handwriting for a personal board"}</span>
      </div>
      <div ref={wrap} className="overflow-hidden rounded-2xl border border-paper-50/10 shadow-lift">
        <canvas ref={canvas} role="img" aria-label={`Blackboard: ${[title, ...(steps[step]?.board ?? [])].join(". ")}`} style={{ width: size.w, height: size.h, display: "block" }} />
      </div>
      <p className="mt-2 min-h-[2.5em] text-sm leading-relaxed text-paper-200" aria-live="polite">
        {steps[step]?.say ?? ((generating || answering) ? "The teacher is preparing the next step…" : "")}
      </p>
      {(generating || answering) && (
        <p className="flex items-center gap-1.5 text-[11px] text-paper-400" role="status"><span className="live-dot" aria-hidden /> {answering ? "Answering your question live" : "Teaching live — new steps appear as they're written"}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button type="button" className="icon-btn" onClick={() => go(step - 1)} aria-label="Previous step"><ChevronLeft size={18} /></button>
        {playing ? (
          <button type="button" className="send-button" onClick={() => { setPlaying(false); speechSynthesis?.cancel(); }} aria-label="Pause lesson"><Pause size={17} /></button>
        ) : (
          <button type="button" className="send-button" onClick={() => { if (chars >= totalChars && step === steps.length - 1) { go(0); } spoken.current = -1; setChars((c) => (c >= totalChars ? 0 : c)); setPlaying(true); }} aria-label="Play lesson"><Play size={17} className="ml-0.5" /></button>
        )}
        <button type="button" className="icon-btn" onClick={() => go(step + 1)} aria-label="Next step"><ChevronRight size={18} /></button>
        <button type="button" className="icon-btn" onClick={() => go(0)} aria-label="Restart lesson"><RotateCcw size={15} /></button>
        <button type="button" className="icon-btn" onClick={() => setVoice((v) => !v)} aria-label={voice ? "Mute teacher" : "Unmute teacher"} aria-pressed={voice}>
          {voice ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
        <button type="button" className="btn btn-outline ml-auto h-9 px-3 text-xs" onClick={() => { setAsking((a) => !a); setPlaying(false); speechSynthesis?.cancel(); }}>
          <Hand size={14} /> Raise hand
        </button>
      </div>
      {asking && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <input className="field" autoFocus value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask the teacher about this step…" aria-label="Question for the teacher" />
          <button type="submit" className="btn btn-primary" disabled={busy || !question.trim()}>{busy ? <Loader2 size={14} className="animate-spin" /> : "Ask"}</button>
        </form>
      )}
      {setupOpen && <HandwritingSetup onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

/* ---------- Handwriting setup ---------- */

function HandwritingSetup({ onClose }: { onClose: () => void }) {
  const save = useWorkspace((s) => s.saveHandwriting);
  const current = useWorkspace((s) => s.handwriting);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [result, setResult] = useState<{ font: HandwritingFont; missing: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const template = useMemo(() => (typeof document !== "undefined" ? templateDataUrl() : ""), []);

  const onFile = (f: File) => {
    setError(null);
    setResult(null);
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      setImg(im);
      const m = Math.round(Math.min(im.naturalWidth, im.naturalHeight) * 0.02);
      setCrop({ x: m, y: m, w: im.naturalWidth - 2 * m, h: im.naturalHeight - 2 * m });
    };
    im.onerror = () => setError("That file could not be read as an image.");
    im.src = url;
  };

  return (
    <Dialog open onClose={onClose} title="Your handwriting" size="lg" description="Write a–z and 1–9 once; the blackboard will write with your letters.">
      <ol className="space-y-4 text-sm text-paper-200">
        <li>
          <p className="font-medium text-paper-50">1 · Get the template</p>
          <p className="mt-1 text-paper-300">Print it (or copy the 7×5 grid on paper). Write one character per box in dark pen, sitting on the dashed baseline.</p>
          <a className="btn btn-outline mt-2 h-8 px-3 text-xs" href={template} download="marginalia-handwriting-template.png"><Download size={13} /> Download template</a>
        </li>
        <li>
          <p className="font-medium text-paper-50">2 · Photograph it straight-on, then drag the corners to the thick black border</p>
          <label className="btn btn-outline mt-2 h-8 cursor-pointer px-3 text-xs">
            Choose photo
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          {img && crop && <Cropper img={img} crop={crop} onChange={setCrop} />}
        </li>
        {img && crop && (
          <li>
            <p className="font-medium text-paper-50">3 · Extract and check</p>
            <button
              type="button"
              className="btn btn-primary mt-2 h-8 px-3 text-xs"
              onClick={() => {
                try {
                  const r = extractGlyphs(img, crop);
                  if (Object.keys(r.font.glyphs).length < 10) setError("Only a few characters were found. Check the crop covers the thick border and the writing is dark.");
                  else setError(null);
                  setResult(r);
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Extract letters
            </button>
          </li>
        )}
      </ol>
      {error && <p role="alert" className="mt-3 text-sm text-ember-400">{error}</p>}
      {result && (
        <div className="mt-4">
          <div className="grid grid-cols-7 gap-1.5 rounded-xl bg-[#18241f] p-3">
            {HW_CHARS.map((ch) => {
              const gl = result.font.glyphs[ch];
              return (
                <div key={ch} className={cn("relative grid aspect-square place-items-center rounded-md border", gl ? "border-white/10" : "border-ember-500/50")}>
                  <span className="absolute left-1 top-0.5 text-[9px] text-white/40">{ch}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {gl ? <img src={gl.src} alt={`Your ${ch}`} className="max-h-[70%] max-w-[70%]" /> : <span className="text-[10px] text-ember-400">missing</span>}
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-paper-400">
            {result.missing.length ? `Missing: ${result.missing.join(" ")} — those use the chalk script.` : "All 35 characters found."} Uppercase uses your lowercase letters enlarged.
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn btn-primary" onClick={async () => { await save(result.font); onClose(); }}>Use this handwriting</button>
          </div>
        </div>
      )}
      {current && !result && (
        <div className="mt-4 flex justify-end">
          <button type="button" className="btn btn-ghost text-ember-400" onClick={async () => { await save(null); onClose(); }}>Remove my handwriting</button>
        </div>
      )}
    </Dialog>
  );
}

function Cropper({ img, crop, onChange }: { img: HTMLImageElement; crop: CropRect; onChange: (c: CropRect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / img.naturalWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [img]);
  const move = (corner: "tl" | "br") => (e: React.PointerEvent) => {
    e.preventDefault();
    const el = box.current!;
    const r = el.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const x = Math.max(0, Math.min(img.naturalWidth, (ev.clientX - r.left) / scale));
      const y = Math.max(0, Math.min(img.naturalHeight, (ev.clientY - r.top) / scale));
      if (corner === "tl") onChange({ x: Math.min(x, crop.x + crop.w - 40), y: Math.min(y, crop.y + crop.h - 40), w: crop.x + crop.w - Math.min(x, crop.x + crop.w - 40), h: crop.y + crop.h - Math.min(y, crop.y + crop.h - 40) });
      else onChange({ ...crop, w: Math.max(40, x - crop.x), h: Math.max(40, y - crop.y) });
    };
    const up = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
  };
  return (
    <div ref={box} className="relative mt-3 max-w-xl touch-none select-none overflow-hidden rounded-lg">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img.src} alt="Your handwriting photo" className="block w-full" draggable={false} />
      <div className="absolute border-2 border-brass-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]" style={{ left: crop.x * scale, top: crop.y * scale, width: crop.w * scale, height: crop.h * scale }}>
        <button type="button" aria-label="Move top-left corner" onPointerDown={move("tl")} className="absolute -left-3 -top-3 h-6 w-6 rounded-full border-2 border-ink-950 bg-brass-400" />
        <button type="button" aria-label="Move bottom-right corner" onPointerDown={move("br")} className="absolute -bottom-3 -right-3 h-6 w-6 rounded-full border-2 border-ink-950 bg-brass-400" />
      </div>
    </div>
  );
}
