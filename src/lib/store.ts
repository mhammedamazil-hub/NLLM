/**
 * Application state (zustand). Every mutation writes to IndexedDB first (or
 * optimistically with rollback for streaming), so a refresh never loses data.
 * Large source texts are cached in a module-level Map, not in React state.
 *
 * AI calls go through `resilientEvents()`: transient failures (rate limits,
 * 5xx) are retried with backoff before the first token, stop reasons reported
 * by the provider drive auto-continuation (chat) and tighter retries
 * (artifacts) instead of cryptic errors.
 */
"use client";

import { create } from "zustand";
import { getDb } from "./db";
import { buildChatPrompt } from "./ai/context";
import { buildArtifactPromptRust, buildChunksRust, normalizeTextRust, renderContextRust, selectChunksRust } from "./ai/rust-core";
import { ARTIFACT_SYSTEM_PROMPT, LIVE_INSTRUCTIONS, LIVE_KINDS, getSpec, jsonLines, parseAudioSegments, parseLessonSteps, toSegment, toStep } from "./ai/artifacts";
import { extractLabCode, labSystemPrompt } from "./lab";
import { describeError, requireProvider, streamEventsOf } from "./ai/registry";
import { AIError, type AIProvider, type ChatTurn, type FinishReason, type StreamOptions } from "./ai/types";
import {
  artifactsRepo,
  exportWorkspace,
  importWorkspace,
  messagesRepo,
  notebooksRepo,
  notesRepo,
  settingsRepo,
  sourcesRepo,
  spacesRepo,
  validateExport,
} from "./db";
import { parseFile, parseUrl, detectType } from "./parsers";
import { SAMPLE_NOTEBOOK } from "./sample";
import type {
  Artifact,
  ArtifactData,
  ArtifactKind,
  Message,
  Note,
  Notebook,
  Prefs,
  ProviderConfig,
  Source,
  SourceType,
  Skill,
  Space,
  SpaceTemplate,
  HandwritingFont,
  AiProfile,
  AiAssignments,
  AiTask,
} from "./types";
import { DEFAULT_PREFS } from "./types";
import { uid } from "./utils";

export type MobileTab = "sources" | "chat" | "studio" | "notes";
export type CenterTab = "chat" | "studio" | "notes";

export interface Toast {
  id: string;
  title: string;
  detail?: string;
  tone: "info" | "error" | "success";
}

export interface ArtifactFailure {
  kind: ArtifactKind;
  title: string;
  detail: string;
  /** First bytes of the raw model reply, if any — shown for inspection. */
  raw: string | null;
}

export interface SearchHit {
  notebookId: string;
  notebookTitle: string;
}

export interface SearchResults {
  notebooks: Notebook[];
  sources: Array<{ source: Source; notebookTitle: string; snippet: string | null }>;
  notes: Array<{ note: Note; notebookTitle: string }>;
  artifacts: Array<{ artifact: Artifact; notebookTitle: string }>;
}

const textCache = new Map<string, string>();

export async function getSourceText(sourceId: string): Promise<string> {
  const cached = textCache.get(sourceId);
  if (cached !== undefined) return cached;
  const text = await sourcesRepo.getText(sourceId);
  textCache.set(sourceId, text);
  return text;
}

async function loadTexts(sources: Source[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  await Promise.all(
    sources
      .filter((s) => s.status === "ready" && s.enabled)
      .map(async (s) => {
        map.set(s.id, await getSourceText(s.id));
      }),
  );
  return map;
}

/* ---------- resilient model calls ---------- */

function isTransient(err: unknown): boolean {
  if (!(err instanceof AIError)) return false;
  if (err.kind === "rate_limit" || err.kind === "network") return true;
  return err.kind === "unknown" && typeof err.status === "number" && err.status >= 500;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Stream events, retrying transient failures with backoff — but only before
 * the first text token. Once text is flowing we surface errors honestly
 * instead of silently restarting the answer.
 */
async function* resilientEvents(
  provider: AIProvider,
  config: ProviderConfig,
  turns: ChatTurn[],
  opts: StreamOptions,
): AsyncGenerator<{ type: "text"; text: string } | { type: "done"; reason: FinishReason; detail?: string }, void, void> {
  let attempt = 0;
  let gotText = false;
  for (;;) {
    try {
      for await (const ev of streamEventsOf(provider, config, turns, opts)) {
        if (ev.type === "text" && ev.text) gotText = true;
        yield ev;
      }
      return;
    } catch (err) {
      if (gotText || attempt >= 2 || !isTransient(err) || opts.signal?.aborted) throw err;
      attempt++;
      await sleep(900 * attempt);
    }
  }
}

export interface CollectedResult {
  text: string;
  reason: FinishReason;
  detail?: string;
}

async function collectAll(
  provider: AIProvider,
  config: ProviderConfig,
  turns: ChatTurn[],
  opts: StreamOptions,
): Promise<CollectedResult> {
  if (opts.json && provider.generate) {
    return { text: await provider.generate(config, turns, opts), reason: "STOP" };
  }
  let text = "";
  let reason: FinishReason = "STOP";
  let detail: string | undefined;
  for await (const ev of resilientEvents(provider, config, turns, opts)) {
    if (ev.type === "text") text += ev.text;
    else {
      reason = ev.reason;
      detail = ev.detail;
    }
  }
  return { text, reason, detail };
}

export const DEFAULT_SKILLS: Skill[] = [
  { id: "sk_explain", name: "explain", builtIn: true, description: "Patient tutor: intuition first, then precision.", instructions: "Explain like an excellent tutor. Start with the intuition and a concrete analogy, then give the precise definition from the sources, then one worked example. End with a single check-your-understanding question." },
  { id: "sk_socratic", name: "socratic", builtIn: true, description: "Guide me with questions instead of answers.", instructions: "Do not give the final answer directly. Guide the user Socratically with one or two focused questions at a time, building on what the sources say. Give hints that point to specific excerpts." },
  { id: "sk_exam", name: "exam", builtIn: true, description: "Exam-style questions with a marking scheme.", instructions: "Act as an examiner. Produce exam-style questions (mix of short answer and long answer) strictly from the sources, each with marks, a model answer and a marking scheme." },
  { id: "sk_critic", name: "critic", builtIn: true, description: "Challenge assumptions and evidence.", instructions: "Critically evaluate the sources: identify assumptions, weak or missing evidence, alternative interpretations and counterarguments. Be fair and specific, citing excerpts." },
  { id: "sk_eli5", name: "eli5", builtIn: true, description: "Explain like I'm five.", instructions: "Explain as if to a curious 10-year-old: very simple words, short sentences, vivid everyday comparisons. Stay faithful to the sources." },
  { id: "sk_cheatsheet", name: "cheatsheet", builtIn: true, description: "One-page cheat sheet with tables.", instructions: "Compress the relevant material into a dense one-page cheat sheet: key definitions table, formulas/rules, common mistakes, and a 5-line summary. Use Markdown tables." },
];

/** Split "/skill rest" into the skill and the remaining text. */
export function parseSkill(text: string, skills: Skill[]): { skill?: Skill; rest: string } {
  const m = text.match(/^\/([\w-]+)(?:\s+|$)/);
  if (!m) return { rest: text };
  const skill = skills.find((s) => s.name === m[1].toLowerCase());
  if (!skill) return { rest: text };
  return { skill, rest: text.slice(m[0].length).trim() };
}

const TASK_FOR: Record<ArtifactKind, AiTask> = {
  summary: "study", study_guide: "study", faq: "study", briefing: "study", outline: "study", flashcards: "study", quiz: "study",
  mindmap: "mindmap", audio_overview: "audio", audio_debate: "audio", slides: "slides", lesson: "lesson",
};

export const CONTINUE_PROMPT = "Continue exactly where you left off. Do not repeat anything you already wrote.";

interface WorkspaceState {
  ready: boolean;
  fatal: string | null;
  notebooks: Notebook[];
  activeNotebookId: string | null;
  sources: Source[];
  messages: Message[];
  notes: Note[];
  artifacts: Artifact[];
  provider: ProviderConfig | null;
  prefs: Prefs;

  // transient UI
  centerTab: CenterTab;
  mobileTab: MobileTab;
  settingsOpen: boolean;
  searchOpen: boolean;
  sidebarOpen: boolean;
  sourcesOpen: boolean;
  addSourceOpen: boolean;
  createOpen: boolean;
  viewer: { sourceId: string; chunkIndex?: number } | null;
  generating: boolean;
  streamingId: string | null;
  artifactJobs: Partial<Record<ArtifactKind, boolean>>;
  artifactError: ArtifactFailure | null;
  toasts: Toast[];
  activeNoteId: string | null;
  activeArtifactId: string | null;
  skills: Skill[];
  handwriting: HandwritingFont | null;
  spaces: Space[];
  activeSpaceId: string | null;
  spaceJobs: Record<string, boolean>;
  profiles: AiProfile[];
  assignments: AiAssignments;
  /** Artifacts whose content is still streaming in at the end. */
  liveTail: Record<string, boolean>;
  /** Answers being streamed into the middle of an artifact (interruptions). */
  liveInsert: Record<string, { from: number; count: number }>;
  /** Artifact that should start playing as soon as it opens. */
  autoplayId: string | null;

  init(): Promise<void>;
  toast(t: Omit<Toast, "id">): void;
  dismissToast(id: string): void;
  setCenterTab(t: CenterTab): void;
  setMobileTab(t: MobileTab): void;
  setSettingsOpen(v: boolean): void;
  setSearchOpen(v: boolean): void;
  setSidebarOpen(v: boolean): void;
  setSourcesOpen(v: boolean): void;
  setAddSourceOpen(v: boolean): void;
  setCreateOpen(v: boolean): void;
  clearArtifactError(): void;
  openViewer(sourceId: string, chunkIndex?: number): void;
  closeViewer(): void;
  deepLink(link: {
    notebookId: string;
    centerTab?: CenterTab;
    noteId?: string;
    artifactId?: string;
    sourceId?: string;
    chunkIndex?: number;
  }): Promise<void>;
  globalSearch(query: string): Promise<SearchResults>;

  createNotebook(input: { title: string; description?: string }): Promise<Notebook>;
  createSampleNotebook(): Promise<void>;
  updateNotebook(id: string, patch: Partial<Pick<Notebook, "title" | "description" | "hue">>): Promise<void>;
  deleteNotebook(id: string): Promise<void>;
  openNotebook(id: string | null): Promise<void>;

  addFiles(files: File[]): Promise<void>;
  addPastedText(name: string, text: string): Promise<void>;
  addUrl(url: string): Promise<void>;
  toggleSource(id: string, enabled: boolean): Promise<void>;
  removeSource(id: string): Promise<void>;
  retrySource(id: string): Promise<void>;

  sendMessage(text: string): Promise<void>;
  regenerateLast(): Promise<void>;
  stopGeneration(): void;
  deleteMessage(id: string): Promise<void>;
  clearChat(): Promise<void>;

  createNote(initial?: Partial<Pick<Note, "title" | "content" | "sourceIds">>): Promise<Note>;
  updateNote(id: string, patch: Partial<Pick<Note, "title" | "content" | "sourceIds">>): Promise<void>;
  deleteNote(id: string): Promise<void>;
  setActiveNote(id: string | null): void;

  generateArtifact(kind: ArtifactKind): Promise<void>;
  updateArtifact(id: string, patch: Partial<Pick<Artifact, "title" | "data">>): Promise<void>;
  deleteArtifact(id: string): Promise<void>;
  setActiveArtifact(id: string | null): void;

  saveSkill(skill: Skill): Promise<void>;
  deleteSkill(id: string): Promise<void>;
  restoreDefaultSkills(): Promise<void>;
  saveHandwriting(font: HandwritingFont | null): Promise<void>;
  createSpace(name: string, template: SpaceTemplate): Promise<Space>;
  renameSpace(id: string, name: string): Promise<void>;
  deleteSpace(id: string): Promise<void>;
  setActiveSpace(id: string | null): void;
  buildInSpace(id: string, instruction: string): Promise<void>;
  saveSpaceCode(id: string, code: string): Promise<void>;
  revertSpace(id: string): Promise<void>;
  logSpace(id: string, role: Space["log"][number]["role"], text: string): Promise<void>;
  askAudio(artifactId: string, question: string, at: number): Promise<number | null>;
  askTeacher(artifactId: string, question: string, after: number): Promise<number | null>;
  saveProfile(p: AiProfile): Promise<void>;
  deleteProfile(id: string): Promise<void>;
  setAssignment(task: AiTask, profileId: string | null): Promise<void>;
  consumeAutoplay(id: string): boolean;
  saveProvider(cfg: ProviderConfig): Promise<void>;
  clearProvider(): Promise<void>;
  updatePrefs(patch: Partial<Prefs>): Promise<void>;
  exportAll(): Promise<void>;
  importAll(file: File): Promise<void>;
}

let abortController: AbortController | null = null;
const pendingFiles = new Map<string, File>();

function snippetAround(text: string, idx: number, termLen: number): string {
  const start = Math.max(0, idx - 70);
  const end = Math.min(text.length, idx + termLen + 70);
  return (start > 0 ? "…" : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? "…" : "");
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const touchNotebook = async (id: string) => {
    const nb = get().notebooks.find((n) => n.id === id);
    if (!nb) return;
    const updated = { ...nb, updatedAt: Date.now() };
    await notebooksRepo.put(updated);
    set((s) => ({
      notebooks: [updated, ...s.notebooks.filter((n) => n.id !== id)],
    }));
  };

  const persistSource = async (source: Source) => {
    await sourcesRepo.put(source);
    set((s) => s.activeNotebookId !== source.notebookId ? {} : ({
      sources: s.sources.some((x) => x.id === source.id)
        ? s.sources.map((x) => (x.id === source.id ? source : x))
        : [...s.sources, source],
    }));
  };

  const processSource = async (source: Source, work: () => Promise<{ text: string; meta: Source["meta"] }>) => {
    try {
      const { text, meta } = await work();
      await sourcesRepo.putText(source.id, text);
      textCache.set(source.id, text);
      await persistSource({
        ...source,
        status: "ready",
        error: undefined,
        charCount: text.length,
        meta: { ...source.meta, ...meta },
      });
      pendingFiles.delete(source.id);
    } catch (err) {
      await persistSource({ ...source, status: "error", error: err instanceof Error ? err.message : String(err) });
    }
    void touchNotebook(source.notebookId);
  };

  /**
   * Pick the AI for a task: the profile assigned to it, else the default
   * provider (AI provider tab), else the first profile. The profile's role is
   * appended to the system prompt.
   */
  const resolveAi = (task: AiTask) => {
    const s = get();
    const pid = s.assignments[task];
    const profile = pid ? s.profiles.find((p) => p.id === pid) : undefined;
    const fallback = s.provider ?? s.profiles[0]?.config ?? null;
    const { provider, config } = requireProvider(profile ? profile.config : fallback);
    const named = profile ?? (!s.provider ? s.profiles[0] : undefined);
    return {
      provider,
      config,
      label: named ? `${named.name} · ${config.model}` : config.model,
      role: named?.role.trim() ? `\n\nYOUR ROLE — you are "${named.name}", configured by the user for this part of the app:\n${named.role.trim()}` : "",
    };
  };

  /** Mutate an artifact from the latest state (safe with concurrent streams). */
  const mutateArtifact = (id: string, local: { current: Artifact }, fn: (a: Artifact) => Artifact) => {
    const base = get().artifacts.find((a) => a.id === id) ?? local.current;
    const next = { ...fn(base), updatedAt: Date.now() };
    local.current = next;
    set((s) => ({ artifacts: s.artifacts.map((a) => (a.id === id ? next : a)) }));
    void artifactsRepo.put(next);
    return next;
  };

  const createSource = (notebookId: string, name: string, type: SourceType, meta: Source["meta"] = {}): Source => ({
    id: uid("src"),
    notebookId,
    name,
    type,
    status: "processing",
    charCount: 0,
    meta,
    enabled: true,
    createdAt: Date.now(),
  });

  return {
    ready: false,
    fatal: null,
    notebooks: [],
    activeNotebookId: null,
    sources: [],
    messages: [],
    notes: [],
    artifacts: [],
    provider: null,
    prefs: DEFAULT_PREFS,
    centerTab: "chat",
    mobileTab: "chat",
    settingsOpen: false,
    searchOpen: false,
    sidebarOpen: false,
    sourcesOpen: true,
    addSourceOpen: false,
    createOpen: false,
    viewer: null,
    generating: false,
    streamingId: null,
    artifactJobs: {},
    artifactError: null,
    toasts: [],
    activeNoteId: null,
    activeArtifactId: null,
    skills: DEFAULT_SKILLS,
    handwriting: null,
    spaces: [],
    activeSpaceId: null,
    spaceJobs: {},
    profiles: [],
    assignments: {},
    liveTail: {},
    liveInsert: {},
    autoplayId: null,

    async init() {
      if (get().ready) return;
      try {
        const [notebooks, provider, prefs] = await Promise.all([
          notebooksRepo.all(),
          settingsRepo.getProvider(),
          settingsRepo.getPrefs(),
        ]);
        const [skills, handwriting, profiles, assignments] = await Promise.all([
          settingsRepo.get<Skill[]>("skills"),
          settingsRepo.get<HandwritingFont>("handwriting"),
          settingsRepo.get<AiProfile[]>("aiProfiles"),
          settingsRepo.get<AiAssignments>("aiAssignments"),
        ]);
        set({ notebooks, provider, prefs, ready: true, skills: skills ?? DEFAULT_SKILLS, handwriting, profiles: profiles ?? [], assignments: assignments ?? {} });
        if (prefs.lastNotebookId && notebooks.some((n) => n.id === prefs.lastNotebookId)) {
          await get().openNotebook(prefs.lastNotebookId);
        }
      } catch (err) {
        set({ ready: true, fatal: err instanceof Error ? err.message : "Storage is unavailable." });
      }
    },

    toast(t) {
      const id = uid("t");
      set((s) => ({ toasts: [...s.toasts, { ...t, id }] }));
      setTimeout(() => get().dismissToast(id), t.tone === "error" ? 9000 : 4000);
    },
    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
    setCenterTab: (centerTab) => set({ centerTab }),
    setMobileTab: (mobileTab) => set({ mobileTab }),
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
    setSearchOpen: (searchOpen) => set({ searchOpen }),
    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    setSourcesOpen: (sourcesOpen) => set({ sourcesOpen }),
    setAddSourceOpen: (addSourceOpen) => set({ addSourceOpen }),
    setCreateOpen: (createOpen) => set({ createOpen }),
    clearArtifactError: () => set({ artifactError: null }),
    openViewer: (sourceId, chunkIndex) => set({ viewer: { sourceId, chunkIndex } }),
    closeViewer: () => set({ viewer: null }),

    async deepLink(link) {
      if (link.notebookId !== get().activeNotebookId) await get().openNotebook(link.notebookId);
      if (link.noteId) {
        set({ activeNoteId: link.noteId, activeArtifactId: null, centerTab: "notes", mobileTab: "notes" });
      } else if (link.artifactId) {
        set({ activeArtifactId: link.artifactId, activeNoteId: null, centerTab: "studio", mobileTab: "studio" });
      } else if (link.centerTab) {
        set({ centerTab: link.centerTab, mobileTab: link.centerTab === "notes" ? "notes" : link.centerTab });
      }
      if (link.sourceId) set({ viewer: { sourceId: link.sourceId, chunkIndex: link.chunkIndex } });
      set({ searchOpen: false, sidebarOpen: false });
    },

    async globalSearch(query) {
      const q = query.trim().toLowerCase();
      const empty: SearchResults = { notebooks: [], sources: [], notes: [], artifacts: [] };
      if (q.length < 2) return empty;
      const db = await getDb();
      const [nbs, srcs, allNotes, arts] = await Promise.all([
        db.getAll("notebooks"),
        db.getAll("sources"),
        db.getAll("notes"),
        db.getAll("artifacts"),
      ]);
      const nbById = new Map(nbs.map((n) => [n.id, n.title]));
      const titleOf = (id: string) => nbById.get(id) ?? "Notebook";
      const notebooks = nbs
        .filter((n) => n.title.toLowerCase().includes(q) || n.description.toLowerCase().includes(q))
        .slice(0, 6);
      const notes = allNotes
        .filter((n) => n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
        .slice(0, 8)
        .map((note) => ({ note, notebookTitle: titleOf(note.notebookId) }));
      const artifacts = arts
        .filter((a) => a.title.toLowerCase().includes(q))
        .slice(0, 8)
        .map((artifact) => ({ artifact, notebookTitle: titleOf(artifact.notebookId) }));
      const sources: SearchResults["sources"] = [];
      for (const source of srcs) {
        if (sources.length >= 10) break;
        if (source.name.toLowerCase().includes(q)) {
          sources.push({ source, notebookTitle: titleOf(source.notebookId), snippet: null });
          continue;
        }
        try {
          const text = await getSourceText(source.id);
          const idx = text.toLowerCase().indexOf(q);
          if (idx >= 0) sources.push({ source, notebookTitle: titleOf(source.notebookId), snippet: snippetAround(text, idx, q.length) });
        } catch {
          /* unreadable text: skip */
        }
      }
      return { notebooks, sources, notes, artifacts };
    },

    async createNotebook({ title, description = "" }) {
      const now = Date.now();
      const nb: Notebook = {
        id: uid("nb"),
        title: title.trim() || "Untitled notebook",
        description: description.trim(),
        hue: Math.floor(Math.random() * 360),
        createdAt: now,
        updatedAt: now,
      };
      await notebooksRepo.put(nb);
      set((s) => ({ notebooks: [nb, ...s.notebooks], createOpen: false }));
      await get().openNotebook(nb.id);
      return nb;
    },

    async createSampleNotebook() {
      const now = Date.now();
      const nb: Notebook = { ...SAMPLE_NOTEBOOK.notebook, id: uid("nb"), createdAt: now, updatedAt: now };
      await notebooksRepo.put(nb);
      for (const s of SAMPLE_NOTEBOOK.sources) {
        const src = createSource(nb.id, s.name, s.type);
        await sourcesRepo.putText(src.id, s.text);
        await sourcesRepo.put({ ...src, status: "ready", charCount: s.text.length });
      }
      const note: Note = {
        id: uid("note"),
        notebookId: nb.id,
        title: SAMPLE_NOTEBOOK.note.title,
        content: SAMPLE_NOTEBOOK.note.content,
        sourceIds: [],
        createdAt: now,
        updatedAt: now,
      };
      await notesRepo.put(note);
      set((s) => ({ notebooks: [nb, ...s.notebooks] }));
      await get().openNotebook(nb.id);
    },

    async updateNotebook(id, patch) {
      const nb = get().notebooks.find((n) => n.id === id);
      if (!nb) return;
      const updated = { ...nb, ...patch, updatedAt: Date.now() };
      await notebooksRepo.put(updated);
      set((s) => ({ notebooks: s.notebooks.map((n) => (n.id === id ? updated : n)) }));
    },

    async deleteNotebook(id) {
      await notebooksRepo.deleteCascade(id);
      get().sources.forEach((s) => textCache.delete(s.id));
      set((s) => ({ notebooks: s.notebooks.filter((n) => n.id !== id) }));
      if (get().activeNotebookId === id) await get().openNotebook(null);
    },

    async openNotebook(id) {
      if (get().generating) get().stopGeneration();
      if (!id) {
        set({
          activeNotebookId: null,
          sources: [],
          messages: [],
          notes: [],
          artifacts: [],
          viewer: null,
          activeNoteId: null,
          activeArtifactId: null,
          artifactError: null,
          spaces: [],
          activeSpaceId: null,
        });
        await get().updatePrefs({ lastNotebookId: null });
        return;
      }
      const [sources, messages, notes, artifacts, spaces] = await Promise.all([
        sourcesRepo.byNotebook(id),
        messagesRepo.byNotebook(id),
        notesRepo.byNotebook(id),
        artifactsRepo.byNotebook(id),
        spacesRepo.byNotebook(id),
      ]);
      // Sources that were mid-processing during a previous session can't resume.
      const fixed = sources.map((s) =>
        s.status === "processing" ? { ...s, status: "error" as const, error: "Processing was interrupted by a reload. Remove and re-add this source." } : s,
      );
      await Promise.all(fixed.filter((s, i) => s !== sources[i]).map((s) => sourcesRepo.put(s)));
      set({
        activeNotebookId: id,
        sources: fixed,
        messages,
        notes,
        artifacts,
        viewer: null,
        centerTab: "chat",
        mobileTab: "chat",
        activeNoteId: null,
        activeArtifactId: null,
        artifactError: null,
        spaces,
        activeSpaceId: null,
      });
      await get().updatePrefs({ lastNotebookId: id });
    },

    async addFiles(files) {
      const notebookId = get().activeNotebookId;
      if (!notebookId) return;
      for (const file of files) {
        const type = detectType(file);
        const source = createSource(notebookId, file.name, type ?? "txt", { mime: file.type, sizeBytes: file.size });
        pendingFiles.set(source.id, file);
        await persistSource(source);
        void processSource(source, () => parseFile(file));
      }
    },

    async addPastedText(name, text) {
      const notebookId = get().activeNotebookId;
      if (!notebookId) return;
      const clean = await normalizeTextRust(text);
      const source = createSource(notebookId, name.trim() || "Pasted text", "text");
      await persistSource(source);
      void processSource(source, async () => {
        if (!clean) throw new Error("The pasted text is empty.");
        return { text: clean, meta: {} };
      });
    },

    async addUrl(url) {
      const notebookId = get().activeNotebookId;
      if (!notebookId) return;
      let host = url;
      try {
        host = new URL(url).hostname + new URL(url).pathname.replace(/\/$/, "");
      } catch {
        /* keep raw */
      }
      const source = createSource(notebookId, host, "url", { url });
      await persistSource(source);
      void processSource(source, async () => {
        const parsed = await parseUrl(url, { allowReaderProxy: get().prefs.allowReaderProxy });
        if (parsed.meta.title) {
          // Carry the page title into the final record via the shared object.
          source.name = parsed.meta.title.slice(0, 120);
        }
        return { text: parsed.text, meta: parsed.meta };
      });
    },

    async toggleSource(id, enabled) {
      const s = get().sources.find((x) => x.id === id);
      if (s) await persistSource({ ...s, enabled });
    },

    async removeSource(id) {
      await sourcesRepo.delete(id);
      textCache.delete(id);
      pendingFiles.delete(id);
      set((s) => ({ sources: s.sources.filter((x) => x.id !== id), viewer: s.viewer?.sourceId === id ? null : s.viewer }));
    },

    async retrySource(id) {
      const s = get().sources.find((x) => x.id === id);
      if (!s) return;
      const retrying = { ...s, status: "processing" as const, error: undefined };
      await persistSource(retrying);
      if (s.type === "url" && s.meta.url) {
        const url = s.meta.url;
        void processSource(retrying, async () => {
          const parsed = await parseUrl(url, { allowReaderProxy: get().prefs.allowReaderProxy });
          return { text: parsed.text, meta: parsed.meta };
        });
      } else if (pendingFiles.has(id)) {
        const file = pendingFiles.get(id)!;
        void processSource(retrying, () => parseFile(file));
      } else {
        await persistSource({ ...s, status: "error", error: "The original file is no longer available. Remove and re-add it." });
      }
    },

    async sendMessage(text) {
      const state = get();
      const notebookId = state.activeNotebookId;
      const notebook = state.notebooks.find((n) => n.id === notebookId);
      if (!notebookId || !notebook || state.generating) return;
      const parsed = parseSkill(text.trim(), state.skills);
      const skill = parsed.skill;
      const question = parsed.rest || (skill ? `Apply the /${skill.name} skill to my sources.` : "");
      if (!question) return;

      const userMsg: Message = { id: uid("m"), notebookId, role: "user", content: question, citations: [], skill: skill?.name, createdAt: Date.now() };
      await messagesRepo.put(userMsg);
      const assistant: Message = {
        id: uid("m"),
        notebookId,
        role: "assistant",
        content: "",
        citations: [],
        createdAt: Date.now() + 1,
      };
      set((s) => ({ messages: [...s.messages, userMsg, assistant], generating: true, streamingId: assistant.id }));

      abortController = new AbortController();
      const signal = abortController.signal;
      let content = "";
      let flushScheduled = false;
      const flush = () => {
        flushScheduled = false;
        set((s) => ({ messages: s.messages.map((m) => (m.id === assistant.id ? { ...m, content } : m)) }));
      };

      try {
        const { provider, config, label, role } = resolveAi("chat");
        const prefs = state.prefs;
        const texts = await loadTexts(state.sources);
        const activeSources = state.sources.filter((s) => s.status === "ready" && s.enabled);
        const built = await buildChatPrompt({
          question,
          history: state.messages,
          sources: activeSources,
          texts,
          budget: prefs.contextChars,
          notebookTitle: notebook.title,
          notebookDescription: notebook.description,
        });
        assistant.citations = built.citations;
        assistant.model = label;
        if (role) built.turns[0] = { ...built.turns[0], content: built.turns[0].content + role };
        if (skill) {
          built.turns[0] = {
            ...built.turns[0],
            content: `${built.turns[0].content}\n\nACTIVE SKILL "/${skill.name}" — follow these instructions for this answer while keeping all citation rules:\n${skill.instructions}`,
          };
        }

        const onToken = (t: string) => {
          content += t;
          if (!flushScheduled) {
            flushScheduled = true;
            requestAnimationFrame(flush);
          }
        };

        let turns = built.turns;
        let continuations = 0;
        for (;;) {
          if (signal.aborted) throw new AIError("aborted", "Generation stopped.");
          let reason: FinishReason = "STOP";
          let detail: string | undefined;
          for await (const ev of resilientEvents(provider, config, turns, {
            temperature: prefs.temperature,
            maxOutputTokens: 8192,
            signal,
          })) {
            if (ev.type === "text") onToken(ev.text);
            else {
              reason = ev.reason;
              detail = ev.detail;
            }
          }
          if (reason === "MAX_TOKENS" && continuations < 2 && !signal.aborted) {
            // The answer was cut off by the output limit: ask the model to pick
            // up exactly where it stopped, in the same message.
            continuations++;
            turns = [...built.turns, { role: "assistant", content }, { role: "user", content: CONTINUE_PROMPT }];
            continue;
          }
          if (reason === "MAX_TOKENS" && content) assistant.error = "The response reached the output limit. The partial answer is saved; ask a follow-up to continue.";
          if (!content) {
            if (reason === "MAX_TOKENS")
              throw new AIError("unknown", "The model hit its output limit before producing any text. Try a narrower question or fewer sources.");
            if (reason === "OTHER" && detail)
              throw new AIError("unknown", `The model stopped unexpectedly (${detail}). Try again or rephrase.`);
          }
          break;
        }

        flush();
        const final = { ...assistant, content };
        await messagesRepo.put(final);
        set((s) => ({ messages: s.messages.map((m) => (m.id === assistant.id ? final : m)) }));
      } catch (err) {
        flush();
        const aborted = signal.aborted || (err instanceof AIError && err.kind === "aborted");
        const { title, detail } = describeError(err);
        const final: Message = {
          ...assistant,
          content,
          error: aborted ? (content ? undefined : "Stopped before any text arrived.") : `${title}: ${detail}`,
        };
        if (aborted && !content) {
          await messagesRepo.delete(assistant.id);
          set((s) => ({ messages: s.messages.filter((m) => m.id !== assistant.id) }));
        } else {
          await messagesRepo.put(final);
          set((s) => ({ messages: s.messages.map((m) => (m.id === assistant.id ? final : m)) }));
        }
        if (!aborted && err instanceof AIError && err.kind === "not_configured") set({ settingsOpen: true });
      } finally {
        abortController = null;
        set({ generating: false, streamingId: null });
        void touchNotebook(notebookId);
      }
    },

    async regenerateLast() {
      const msgs = get().messages;
      const lastUserIdx = [...msgs].map((m) => m.role).lastIndexOf("user");
      if (lastUserIdx < 0 || get().generating) return;
      const lastUser = msgs[lastUserIdx];
      const toRemove = msgs.slice(lastUserIdx);
      await Promise.all(toRemove.map((m) => messagesRepo.delete(m.id)));
      set({ messages: msgs.slice(0, lastUserIdx) });
      await get().sendMessage(lastUser.skill ? `/${lastUser.skill} ${lastUser.content}` : lastUser.content);
    },

    stopGeneration() {
      abortController?.abort();
    },

    async deleteMessage(id) {
      await messagesRepo.delete(id);
      set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
    },

    async clearChat() {
      const id = get().activeNotebookId;
      if (!id) return;
      if (get().generating) get().stopGeneration();
      await messagesRepo.clearNotebook(id);
      set({ messages: [] });
    },

    async createNote(initial = {}) {
      const notebookId = get().activeNotebookId;
      if (!notebookId) throw new Error("No notebook open");
      const now = Date.now();
      const note: Note = {
        id: uid("note"),
        notebookId,
        title: initial.title ?? "",
        content: initial.content ?? "",
        sourceIds: initial.sourceIds ?? [],
        createdAt: now,
        updatedAt: now,
      };
      await notesRepo.put(note);
      set((s) => ({
        notes: [note, ...s.notes],
        activeNoteId: note.id,
        activeArtifactId: null,
        centerTab: "notes",
        mobileTab: "notes",
      }));
      void touchNotebook(notebookId);
      return note;
    },

    async updateNote(id, patch) {
      const note = get().notes.find((n) => n.id === id);
      if (!note) return;
      const updated = { ...note, ...patch, updatedAt: Date.now() };
      set((s) => ({ notes: s.notes.map((n) => (n.id === id ? updated : n)) }));
      await notesRepo.put(updated);
    },

    async deleteNote(id) {
      await notesRepo.delete(id);
      set((s) => ({ notes: s.notes.filter((n) => n.id !== id), activeNoteId: s.activeNoteId === id ? null : s.activeNoteId }));
    },
    setActiveNote: (activeNoteId) =>
      set({ activeNoteId, activeArtifactId: activeNoteId ? null : get().activeArtifactId }),

    async generateArtifact(kind) {
      const state = get();
      const notebookId = state.activeNotebookId;
      const notebook = state.notebooks.find((n) => n.id === notebookId);
      if (!notebookId || !notebook || state.artifactJobs[kind]) return;
      const spec = getSpec(kind);
      set((s) => ({
        artifactJobs: { ...s.artifactJobs, [kind]: true },
        artifactError: s.artifactError?.kind === kind ? null : s.artifactError,
      }));
      let raw = "";
      try {
        const { provider, config, label, role } = resolveAi(TASK_FOR[kind]);
        const activeSources = state.sources.filter((s) => s.status === "ready" && s.enabled);
        if (!activeSources.length) throw new AIError("unknown", "Add at least one ready source before generating artifacts.");
        const texts = await loadTexts(activeSources);
        const chunks = await buildChunksRust(activeSources, texts);
        const selected = await selectChunksRust(chunks, `${notebook.title} ${notebook.description} ${spec.title}`, state.prefs.contextChars);
        const { citations, context } = await renderContextRust(selected, activeSources);
        const maxTokens = spec.json ? 8192 : 4096;
        const buildTurns = (tight: boolean): Promise<ChatTurn[]> => buildArtifactPromptRust(
          `${ARTIFACT_SYSTEM_PROMPT}${role}`,
          context,
          `Notebook: "${notebook.title}". ${LIVE_INSTRUCTIONS[kind] ?? spec.instruction}${
            tight ? " Keep it tight: fewer items and shorter text than usual — a previous attempt was cut off by the output limit." : ""
          }`,
        );

        const now0 = Date.now();
        const artTitle = `${spec.title} · ${new Date(now0).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;

        if (LIVE_KINDS.has(kind)) {
          // LIVE: open the artifact immediately and stream JSON Lines into it so
          // the first host line / board step plays while the rest generates.
          const lesson = kind === "lesson";
          const local = {
            current: {
              id: uid("art"), notebookId, kind, title: artTitle, model: label, citations, createdAt: now0, updatedAt: now0,
              data: lesson ? { kind: "lesson" as const, title: spec.title, steps: [] } : { kind: "audio" as const, segments: [] },
            } as Artifact,
          };
          const id = local.current.id;
          await artifactsRepo.put(local.current);
          set((s) => s.activeNotebookId !== notebookId ? {} : ({
            artifacts: [local.current, ...s.artifacts], activeArtifactId: id, activeNoteId: null, activeSpaceId: null,
            centerTab: "studio", mobileTab: "studio", liveTail: { ...s.liveTail, [id]: true }, autoplayId: id,
          }));
          let expect: "A" | "B" = "A";
          let items = 0;
          const parser = jsonLines((o) => {
            if (lesson) {
              if (typeof o.title === "string" && !o.board && !o.say) {
                mutateArtifact(id, local, (a) => (a.data.kind === "lesson" ? { ...a, data: { ...a.data, title: o.title as string } } : a));
                return;
              }
              const step = toStep(o);
              if (!step) return;
              items++;
              mutateArtifact(id, local, (a) => (a.data.kind === "lesson" ? { ...a, data: { ...a.data, steps: [...a.data.steps, step] } } : a));
            } else {
              const seg = toSegment(o, expect);
              if (!seg) return;
              expect = seg.speaker === "A" ? "B" : "A";
              items++;
              mutateArtifact(id, local, (a) => (a.data.kind === "audio" ? { ...a, data: { ...a.data, segments: [...a.data.segments, seg] } } : a));
            }
          });
          try {
            for await (const ev of resilientEvents(provider, config, await buildTurns(false), { maxOutputTokens: 8192, temperature: state.prefs.temperature })) {
              if (ev.type === "text") {
                raw += ev.text;
                parser.push(ev.text);
              }
            }
            parser.end();
            if (!items) {
              // The model ignored JSON Lines and sent one JSON document: accept it.
              if (lesson) {
                const parsed = parseLessonSteps(raw, 1);
                mutateArtifact(id, local, (a) => ({ ...a, data: { kind: "lesson", title: parsed.title, steps: parsed.steps } }));
              } else {
                const segs = parseAudioSegments(raw, 1);
                mutateArtifact(id, local, (a) => ({ ...a, data: { kind: "audio", segments: segs } }));
              }
            }
          } catch (err) {
            if (!items) {
              await artifactsRepo.delete(id);
              set((s) => ({ artifacts: s.artifacts.filter((a) => a.id !== id), activeArtifactId: s.activeArtifactId === id ? null : s.activeArtifactId }));
            } else {
              get().toast({ tone: "error", title: `${spec.title} stopped early`, detail: describeError(err).detail });
            }
            if (!items) throw err;
          } finally {
            set((s) => { const t = { ...s.liveTail }; delete t[id]; return { liveTail: t }; });
          }
          void touchNotebook(notebookId);
          return;
        }

        let data: ArtifactData | undefined;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const collected = await collectAll(provider, config, await buildTurns(attempt > 0), {
              json: spec.json, jsonSchema: spec.schema, maxOutputTokens: maxTokens,
              temperature: state.prefs.temperature,
            });
            raw = collected.text;
            if (collected.reason === "MAX_TOKENS") throw new AIError("truncated", "The model reached its output limit.");
            data = spec.parse(raw);
            break;
          } catch (err) {
            const retryable = !(err instanceof AIError) || err.kind === "truncated" || err.kind === "malformed";
            if (attempt === 0 && retryable) continue;
            throw err;
          }
        }
        if (!data) throw new AIError("malformed", "No complete artifact was returned. Try fewer sources or another model.");

        const now = Date.now();
        const artifact: Artifact = {
          id: uid("art"),
          notebookId,
          kind,
          title: `${spec.title} · ${new Date(now).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
          data,
          model: label,
          citations,
          createdAt: now,
          updatedAt: now,
        };
        await artifactsRepo.put(artifact);
        set((s) => s.activeNotebookId !== notebookId ? {} : ({
          artifacts: [artifact, ...s.artifacts],
          activeArtifactId: artifact.id,
          activeNoteId: null,
          activeSpaceId: null,
          centerTab: "studio",
          mobileTab: "studio",
        }));
        get().toast({ tone: "success", title: `${spec.title} ready` });
        void touchNotebook(notebookId);
      } catch (err) {
        const { title, detail } = describeError(err);
        set({
          artifactError: {
            kind,
            title: `${spec.title} failed — ${title}`,
            detail,
            raw: raw ? raw.slice(0, 6000) : null,
          },
        });
        if (err instanceof AIError && err.kind === "not_configured") set({ settingsOpen: true });
      } finally {
        set((s) => {
          const jobs = { ...s.artifactJobs };
          delete jobs[kind];
          return { artifactJobs: jobs };
        });
      }
    },

    async updateArtifact(id, patch) {
      const a = get().artifacts.find((x) => x.id === id);
      if (!a) return;
      const updated = { ...a, ...patch, updatedAt: Date.now() };
      set((s) => ({ artifacts: s.artifacts.map((x) => (x.id === id ? updated : x)) }));
      await artifactsRepo.put(updated);
    },

    async deleteArtifact(id) {
      await artifactsRepo.delete(id);
      set((s) => ({
        artifacts: s.artifacts.filter((x) => x.id !== id),
        activeArtifactId: s.activeArtifactId === id ? null : s.activeArtifactId,
      }));
    },
    setActiveArtifact: (activeArtifactId) =>
      set({ activeArtifactId, activeNoteId: activeArtifactId ? null : get().activeNoteId, activeSpaceId: activeArtifactId ? null : get().activeSpaceId }),

    async saveSkill(skill) {
      const clean = { ...skill, name: skill.name.toLowerCase().replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") };
      if (!clean.name) throw new Error("Skill name is required.");
      const skills = [...get().skills.filter((s) => s.id !== clean.id), clean].sort((a, b) => a.name.localeCompare(b.name));
      set({ skills });
      await settingsRepo.set("skills", skills);
    },
    async deleteSkill(id) {
      const skills = get().skills.filter((s) => s.id !== id);
      set({ skills });
      await settingsRepo.set("skills", skills);
    },
    async restoreDefaultSkills() {
      const custom = get().skills.filter((s) => !s.builtIn);
      const skills = [...DEFAULT_SKILLS, ...custom.filter((c) => !DEFAULT_SKILLS.some((d) => d.name === c.name))];
      set({ skills });
      await settingsRepo.set("skills", skills);
    },
    async saveHandwriting(font) {
      // Persist FIRST (35 PNG glyphs is a sizeable write), then reflect it in
      // the UI — so "saved" is never shown for data a reload could still lose.
      await settingsRepo.set("handwriting", font);
      set({ handwriting: font });
    },

    async createSpace(name, template) {
      const notebookId = get().activeNotebookId;
      if (!notebookId) throw new Error("No notebook open");
      const now = Date.now();
      const space: Space = {
        id: uid("sp"), notebookId, name: name.trim() || "Untitled space", template,
        versions: [], current: -1, log: [], createdAt: now, updatedAt: now,
      };
      await spacesRepo.put(space);
      set((s) => ({ spaces: [space, ...s.spaces], activeSpaceId: space.id, activeArtifactId: null, centerTab: "studio", mobileTab: "studio" }));
      return space;
    },
    async renameSpace(id, name) {
      const sp = get().spaces.find((x) => x.id === id);
      if (!sp || !name.trim()) return;
      const updated = { ...sp, name: name.trim(), updatedAt: Date.now() };
      set((s) => ({ spaces: s.spaces.map((x) => (x.id === id ? updated : x)) }));
      await spacesRepo.put(updated);
    },
    async deleteSpace(id) {
      await spacesRepo.delete(id);
      set((s) => ({ spaces: s.spaces.filter((x) => x.id !== id), activeSpaceId: s.activeSpaceId === id ? null : s.activeSpaceId }));
    },
    setActiveSpace: (activeSpaceId) => set({ activeSpaceId, activeArtifactId: activeSpaceId ? null : get().activeArtifactId }),
    async logSpace(id, role, text) {
      const sp = get().spaces.find((x) => x.id === id);
      if (!sp) return;
      const updated = { ...sp, log: [...sp.log, { role, text, at: Date.now() }].slice(-200), updatedAt: Date.now() };
      set((s) => ({ spaces: s.spaces.map((x) => (x.id === id ? updated : x)) }));
      await spacesRepo.put(updated);
    },
    async saveSpaceCode(id, code) {
      const sp = get().spaces.find((x) => x.id === id);
      if (!sp) return;
      const prev = sp.versions[sp.current];
      const versions = [...sp.versions, { code, bpy: prev?.bpy, prompt: "Manual edit", createdAt: Date.now() }];
      const updated = { ...sp, versions, current: versions.length - 1, log: [...sp.log, { role: "system" as const, text: `Saved manual edit as v${versions.length}`, at: Date.now() }], updatedAt: Date.now() };
      set((s) => ({ spaces: s.spaces.map((x) => (x.id === id ? updated : x)) }));
      await spacesRepo.put(updated);
    },
    async revertSpace(id) {
      const sp = get().spaces.find((x) => x.id === id);
      if (!sp || sp.current <= 0) { await get().logSpace(id, "system", "Nothing to undo."); return; }
      const updated = { ...sp, current: sp.current - 1, log: [...sp.log, { role: "system" as const, text: `Reverted to v${sp.current}`, at: Date.now() }], updatedAt: Date.now() };
      set((s) => ({ spaces: s.spaces.map((x) => (x.id === id ? updated : x)) }));
      await spacesRepo.put(updated);
    },
    async buildInSpace(id, instruction) {
      const state = get();
      const sp = state.spaces.find((x) => x.id === id);
      if (!sp || state.spaceJobs[id]) return;
      const parsed = parseSkill(instruction.trim(), state.skills);
      const task = parsed.rest || (parsed.skill ? `Apply /${parsed.skill.name}` : "");
      if (!task) return;
      await get().logSpace(id, "user", instruction.trim());
      set((s) => ({ spaceJobs: { ...s.spaceJobs, [id]: true } }));
      try {
        const { provider, config, role } = resolveAi("spaces");
        const activeSources = state.sources.filter((s) => s.status === "ready" && s.enabled);
        const texts = await loadTexts(activeSources);
        const chunks = await buildChunksRust(activeSources, texts);
        const selected = await selectChunksRust(chunks, task, Math.min(state.prefs.contextChars, 60_000));
        const context = activeSources.length
          ? (await renderContextRust(selected, activeSources)).context
          : "No sources attached.";
        const current = get().spaces.find((x) => x.id === id)!;
        const cur = current.versions[current.current];
        const lang = current.template === "python" ? "python" : "html";
        const turns: ChatTurn[] = [
          { role: "system", content: `${labSystemPrompt(current.template)}${role}${parsed.skill ? `\n\nACTIVE SKILL "/${parsed.skill.name}": ${parsed.skill.instructions}` : ""}\n\n${context}` },
          {
            role: "user",
            content: cur
              ? `Current program (v${current.current + 1}):\n\`\`\`${lang}\n${cur.code}\n\`\`\`${cur.bpy ? `\n\nCurrent bpy script:\n\`\`\`python\n${cur.bpy}\n\`\`\`` : ""}\n\nChange request: ${task}\nReturn the complete updated file(s).`
              : `Build: ${task}`,
          },
        ];
        const res = await collectAll(provider, config, turns, { maxOutputTokens: 24576, temperature: Math.min(state.prefs.temperature + 0.2, 0.9) });
        const out = extractLabCode(res.text, current.template);
        if (!out.code) {
          throw new AIError(
            out.truncated || res.reason === "MAX_TOKENS" ? "truncated" : "malformed",
            out.truncated || res.reason === "MAX_TOKENS"
              ? "The program was cut off by the model's output limit. Ask for a smaller version or split the request."
              : "The model did not return a runnable code block. Try rephrasing the request.",
          );
        }
        const latest = get().spaces.find((x) => x.id === id)!;
        const versions = [...latest.versions, { code: out.code, bpy: out.bpy ?? (current.template === "threejs" ? cur?.bpy : undefined), prompt: task, createdAt: Date.now() }];
        const note = `${out.notes ? out.notes + " " : ""}Built v${versions.length} (${(out.code.length / 1024).toFixed(1)} kB${out.bpy ? " + Blender script" : ""}).`;
        const updated: Space = { ...latest, versions, current: versions.length - 1, log: [...latest.log, { role: "ai", text: note, at: Date.now() }], updatedAt: Date.now() };
        set((s) => ({ spaces: s.spaces.map((x) => (x.id === id ? updated : x)) }));
        await spacesRepo.put(updated);
      } catch (err) {
        const { title, detail } = describeError(err);
        await get().logSpace(id, "error", `${title}: ${detail}`);
        if (err instanceof AIError && err.kind === "not_configured") set({ settingsOpen: true });
      } finally {
        set((s) => {
          const jobs = { ...s.spaceJobs };
          delete jobs[id];
          return { spaceJobs: jobs };
        });
      }
    },

    /**
     * Interrupt the hosts. Inserts the listener's question at `at` and returns
     * immediately; the hosts' answer streams in line by line right after it
     * (tracked in liveInsert) so the player starts speaking the first line as
     * soon as it arrives.
     */
    async askAudio(artifactId, question, at) {
      const state = get();
      const art = state.artifacts.find((a) => a.id === artifactId);
      if (!art || art.data.kind !== "audio") return null;
      let ai: ReturnType<typeof resolveAi>;
      try {
        ai = resolveAi("audio");
      } catch (err) {
        const { title, detail } = describeError(err);
        get().toast({ tone: "error", title, detail });
        set({ settingsOpen: true });
        return null;
      }
      const local = { current: art };
      const debate = art.kind === "audio_debate";
      const transcript = art.data.segments.slice(Math.max(0, at - 10), at)
        .map((sg) => `${sg.speaker === "You" ? "Listener" : "Host " + sg.speaker}: ${sg.text}`).join("\n");
      mutateArtifact(artifactId, local, (a) => a.data.kind === "audio"
        ? { ...a, data: { kind: "audio", segments: [...a.data.segments.slice(0, at), { speaker: "You", text: question }, ...a.data.segments.slice(at)] } }
        : a);
      set((s) => ({ liveInsert: { ...s.liveInsert, [artifactId]: { from: at + 1, count: 0 } } }));

      void (async () => {
        try {
          const activeSources = get().sources.filter((s) => s.status === "ready" && s.enabled);
          const texts = await loadTexts(activeSources);
          const selected = await selectChunksRust(await buildChunksRust(activeSources, texts), question, Math.min(state.prefs.contextChars, 60_000));
          const known = new Set(local.current.citations.map((c) => c.label));
          const rendered = await renderContextRust(selected, activeSources);
          const extra = rendered.citations.filter((c) => !known.has(c.label));
          if (extra.length) mutateArtifact(artifactId, local, (a) => ({ ...a, citations: [...a.citations, ...extra] }));
          const turns: ChatTurn[] = [
            { role: "system", content: `${ARTIFACT_SYSTEM_PROMPT}${ai.role}\n\n${rendered.context}` },
            { role: "user", content: `You are continuing a LIVE two-host ${debate ? "debate" : "discussion"}. Recent transcript:\n${transcript || "(start)"}\n\nThe listener just interrupted and asked: "${question}"\n\nReply with 2-4 short spoken turns alternating "A" and "B": address the listener directly, answer from the excerpts with citation labels like [S1-2]${debate ? ", each host keeping their debate position" : ""}, then hand back to the discussion. If the sources don't cover it, say so honestly. Keep the FIRST turn to one short sentence so it can be spoken immediately. Output format: JSON Lines — one JSON object per line, no array, no code fences: {"speaker":"A","text":"…"}` },
          ];
          let expect: "A" | "B" = "B";
          let raw = "";
          const insertSeg = (seg: { speaker: "A" | "B"; text: string }) => {
            const ins = get().liveInsert[artifactId] ?? { from: at + 1, count: 0 };
            mutateArtifact(artifactId, local, (a) => a.data.kind === "audio"
              ? { ...a, data: { kind: "audio", segments: [...a.data.segments.slice(0, ins.from + ins.count), seg, ...a.data.segments.slice(ins.from + ins.count)] } }
              : a);
            set((s) => ({ liveInsert: { ...s.liveInsert, [artifactId]: { from: ins.from, count: ins.count + 1 } } }));
          };
          const parser = jsonLines((o) => {
            const seg = toSegment(o, expect);
            if (!seg || seg.speaker === "You") return;
            expect = seg.speaker === "A" ? "B" : "A";
            insertSeg(seg as { speaker: "A" | "B"; text: string });
          });
          for await (const ev of resilientEvents(ai.provider, ai.config, turns, { maxOutputTokens: 2048, temperature: state.prefs.temperature })) {
            if (ev.type === "text") { raw += ev.text; parser.push(ev.text); }
          }
          if (!parser.end()) parseAudioSegments(raw, 1).forEach((sg) => sg.speaker !== "You" && insertSeg(sg as { speaker: "A" | "B"; text: string }));
        } catch (err) {
          const { title, detail } = describeError(err);
          get().toast({ tone: "error", title: `The hosts couldn't answer — ${title}`, detail });
        } finally {
          set((s) => { const l = { ...s.liveInsert }; delete l[artifactId]; return { liveInsert: l }; });
        }
      })();
      return at;
    },

    /** Raise hand: insert the question step, stream the teacher's answer steps after it. */
    async askTeacher(artifactId, question, after) {
      const state = get();
      const art = state.artifacts.find((a) => a.id === artifactId);
      if (!art || art.data.kind !== "lesson") return null;
      let ai: ReturnType<typeof resolveAi>;
      try {
        ai = resolveAi("lesson");
      } catch (err) {
        const { title, detail } = describeError(err);
        get().toast({ tone: "error", title, detail });
        set({ settingsOpen: true });
        return null;
      }
      const local = { current: art };
      const lessonTitle = art.data.title;
      const recent = art.data.steps.slice(Math.max(0, after - 3), after + 1).map((st) => `Board: ${st.board.join(" | ")}\nSaid: ${st.say}`).join("\n\n");
      mutateArtifact(artifactId, local, (a) => a.data.kind === "lesson"
        ? { ...a, data: { ...a.data, steps: [...a.data.steps.slice(0, after + 1), { board: [`Q: ${question}`.slice(0, 60)], say: "" }, ...a.data.steps.slice(after + 1)] } }
        : a);
      set((s) => ({ liveInsert: { ...s.liveInsert, [artifactId]: { from: after + 2, count: 0 } } }));

      void (async () => {
        try {
          const activeSources = get().sources.filter((s) => s.status === "ready" && s.enabled);
          const texts = await loadTexts(activeSources);
          const selected = await selectChunksRust(await buildChunksRust(activeSources, texts), question, Math.min(state.prefs.contextChars, 60_000));
          const rendered = await renderContextRust(selected, activeSources);
          const turns: ChatTurn[] = [
            { role: "system", content: `${ARTIFACT_SYSTEM_PROMPT}${ai.role}\n\n${rendered.context}` },
            { role: "user", content: `You are a teacher giving a LIVE blackboard lesson titled "${lessonTitle}". Recent board:\n${recent}\n\nA student raises their hand and asks: "${question}"\nAnswer in 1-2 board steps. "board" = 1-4 short lines (max 28 chars, plain letters/digits/basic punctuation); "say" = 1-3 spoken sentences grounded in the excerpts. Output format: JSON Lines — one JSON object per line, no array, no code fences: {"board":["…"],"say":"…"}` },
          ];
          let raw = "";
          const insertStep = (step: { board: string[]; say: string }) => {
            const ins = get().liveInsert[artifactId] ?? { from: after + 2, count: 0 };
            mutateArtifact(artifactId, local, (a) => a.data.kind === "lesson"
              ? { ...a, data: { ...a.data, steps: [...a.data.steps.slice(0, ins.from + ins.count), step, ...a.data.steps.slice(ins.from + ins.count)] } }
              : a);
            set((s) => ({ liveInsert: { ...s.liveInsert, [artifactId]: { from: ins.from, count: ins.count + 1 } } }));
          };
          const parser = jsonLines((o) => { const st = toStep(o); if (st) insertStep(st); });
          for await (const ev of resilientEvents(ai.provider, ai.config, turns, { maxOutputTokens: 2048, temperature: state.prefs.temperature })) {
            if (ev.type === "text") { raw += ev.text; parser.push(ev.text); }
          }
          if (!parser.end()) parseLessonSteps(raw, 1).steps.forEach(insertStep);
        } catch (err) {
          const { title, detail } = describeError(err);
          get().toast({ tone: "error", title: `Teacher couldn't answer — ${title}`, detail });
        } finally {
          set((s) => { const l = { ...s.liveInsert }; delete l[artifactId]; return { liveInsert: l }; });
        }
      })();
      return after + 1;
    },

    async saveProfile(p) {
      const profiles = [...get().profiles.filter((x) => x.id !== p.id), p];
      set({ profiles });
      await settingsRepo.set("aiProfiles", profiles);
    },
    async deleteProfile(id) {
      const profiles = get().profiles.filter((x) => x.id !== id);
      const assignments = Object.fromEntries(Object.entries(get().assignments).filter(([, v]) => v !== id)) as AiAssignments;
      set({ profiles, assignments });
      await settingsRepo.set("aiProfiles", profiles);
      await settingsRepo.set("aiAssignments", assignments);
    },
    async setAssignment(task, profileId) {
      const assignments = { ...get().assignments };
      if (profileId) assignments[task] = profileId;
      else delete assignments[task];
      set({ assignments });
      await settingsRepo.set("aiAssignments", assignments);
    },
    consumeAutoplay(id) {
      if (get().autoplayId !== id) return false;
      set({ autoplayId: null });
      return true;
    },

    async saveProvider(cfg) {
      await settingsRepo.setProvider(cfg);
      set({ provider: cfg });
    },
    async clearProvider() {
      await settingsRepo.setProvider(null);
      set({ provider: null });
    },
    async updatePrefs(patch) {
      const prefs = { ...get().prefs, ...patch };
      set({ prefs });
      await settingsRepo.setPrefs(prefs);
    },

    async exportAll() {
      const data = await exportWorkspace();
      const { downloadJson } = await import("./utils");
      downloadJson(`marginalia-export-${new Date().toISOString().slice(0, 10)}.json`, data);
    },

    async importAll(file) {
      try {
        const json: unknown = JSON.parse(await file.text());
        if (!validateExport(json)) throw new Error("This file is not a Marginalia export.");
        const res = await importWorkspace(json);
        const notebooks = await notebooksRepo.all();
        set({ notebooks });
        textCache.clear();
        if (get().activeNotebookId) await get().openNotebook(get().activeNotebookId);
        get().toast({ tone: "success", title: `Imported ${res.notebooks} notebook${res.notebooks === 1 ? "" : "s"}` });
      } catch (err) {
        get().toast({ tone: "error", title: "Import failed", detail: err instanceof Error ? err.message : String(err) });
      }
    },
  };
});

/** Convenience selectors */
export const selectActiveNotebook = (s: WorkspaceState) => s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
export const selectAiReady = (s: WorkspaceState) => (!!s.provider && !!s.provider.model) || s.profiles.length > 0;
