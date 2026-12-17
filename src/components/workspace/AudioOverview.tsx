"use client";

/**
 * Live two-host player.
 *
 * - Content streams in (JSON Lines) and the player speaks each line the moment
 *   it exists; at the end of what has arrived it WAITS while the store says the
 *   artifact is still live (liveTail) instead of finishing.
 * - Interrupt: speech stops instantly, your question is inserted, and the
 *   hosts' answer streams in right after it (liveInsert). Playback resumes at
 *   your question and speaks each answer line as soon as it arrives.
 * - Live voice: continuous speech recognition; when you start talking the
 *   hosts stop (barge-in), and your sentence is sent as a question.
 *
 * Reads segments via useWorkspace.getState() inside the speech loop so newly
 * streamed lines are visible immediately (no render lag).
 */
import { Download, Hand, Loader2, Mic, MicOff, Pause, Play, Radio, Send, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "@/components/ui/Markdown";
import { stripCitationsRust } from "@/lib/ai/rust-core";
import { useWorkspace } from "@/lib/store";
import type { AudioSegment, Citation } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Props {
  artifactId: string;
  citations: Citation[];
  onCite: (c: Citation) => void;
  title: string;
  debate?: boolean;
  onAsk?: (question: string, at: number) => Promise<number | null>;
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean } & ArrayLike<{ transcript: string }>> }) => void) | null;
  onspeechstart: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const RATES = [0.9, 1, 1.1, 1.25];
const speech = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);
const stripForSpeech = (t: string) => t.replace(/[*_`#>]/g, "").replace(/\[(.*?)\]\(.*?\)/g, "$1").trim();
const recognitionCtor = (): (new () => Recognition) | undefined => {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export function AudioOverview({ artifactId, citations, onCite, title, debate, onAsk }: Props) {
  const segments = useWorkspace((s) => {
    const a = s.artifacts.find((x) => x.id === artifactId);
    return a && a.data.kind === "audio" ? a.data.segments : EMPTY;
  });
  const generating = useWorkspace((s) => !!s.liveTail[artifactId]);
  const answering = useWorkspace((s) => !!s.liveInsert[artifactId]);
  const consumeAutoplay = useWorkspace((s) => s.consumeAutoplay);
  const synth = speech();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceA, setVoiceA] = useState("");
  const [voiceB, setVoiceB] = useState("");
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [index, setIndex] = useState(0);
  const [rate, setRate] = useState(1);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState("");
  const [liveVoice, setLiveVoice] = useState(false);
  const [heard, setHeard] = useState("");
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  const waitingRef = useRef(false);
  const rowRefs = useRef(new Map<number, HTMLDivElement>());
  const recog = useRef<Recognition | null>(null);
  const liveVoiceRef = useRef(false);

  const enVoices = useMemo(() => {
    const en = voices.filter((v) => v.lang.toLowerCase().startsWith("en")).sort((a, b) => Number(b.localService) - Number(a.localService));
    return en.length ? en : voices;
  }, [voices]);
  const effectiveA = voiceA || enVoices[0]?.voiceURI || "";
  const effectiveB = voiceB || enVoices.find((v) => v.voiceURI !== effectiveA)?.voiceURI || effectiveA;
  const voiceRef = useRef({ a: effectiveA, b: effectiveB, rate, list: enVoices });
  useEffect(() => { voiceRef.current = { a: effectiveA, b: effectiveB, rate, list: enVoices }; }, [effectiveA, effectiveB, rate, enVoices]);

  useEffect(() => {
    if (!synth) return;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener?.("voiceschanged", load);
    const session = runId;
    return () => {
      synth.removeEventListener?.("voiceschanged", load);
      session.current++;
      synth.cancel();
    };
  }, [synth]);

  useEffect(() => {
    rowRefs.current.get(index)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [index]);

  const setWait = (v: boolean) => {
    if (waitingRef.current !== v) { waitingRef.current = v; setWaiting(v); }
  };

  const speakRef = useRef<(start: number, run: number) => void | Promise<void>>(() => {});
  const speakFrom = useCallback(async (start: number, run: number) => {
    if (!synth || run !== runId.current) return;
    const st = useWorkspace.getState();
    const art = st.artifacts.find((a) => a.id === artifactId);
    const segs: AudioSegment[] = art && art.data.kind === "audio" ? art.data.segments : [];
    const ins = st.liveInsert[artifactId];
    const pendingAnswer = !!ins && start >= ins.from + ins.count;
    const pendingTail = !!st.liveTail[artifactId] && start >= segs.length;
    if (pendingAnswer || pendingTail) {
      setWait(true);
      setTimeout(() => speakRef.current(start, run), 110);
      return;
    }
    setWait(false);
    if (start >= segs.length) {
      setPlaying(false);
      setIndex(segs.length);
      return;
    }
    const seg = segs[start];
    setIndex(start);
    if (seg.speaker === "You") {
      speakRef.current(start + 1, run);
      return;
    }
    try {
      const { a, b, rate: r, list } = voiceRef.current;
      const cleanText = await stripCitationsRust(seg.text);
      if (run !== runId.current) return;
      const utter = new SpeechSynthesisUtterance(stripForSpeech(cleanText));
      utter.rate = r;
      const voice = list.find((v) => v.voiceURI === (seg.speaker === "A" ? a : b));
      if (voice) utter.voice = voice;
      utter.onend = () => {
        if (run !== runId.current) return;
        speakRef.current(start + 1, run);
      };
      utter.onerror = () => {
        if (run !== runId.current) return;
        setPlaying(false);
        setError("Your browser could not play this voice. Try another voice, or read the transcript below.");
      };
      synth.speak(utter);
    } catch {
      setPlaying(false);
      setError("Speech playback is unavailable for this voice. Choose another voice and try again.");
    }
  }, [synth, artifactId]);
  useEffect(() => { speakRef.current = speakFrom; }, [speakFrom]);

  const play = useCallback((start: number) => {
    if (!synth) return;
    setError(null);
    synth.cancel();
    const run = ++runId.current;
    setPlaying(true);
    // Chrome needs a tick after cancel() before speak() is honoured.
    setTimeout(() => speakFrom(start, run), 50);
  }, [synth, speakFrom]);

  const stopSpeech = useCallback(() => {
    runId.current++;
    synth?.cancel();
    setPlaying(false);
    setWait(false);
  }, [synth]);

  // Live start: the artifact was just created — begin speaking now, line one
  // plays the instant it arrives.
  const [autoStart] = useState(() => useWorkspace.getState().autoplayId === artifactId);
  useEffect(() => { consumeAutoplay(artifactId); }, [artifactId, consumeAutoplay]);
  useEffect(() => {
    if (!autoStart) return;
    const t = setTimeout(() => play(0), 0);
    return () => clearTimeout(t);
  }, [autoStart, play]);

  const ask = useCallback(async (q: string) => {
    if (!onAsk || !q.trim()) return;
    stopSpeech();
    const art = useWorkspace.getState().artifacts.find((a) => a.id === artifactId);
    const len = art && art.data.kind === "audio" ? art.data.segments.length : 0;
    const at = Math.min(index, len);
    const resume = await onAsk(q.trim(), at);
    if (resume !== null) {
      setQuestion("");
      setAsking(false);
      play(resume);
    }
  }, [onAsk, stopSpeech, artifactId, index, play]);
  const askRef = useRef(ask);
  useEffect(() => { askRef.current = ask; }, [ask]);

  // Live voice: barge-in + spoken questions.
  const Ctor = recognitionCtor();
  const startListening = useCallback(() => {
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    r.onspeechstart = () => { runId.current++; synth?.cancel(); setPlaying(false); };
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0].transcript.trim();
        if (res.isFinal && text.length > 2) { setHeard(""); void askRef.current(text); }
        else interim += text;
      }
      if (interim) setHeard(interim);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("Microphone permission was denied, so live voice is off. You can still type questions.");
        liveVoiceRef.current = false;
        setLiveVoice(false);
      }
    };
    r.onend = () => {
      // Browsers end recognition after silence; keep listening while enabled.
      if (liveVoiceRef.current) { try { r.start(); } catch { /* already started */ } }
    };
    recog.current = r;
    try { r.start(); } catch { /* already running */ }
  }, [Ctor, synth]);

  const toggleLiveVoice = () => {
    if (liveVoice) {
      liveVoiceRef.current = false;
      setLiveVoice(false);
      recog.current?.stop();
      setHeard("");
    } else {
      liveVoiceRef.current = true;
      setLiveVoice(true);
      startListening();
    }
  };
  useEffect(() => () => { liveVoiceRef.current = false; recog.current?.stop(); }, []);

  const words = segments.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  const seconds = Math.round((words / 150 / rate) * 60);
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const status = waiting
    ? answering ? "The hosts are answering you…" : "The hosts are speaking live…"
    : playing ? `Line ${Math.min(index + 1, segments.length)} of ${segments.length}${generating ? "+" : ""}`
    : index >= segments.length && segments.length ? "Finished" : index > 0 ? `Paused at line ${index + 1}` : `${segments.length} lines${generating ? " so far" : ""}`;

  const downloadScript = async () => {
    const lines = await Promise.all(segments.map(async (s) =>
      `**${s.speaker === "You" ? "You" : `Host ${s.speaker}`}:** ${await stripCitationsRust(s.text)}`,
    ));
    const md = `# ${title}\n\n${lines.join("\n\n")}\n`;
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\- ]+/g, "").trim() || "audio"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div>
      <div className="rounded-2xl border border-paper-50/12 bg-ink-900/60 p-4">
        <div className="flex items-center gap-3">
          {synth && (playing ? (
            <button type="button" className="send-button h-11! w-11!" onClick={stopSpeech} aria-label="Pause"><Pause size={18} /></button>
          ) : (
            <button type="button" className="send-button h-11! w-11!" onClick={() => play(index >= segments.length && !generating ? 0 : index)} aria-label={index >= segments.length && segments.length && !generating ? "Play again" : index > 0 ? "Resume" : "Play discussion"}>
              <Play size={18} className="ml-0.5" />
            </button>
          ))}
          <button type="button" className="icon-btn" onClick={() => { stopSpeech(); setIndex(0); }} aria-label="Stop"><Square size={15} /></button>
          <div className="min-w-0 flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-paper-50/10" role="progressbar" aria-valuenow={index} aria-valuemin={0} aria-valuemax={segments.length} aria-label="Playback progress">
              <div className="h-full rounded-full bg-brass-400 transition-all" style={{ width: `${segments.length ? (Math.min(index, segments.length) / segments.length) * 100 : 0}%` }} />
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-paper-400" role="status">
              {(generating || answering) && <span className="live-dot" aria-hidden />}
              {status} · ≈ {duration}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={downloadScript} aria-label="Download script"><Download size={16} /></button>
        </div>

        {onAsk && (
          <div className="mt-3 grid gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline flex-1 justify-center" onClick={() => { stopSpeech(); setAsking(true); }}>
                <Hand size={15} /> Interrupt &amp; ask the hosts{debate ? " (they keep their sides)" : ""}
              </button>
              {Ctor && (
                <button type="button" className={cn("btn btn-outline", liveVoice && "border-ember-500/60 text-ember-400")} onClick={toggleLiveVoice} aria-pressed={liveVoice} title="Talk over the hosts like a real conversation">
                  {liveVoice ? <MicOff size={15} /> : <Radio size={15} />} {liveVoice ? "Stop live voice" : "Live voice"}
                </button>
              )}
            </div>
            {liveVoice && (
              <p className="flex items-center gap-2 text-xs text-paper-300" role="status">
                <Mic size={13} className="text-ember-400" /> {heard ? <>Hearing: “{heard}”</> : "Listening — just start talking to interrupt. Headphones prevent the hosts' voices being picked up."}
              </p>
            )}
            {asking && (
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
                <input className="field" autoFocus value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask the hosts anything about this…" aria-label="Question for the hosts" />
                <button type="submit" className="btn btn-primary shrink-0" disabled={!question.trim()} aria-label="Ask hosts"><Send size={14} /></button>
                <button type="button" className="btn btn-ghost shrink-0 text-xs" onClick={() => setAsking(false)}>Cancel</button>
              </form>
            )}
            {answering && <p className="flex items-center gap-1.5 text-xs text-paper-400" role="status"><Loader2 size={12} className="animate-spin" /> Answering from your sources — they start speaking as soon as the first line is ready.</p>}
          </div>
        )}

        {synth && enVoices.length > 1 && (
          <details className="mt-3 text-[11px] text-paper-400">
            <summary className="cursor-pointer select-none">Voices &amp; speed</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <label className="block">Host A
                <select className="field mt-1" value={effectiveA} onChange={(e) => setVoiceA(e.target.value)}>
                  {enVoices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
                </select>
              </label>
              <label className="block">Host B
                <select className="field mt-1" value={effectiveB} onChange={(e) => setVoiceB(e.target.value)}>
                  {enVoices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
                </select>
              </label>
              <span className="block">Speed
                <span className="mt-1 flex gap-1">
                  {RATES.map((r) => (
                    <button key={r} type="button" onClick={() => setRate(r)} aria-pressed={rate === r} className={cn("flex-1 rounded-md border px-1 py-1.5 font-mono", rate === r ? "border-brass-400/60 text-brass-300" : "border-paper-50/12 text-paper-300")}>{r}×</button>
                  ))}
                </span>
              </span>
            </div>
          </details>
        )}
        {!synth && <p className="mt-2 text-xs text-brass-300" role="status">This browser has no speech voices; the live transcript below still updates as the hosts talk.</p>}
        {error && <p role="alert" className="mt-2 text-xs text-ember-400">{error}</p>}
      </div>

      <ol className="mt-3 space-y-2">
        {segments.map((s, i) => (
          <li key={i}>
            <div
              ref={(el) => { if (el) rowRefs.current.set(i, el); else rowRefs.current.delete(i); }}
              className={cn("rounded-xl border px-3 py-2.5 animate-fade-up", playing && i === index ? "border-brass-400/60 bg-brass-400/8" : s.speaker === "You" ? "border-paper-50/20 bg-paper-50/5" : "border-paper-50/8")}
            >
              <div className="flex items-center gap-2">
                <span className={cn("rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold", s.speaker === "A" ? "bg-brass-400/15 text-brass-300" : s.speaker === "B" ? "bg-tide-500/15 text-tide-300" : "bg-paper-50/15 text-paper-50")}>
                  {s.speaker === "You" ? "YOU ASKED" : s.speaker}
                </span>
                {s.speaker !== "You" && synth && (
                  <button type="button" onClick={() => play(i)} className="ml-auto text-[11px] text-paper-500 hover:text-paper-200" aria-label={`Play from line ${i + 1}`}>Play from here</button>
                )}
              </div>
              <Markdown className="mt-1 text-[14px]" content={s.text} citations={citations} onCitationClick={onCite} />
            </div>
          </li>
        ))}
        {(generating || answering) && (
          <li className="flex items-center gap-2 px-1 py-1 text-xs text-paper-400"><span className="live-dot" aria-hidden /> {answering ? "Hosts answering…" : "Hosts talking…"}</li>
        )}
      </ol>
    </div>
  );
}

const EMPTY: AudioSegment[] = [];
