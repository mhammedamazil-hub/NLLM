/**
 * Shared domain types for Marginalia.
 * Everything here is persisted in IndexedDB (see src/lib/db.ts) unless noted.
 */

export type SourceType = "pdf" | "txt" | "md" | "text" | "url";
export type SourceStatus = "processing" | "ready" | "error";

export interface Notebook {
  id: string;
  title: string;
  description: string;
  /** Accent hue (0-360) used for the notebook's identity mark. */
  hue: number;
  /** True for the optional, clearly-labelled sample notebook. */
  sample?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Source {
  id: string;
  notebookId: string;
  name: string;
  type: SourceType;
  status: SourceStatus;
  error?: string;
  charCount: number;
  /** Extra metadata: page counts, original URL, mime type... */
  meta: { pages?: number; url?: string; mime?: string; sizeBytes?: number };
  /** Whether this source is included in AI context. */
  enabled: boolean;
  createdAt: number;
}

/** Large extracted text is stored separately so source lists stay cheap. */
export interface SourceText {
  sourceId: string;
  text: string;
}

export interface Citation {
  /** Label used in the prompt, e.g. "S2-4". */
  label: string;
  sourceId: string;
  sourceName: string;
  chunkIndex: number;
  /** Short excerpt of the chunk that was actually sent to the model. */
  quote: string;
}

export type MessageRole = "user" | "assistant";

export interface Message {
  id: string;
  notebookId: string;
  role: MessageRole;
  content: string;
  /** Citations that were available to this answer (sent as context). */
  citations: Citation[];
  error?: string;
  /** Model identifier used for assistant messages. */
  model?: string;
  /** Skill invoked with /name, if any. */
  skill?: string;
  createdAt: number;
}

export interface Note {
  id: string;
  notebookId: string;
  title: string;
  content: string;
  sourceIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type ArtifactKind =
  | "summary"
  | "study_guide"
  | "faq"
  | "briefing"
  | "outline"
  | "flashcards"
  | "quiz"
  | "mindmap"
  | "audio_overview"
  | "audio_debate"
  | "slides"
  | "lesson";

export interface Flashcard {
  front: string;
  back: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: number;
  explanation: string;
}

export interface MindMapNode {
  label: string;
  /** Excerpt labels (e.g. ["S1-2"]) supporting this node. Filtered against the real citations at render time. */
  cites?: string[];
  children?: MindMapNode[];
}

export interface AudioSegment {
  speaker: "A" | "B" | "You";
  text: string;
}

export type ArtifactData =
  | { kind: "markdown"; markdown: string }
  | { kind: "flashcards"; cards: Flashcard[] }
  | { kind: "quiz"; questions: QuizQuestion[] }
  | { kind: "mindmap"; root: MindMapNode }
  | { kind: "audio"; segments: AudioSegment[] }
  | { kind: "slides"; slides: Slide[] }
  | { kind: "lesson"; title: string; steps: LessonStep[] };

export interface Slide {
  kind: "title" | "section" | "content" | "quote";
  title: string;
  bullets: string[];
  notes: string;
  cites?: string[];
}

export interface LessonStep {
  /** Short lines the teacher writes on the board. */
  board: string[];
  /** What the teacher says while writing. */
  say: string;
}

/** Reusable instruction set invoked in chat/spaces with /name. */
export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  builtIn?: boolean;
  /** Where the skill was imported from (e.g. a GitHub SKILL.md URL). */
  source?: string;
}

/** The parts of the app a specific AI can be assigned to. */
export type AiTask = "chat" | "mindmap" | "audio" | "slides" | "lesson" | "spaces" | "study";

/** A named AI the user configured, with an optional role/persona. */
export interface AiProfile {
  id: string;
  name: string;
  role: string;
  config: ProviderConfig;
}

export type AiAssignments = Partial<Record<AiTask, string>>;

export type SpaceTemplate = "web" | "threejs" | "python" | "study";

export interface SpaceVersion {
  code: string;
  /** Blender bpy script (3D template only). */
  bpy?: string;
  prompt: string;
  createdAt: number;
}

export interface SpaceLog {
  role: "user" | "ai" | "error" | "system";
  text: string;
  at: number;
}

/** A user-created, renamable build space where the AI writes runnable code. */
export interface Space {
  id: string;
  notebookId: string;
  name: string;
  template: SpaceTemplate;
  versions: SpaceVersion[];
  current: number;
  log: SpaceLog[];
  createdAt: number;
  updatedAt: number;
}

/** One handwritten glyph; dimensions are relative to the template cell height. */
export interface Glyph {
  src: string;
  w: number;
  h: number;
  top: number;
}

export interface HandwritingFont {
  glyphs: Record<string, Glyph>;
  createdAt: number;
}

export interface Artifact {
  id: string;
  notebookId: string;
  kind: ArtifactKind;
  title: string;
  data: ArtifactData;
  model?: string;
  citations: Citation[];
  createdAt: number;
  updatedAt: number;
}

export interface ProviderConfig {
  providerId: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  savedAt: number;
}

export interface Prefs {
  lastNotebookId: string | null;
  /** Max characters of source context per request. */
  contextChars: number;
  temperature: number;
  /** Opt-in: fall back to a public reader proxy when a URL blocks CORS. */
  allowReaderProxy: boolean;
  /** Visual effects: "auto" respects WebGL support + reduced motion. */
  effects: "auto" | "off";
  glassScene?: "ink" | "amber";
}

export const DEFAULT_PREFS: Prefs = {
  lastNotebookId: null,
  contextChars: 120_000,
  temperature: 0.4,
  allowReaderProxy: false,
  effects: "auto",
  glassScene: "ink",
};

/** Shape of an exported workspace file. */
export interface WorkspaceExport {
  app: "marginalia";
  version: number;
  exportedAt: number;
  notebooks: Notebook[];
  sources: Source[];
  sourceTexts: SourceText[];
  messages: Message[];
  notes: Note[];
  artifacts: Artifact[];
  spaces?: Space[];
  prefs?: Prefs;
}
