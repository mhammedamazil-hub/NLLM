/**
 * Research artifact definitions: prompt + parser per kind.
 * Markdown artifacts are editable text; structured ones parse strict JSON
 * (with a repair pass for responses cut off by output limits).
 */
import type {
  ArtifactData,
  ArtifactKind,
  AudioSegment,
  Flashcard,
  LessonStep,
  Slide,
  MindMapNode,
  QuizQuestion,
} from "../types";
import { extractJson } from "../utils";

export interface ArtifactSpec {
  kind: ArtifactKind;
  title: string;
  blurb: string;
  json: boolean;
  instruction: string;
  schema?: Record<string, unknown>;
  parse: (raw: string) => ArtifactData;
}

function asMarkdown(raw: string): ArtifactData {
  return { kind: "markdown", markdown: raw.trim() };
}

function cleanStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

const CITE_RE = /^\[?(S\d+(?:-\d+)?)\]?$/i;

function cleanCites(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") continue;
    const m = item.trim().match(CITE_RE);
    if (m && !out.includes(m[1].toUpperCase())) out.push(m[1].toUpperCase());
  }
  return out.slice(0, 8);
}

function parseFlashcards(raw: string): ArtifactData {
  const json = extractJson<{ cards?: unknown } | unknown[]>(raw);
  const arr = Array.isArray(json) ? json : Array.isArray((json as { cards?: unknown })?.cards) ? (json as { cards: unknown[] }).cards : null;
  if (!arr) throw new Error("The model did not return a flashcard list (the reply was not valid JSON).");
  const cards: Flashcard[] = arr
    .filter((c) => c && typeof c === "object")
    .map((c) => {
      const o = c as Record<string, unknown>;
      return { front: cleanStr(o.front ?? o.question ?? o.term), back: cleanStr(o.back ?? o.answer ?? o.definition) };
    })
    .filter((c) => c.front && c.back);
  if (!cards.length) throw new Error("No valid flashcards were produced.");
  return { kind: "flashcards", cards };
}

function parseQuiz(raw: string): ArtifactData {
  const json = extractJson<{ questions?: unknown } | unknown[]>(raw);
  const arr = Array.isArray(json)
    ? json
    : Array.isArray((json as { questions?: unknown })?.questions)
      ? (json as { questions: unknown[] }).questions
      : null;
  if (!arr) throw new Error("The model did not return a question list (the reply was not valid JSON).");
  const questions: QuizQuestion[] = arr
    .filter((q) => q && typeof q === "object")
    .map((q) => {
      const o = q as Record<string, unknown>;
      const options = Array.isArray(o.options) ? o.options.map(cleanStr).filter(Boolean) : [];
      let answer = typeof o.answer === "number" ? o.answer : -1;
      if (typeof o.answer === "string") {
        const idx = options.findIndex((opt) => opt.toLowerCase() === String(o.answer).trim().toLowerCase());
        answer = idx >= 0 ? idx : /^[A-D]$/i.test(o.answer.trim()) ? o.answer.trim().toUpperCase().charCodeAt(0) - 65 : -1;
      }
      return { question: cleanStr(o.question), options, answer, explanation: cleanStr(o.explanation) };
    })
    .filter((q) => q.question && q.options.length >= 2 && q.answer >= 0 && q.answer < q.options.length);
  if (!questions.length) throw new Error("No valid quiz questions were produced.");
  return { kind: "quiz", questions };
}

function normalizeNode(v: unknown, depth = 0): MindMapNode | null {
  if (depth > 4 || !v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const label = cleanStr(o.label ?? o.title ?? o.name ?? o.topic);
  if (!label) return null;
  const kids = Array.isArray(o.children) ? o.children : Array.isArray(o.branches) ? o.branches : [];
  const children = kids.slice(0, 12).map((k) => normalizeNode(k, depth + 1)).filter((k): k is MindMapNode => !!k);
  const node: MindMapNode = { label };
  const cites = cleanCites(o.cites ?? o.citations ?? o.refs);
  if (cites.length) node.cites = cites;
  if (children.length) node.children = children;
  return node;
}

/**
 * Mind maps are requested as a FLAT node list ({id, parent, label, cites}).
 * A recursive schema explodes Gemini's constrained-decoding state space
 * ("too many states for serving"); a flat list does not. We rebuild the tree
 * here. Legacy nested {root:{children}} replies are still accepted.
 */
export function treeFromFlat(nodes: unknown[]): MindMapNode | null {
  type Raw = { id: string; parent: string; label: string; cites: string[] };
  const items: Raw[] = [];
  for (const n of nodes) {
    if (!n || typeof n !== "object") continue;
    const o = n as Record<string, unknown>;
    const id = cleanStr(String(o.id ?? ""));
    const label = cleanStr(o.label ?? o.title ?? o.name);
    if (!id || !label) continue;
    items.push({ id, parent: cleanStr(String(o.parent ?? o.parentId ?? "")), label, cites: cleanCites(o.cites ?? o.citations) });
  }
  if (!items.length) return null;
  const byId = new Map(items.map((i) => [i.id, i]));
  const rootItem = items.find((i) => !i.parent || !byId.has(i.parent) || i.parent === i.id) ?? items[0];
  const build = (item: Raw, depth: number, seen: Set<string>): MindMapNode => {
    seen.add(item.id);
    const node: MindMapNode = { label: item.label };
    if (item.cites.length) node.cites = item.cites;
    if (depth < 5) {
      const kids = items.filter((c) => c.parent === item.id && !seen.has(c.id)).slice(0, 12).map((c) => build(c, depth + 1, seen));
      if (kids.length) node.children = kids;
    }
    return node;
  };
  const seen = new Set<string>();
  const root = build(rootItem, 0, seen);
  // Orphans (unknown parent) attach to the root instead of being dropped.
  const orphans = items.filter((i) => !seen.has(i.id) && i !== rootItem && (!i.parent || !byId.has(i.parent)));
  if (orphans.length) root.children = [...(root.children ?? []), ...orphans.slice(0, 8).map((o) => build(o, 1, seen))];
  return root;
}

function parseMindMap(raw: string): ArtifactData {
  const json = extractJson<unknown>(raw);
  const flat = Array.isArray((json as { nodes?: unknown })?.nodes) ? (json as { nodes: unknown[] }).nodes : Array.isArray(json) ? (json as unknown[]) : null;
  const root = flat ? treeFromFlat(flat) : normalizeNode((json as { root?: unknown })?.root ?? json);
  if (!root) throw new Error("The model did not return a mind map (the reply was not valid JSON).");
  return { kind: "mindmap", root };
}

function normalizeSpeaker(v: unknown): "A" | "B" | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (/^(a|host ?a|speaker ?a|1|host ?1)$/.test(s)) return "A";
  if (/^(b|host ?b|speaker ?b|2|host ?2)$/.test(s)) return "B";
  return null;
}

/** Parse a two-host script. `min` is 3 for full overviews, 1 for interruption answers. */
export function parseAudioSegments(raw: string, min = 3): AudioSegment[] {
  const json = extractJson<{ segments?: unknown } | unknown[]>(raw);
  const arr = Array.isArray(json)
    ? json
    : Array.isArray((json as { segments?: unknown })?.segments)
      ? (json as { segments: unknown[] }).segments
      : null;
  if (!arr) throw new Error("The model did not return a discussion script (the reply was not valid JSON).");
  let expect: "A" | "B" = "A";
  const segments: AudioSegment[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const text = cleanStr(o.text ?? o.line ?? o.content);
    if (!text) continue;
    const speaker: "A" | "B" = normalizeSpeaker(o.speaker ?? o.host ?? o.voice) ?? expect;
    expect = speaker === "A" ? "B" : "A";
    segments.push({ speaker, text });
    if (segments.length >= 40) break;
  }
  if (segments.length < min) throw new Error("The discussion script was too short to use.");
  return segments;
}

function parseAudio(raw: string): ArtifactData {
  return { kind: "audio", segments: parseAudioSegments(raw, 3) };
}

function parseSlides(raw: string): ArtifactData {
  const json = extractJson<{ slides?: unknown } | unknown[]>(raw);
  const arr = Array.isArray(json) ? json : Array.isArray((json as { slides?: unknown })?.slides) ? (json as { slides: unknown[] }).slides : null;
  if (!arr) throw new Error("The model did not return a slide list (the reply was not valid JSON).");
  const kinds = ["title", "section", "content", "quote"] as const;
  const slides: Slide[] = arr
    .filter((x) => x && typeof x === "object")
    .map((x) => {
      const o = x as Record<string, unknown>;
      const kind = kinds.find((k) => k === o.kind) ?? "content";
      const bullets = Array.isArray(o.bullets) ? o.bullets.map(cleanStr).filter(Boolean).slice(0, 7) : [];
      return { kind, title: cleanStr(o.title), bullets, notes: cleanStr(o.notes), cites: cleanCites(o.cites) };
    })
    .filter((x) => x.title || x.bullets.length)
    .slice(0, 20);
  if (slides.length < 2) throw new Error("The deck was too short to use.");
  return { kind: "slides", slides };
}

/** Parse lesson steps. `min` is 2 for full lessons, 1 for follow-up answers. */
export function parseLessonSteps(raw: string, min = 2): { title: string; steps: LessonStep[] } {
  const json = extractJson<{ title?: unknown; steps?: unknown }>(raw);
  const arr = Array.isArray(json?.steps) ? (json!.steps as unknown[]) : null;
  if (!arr) throw new Error("The model did not return lesson steps (the reply was not valid JSON).");
  const steps: LessonStep[] = arr
    .filter((x) => x && typeof x === "object")
    .map((x) => {
      const o = x as Record<string, unknown>;
      const board = Array.isArray(o.board) ? o.board.map(cleanStr).filter(Boolean).slice(0, 6) : [];
      return { board, say: cleanStr(o.say) };
    })
    .filter((x) => x.board.length || x.say)
    .slice(0, 16);
  if (steps.length < min) throw new Error("The lesson was too short to use.");
  return { title: cleanStr(json?.title) || "Lesson", steps };
}

function parseLesson(raw: string): ArtifactData {
  const { title, steps } = parseLessonSteps(raw, 2);
  return { kind: "lesson", title, steps };
}

export const ARTIFACT_SPECS: ArtifactSpec[] = [
  {
    kind: "summary",
    title: "Summary",
    blurb: "A faithful, cited overview of everything in the notebook.",
    json: false,
    instruction:
      "Write a well-structured summary of the sources in Markdown. Start with a 2-3 sentence overview, then the key points as sections with headings. Cite excerpt labels like [S1-2] after claims. End with 'Open questions' listing gaps.",
    parse: asMarkdown,
  },
  {
    kind: "study_guide",
    title: "Study guide",
    blurb: "Key concepts, definitions, review questions and essay prompts.",
    json: false,
    instruction:
      "Create a study guide in Markdown with these sections: 'Key concepts' (term — definition, cited), 'Important details', 'Short-answer review questions' (8-10, each followed by a concise answer in italics), and 'Essay prompts' (3). Cite excerpt labels like [S1-2].",
    parse: asMarkdown,
  },
  {
    kind: "faq",
    title: "FAQ",
    blurb: "The questions a newcomer would ask, answered from the sources.",
    json: false,
    instruction:
      "Write 8-12 frequently asked questions a newcomer would have about this material. Format each as '### Q: …' followed by a concise grounded answer with citations like [S1-2].",
    parse: asMarkdown,
  },
  {
    kind: "briefing",
    title: "Briefing doc",
    blurb: "Executive briefing: themes, evidence, implications.",
    json: false,
    instruction:
      "Write an executive briefing document in Markdown: 'Purpose', 'Main themes' (each with supporting evidence and quotes), 'Key facts & figures' (table if possible), 'Implications', 'Recommended next steps'. Cite excerpt labels like [S1-2].",
    parse: asMarkdown,
  },
  {
    kind: "outline",
    title: "Outline",
    blurb: "A hierarchical outline of the material's structure.",
    json: false,
    instruction:
      "Produce a hierarchical outline of the material as nested Markdown bullet points (max 3 levels). Keep bullets short and factual. Cite excerpt labels like [S1-2] on leaf bullets.",
    parse: asMarkdown,
  },
  {
    kind: "flashcards",
    title: "Flashcards",
    blurb: "Flip cards for active recall.",
    json: true,
    instruction:
      'Create 12-20 flashcards covering the most important facts and concepts. Respond with ONLY JSON of the form {"cards":[{"front":"question or term","back":"concise answer"}]} and nothing else. Do not include citation labels inside the JSON.',
    parse: parseFlashcards,
  },
  {
    kind: "quiz",
    title: "Quiz",
    blurb: "Multiple-choice questions with explanations.",
    json: true,
    instruction:
      'Create 8-10 multiple-choice questions. Respond with ONLY JSON: {"questions":[{"question":"…","options":["A","B","C","D"],"answer":0,"explanation":"why, referencing the source"}]} where "answer" is the 0-based index of the correct option. Plausible distractors, varied difficulty.',
    parse: parseQuiz,
  },
  {
    kind: "mindmap",
    title: "Mind map",
    blurb: "Concept tree of topics with source references.",
    json: true,
    instruction:
      'Build a mind map of the material as a FLAT list of nodes. Respond with ONLY JSON: {"nodes":[{"id":"1","parent":"","label":"central topic","cites":[]},{"id":"2","parent":"1","label":"branch","cites":["S1-2"]},{"id":"3","parent":"2","label":"leaf","cites":["S2-1"]}]}. Exactly one root node with parent "". 4-7 main branches under the root, 2-5 children each, max depth 3. Labels under 8 words. Every node MUST carry "cites": excerpt labels from SOURCE EXCERPTS that support it (only labels that really appear there; empty array if none).',
    parse: parseMindMap,
  },
  {
    kind: "audio_overview",
    title: "Audio overview",
    blurb: "A two-host discussion you can listen to in the app.",
    json: true,
    instruction:
      'Write a natural two-host discussion of the material, 10-14 turns alternating speaker "A" and "B". Host A asks pointed questions; Host B answers with specifics, numbers and short verbatim quotes from the excerpts. No generic podcast filler (no welcomes, no "great question"); start with substance and end with open questions. You MAY end sentences with citation labels like [S1-2] (shown as references, never read aloud). Respond with ONLY JSON: {"segments":[{"speaker":"A","text":"…"}]} and nothing else.',
    parse: parseAudio,
  },
  {
    kind: "audio_debate",
    title: "Audio debate",
    blurb: "Two hosts argue opposing readings — interrupt to ask.",
    json: true,
    instruction:
      'Write a lively but rigorous two-host DEBATE about the material, 10-14 turns alternating speaker "A" and "B". Host A defends one reading, claim or approach found in the sources; Host B challenges it with counter-evidence, limitations or an alternative reading from the sources. Every factual claim must come from the excerpts; cite labels like [S1-2] (shown as references, never read aloud). No filler, no welcomes. End with where they agree and what remains open. Respond with ONLY JSON: {"segments":[{"speaker":"A","text":"…"}]} and nothing else.',
    parse: parseAudio,
  },
  {
    kind: "slides",
    title: "Slides",
    blurb: "A presentation deck you can view and export to PowerPoint.",
    json: true,
    instruction:
      'Build a presentation deck of 8-12 slides from the material. Slide kinds: "title" (first slide: title + one-line subtitle as the only bullet), "section" (divider: title only), "content" (title + 3-5 concise bullets under 14 words each), "quote" (bullets[0] = a short verbatim quote from the sources, bullets[1] = its source name). Speaker "notes" must be 2-4 sentences expanding the slide. Put the excerpt labels supporting each slide in "cites" (only labels that appear in SOURCE EXCERPTS). Respond with ONLY JSON: {"slides":[{"kind":"content","title":"…","bullets":["…"],"notes":"…","cites":["S1-2"]}]}.',
    parse: parseSlides,
  },
  {
    kind: "lesson",
    title: "Blackboard lesson",
    blurb: "A teacher writes on a blackboard — in your handwriting.",
    json: true,
    instruction:
      'Teach the material as a blackboard lesson in 6-10 steps. Each step has "board": 1-4 SHORT lines the teacher writes (max 28 characters per line: keywords, formulas, arrows like ->, numbered points; plain letters, digits and basic punctuation only, no markdown) and "say": 1-3 spoken sentences explaining what was written, grounded in the sources. Build understanding step by step and finish with a recap step. Respond with ONLY JSON: {"title":"…","steps":[{"board":["…"],"say":"…"}]}.',
    parse: parseLesson,
  },
];

// JSON schemas are deliberately SIMPLE. Gemini compiles them into a decoding
// grammar; recursion, nested array length limits (maxItems/minItems) and
// numeric bounds multiply its states until the API rejects the schema
// ("too many states for serving"). Counts and ranges are therefore stated in
// the prompt and enforced by our parsers instead.
const str = { type: "string" };
const strList = { type: "array", items: str };
const obj = (props: Record<string, unknown>) => ({ type: "object", required: Object.keys(props), properties: props });
const list = (item: Record<string, unknown>) => ({ type: "array", items: item });
const segments = obj({ segments: list(obj({ speaker: { type: "string", enum: ["A", "B"] }, text: str })) });
export const schemas: Partial<Record<ArtifactKind, Record<string, unknown>>> = {
  mindmap: obj({ nodes: list(obj({ id: str, parent: str, label: str, cites: strList })) }),
  audio_overview: segments,
  audio_debate: segments,
  slides: obj({ slides: list(obj({ kind: { type: "string", enum: ["title", "section", "content", "quote"] }, title: str, bullets: strList, notes: str, cites: strList })) }),
  lesson: obj({ title: str, steps: list(obj({ board: strList, say: str })) }),
  flashcards: obj({ cards: list(obj({ front: str, back: str })) }),
  quiz: obj({ questions: list(obj({ question: str, options: strList, answer: { type: "integer" }, explanation: str })) }),
};
for (const spec of ARTIFACT_SPECS) spec.schema = schemas[spec.kind];

/**
 * Live formats: these artifacts stream as JSON Lines (one object per line) so
 * the first line can be spoken/written while the rest is still generating.
 */
const LINES = "Output format: JSON Lines — exactly ONE complete JSON object per line, newline-separated. No array, no code fences, no other text. Begin with the first line immediately.";
export const LIVE_INSTRUCTIONS: Partial<Record<ArtifactKind, string>> = {
  audio_overview: `Write a natural two-host discussion of the material, 10-14 turns alternating speaker "A" and "B". Host A asks pointed questions; Host B answers with specifics, numbers and short verbatim quotes from the excerpts. No filler (no welcomes, no "great question"); start with substance and end with open questions. Keep each turn to 1-3 spoken sentences. You MAY end sentences with citation labels like [S1-2] (shown, never read aloud). ${LINES} Each line: {"speaker":"A","text":"…"}`,
  audio_debate: `Write a lively but rigorous two-host DEBATE, 10-14 turns alternating speaker "A" and "B". Host A defends one reading, claim or approach found in the sources; Host B challenges it with counter-evidence, limitations or an alternative reading from the sources. Every factual claim comes from the excerpts; cite labels like [S1-2] (shown, never read aloud). Keep each turn to 1-3 spoken sentences. End with where they agree and what remains open. ${LINES} Each line: {"speaker":"A","text":"…"}`,
  lesson: `Teach the material as a blackboard lesson in 6-10 steps. "board": 1-4 SHORT lines the teacher writes (max 28 characters each: keywords, formulas, arrows like ->, numbered points; plain letters, digits and basic punctuation, no markdown). "say": 1-3 spoken sentences explaining what was written, grounded in the sources. Build understanding step by step and finish with a recap. ${LINES} The FIRST line is {"title":"…"}; every following line is {"board":["…"],"say":"…"}`,
};
export const LIVE_KINDS = new Set<ArtifactKind>(["audio_overview", "audio_debate", "lesson"]);

/** Incremental JSON-Lines parser tolerant of fences, bullets and array brackets. */
export function jsonLines(onItem: (o: Record<string, unknown>) => void) {
  let buf = "";
  let count = 0;
  const handle = (line: string) => {
    let t = line.trim().replace(/^```(?:jsonl?|ndjson)?/i, "").replace(/```$/, "").trim();
    t = t.replace(/^[-*]\s+/, "").replace(/^\[/, "").replace(/\]$/, "").replace(/,$/, "").trim();
    if (!t.startsWith("{") || !t.endsWith("}")) return;
    try {
      const o = JSON.parse(t) as unknown;
      if (o && typeof o === "object" && !Array.isArray(o)) {
        count++;
        onItem(o as Record<string, unknown>);
      }
    } catch {
      /* incomplete or prose line: ignore */
    }
  };
  return {
    push(text: string) {
      buf += text;
      let i: number;
      while ((i = buf.search(/\r?\n/)) >= 0) {
        handle(buf.slice(0, i));
        buf = buf.slice(i).replace(/^\r?\n/, "");
      }
    },
    end() {
      handle(buf);
      buf = "";
      return count;
    },
  };
}

export function toSegment(o: Record<string, unknown>, expect: "A" | "B"): AudioSegment | null {
  const text = cleanStr(o.text ?? o.line ?? o.content);
  if (!text) return null;
  return { speaker: normalizeSpeaker(o.speaker ?? o.host ?? o.voice) ?? expect, text };
}

export function toStep(o: Record<string, unknown>): LessonStep | null {
  const board = Array.isArray(o.board) ? o.board.map(cleanStr).filter(Boolean).slice(0, 6) : [];
  const say = cleanStr(o.say);
  return board.length || say ? { board, say } : null;
}

export function getSpec(kind: ArtifactKind): ArtifactSpec {
  const spec = ARTIFACT_SPECS.find((s) => s.kind === kind);
  if (!spec) throw new Error(`Unknown artifact kind ${kind}`);
  return spec;
}

export const ARTIFACT_SYSTEM_PROMPT = `You are Marginalia, a research assistant that turns a user's sources into study materials.
Work strictly from the SOURCE EXCERPTS provided. Do not invent facts. If the material is thin, produce fewer, higher-quality items rather than padding.`;
