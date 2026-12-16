/**
 * Spaces ("lab"): the AI writes runnable code grounded in the notebook's
 * sources, which runs in a sandboxed iframe.
 *
 * Security model:
 *  - iframe sandbox="allow-scripts" WITHOUT allow-same-origin -> opaque origin,
 *    no access to this app's IndexedDB, cookies or the stored API key.
 *  - A CSP meta tag limits network access to three public package CDNs
 *    (needed for Three.js / Pyodide), so generated code cannot post your
 *    sources to arbitrary hosts.
 *  - Sources are injected as `window.SOURCES` (text only, size-limited).
 *  - console.* / errors are bridged to the parent's console via postMessage.
 *
 * Honest limitation: Blender's bpy cannot run in a browser. The 3D template
 * renders live with Three.js and additionally exports a bpy script that
 * rebuilds the scene in Blender.
 */
import type { SpaceTemplate } from "./types";

export interface LabTemplateInfo {
  label: string;
  short: string;
  description: string;
  suggestions: string[];
}

export const LAB_TEMPLATES: Record<SpaceTemplate, LabTemplateInfo> = {
  threejs: {
    label: "3D explainer",
    short: "3D",
    description: "Live Three.js scene + exportable Blender (bpy) script.",
    suggestions: [
      "Explain the main concept in 3D with step-by-step buttons and labels",
      "Build an interactive 3D model I can rotate, with annotations from my sources",
    ],
  },
  web: {
    label: "Web app",
    short: "WEB",
    description: "Interactive HTML/JS tool built from your sources.",
    suggestions: [
      "Build an interactive timeline of the key events and ideas in my sources",
      "Make a searchable glossary of every key term with definitions",
    ],
  },
  study: {
    label: "Study game",
    short: "GAME",
    description: "A creative way to learn: games, drills, challenges.",
    suggestions: [
      "Make a term-definition matching game with a score and timer",
      "Build a 'fill the blank' challenge from important sentences",
    ],
  },
  python: {
    label: "Python",
    short: "PY",
    description: "Python in the browser (Pyodide) with numpy/matplotlib.",
    suggestions: [
      "Analyse word frequencies in my sources and plot the top 20 terms",
      "Extract all numbers mentioned in the sources and chart them",
    ],
  },
};

const THREE_VERSION = "0.170.0";
const PYODIDE_VERSION = "0.27.2";
const CDNS = "https://cdn.jsdelivr.net https://unpkg.com https://esm.sh";

export function labSystemPrompt(template: SpaceTemplate): string {
  const common = `You are MARGINALIA LAB, an expert creative engineer working inside the user's research notebook.
You build complete, working, polished programs from the user's SOURCES.

Hard rules:
- Reply with at most 3 short sentences explaining what you built or changed, then the code.
- Always output the COMPLETE file(s) in fenced code blocks, never partial diffs or placeholders.
- The program runs in a sandboxed iframe with NO network access except these CDNs: cdn.jsdelivr.net, unpkg.com, esm.sh.
- The user's sources are available at runtime as SOURCES: an array of {label, name, text}. Use real content from them (and the excerpts below) rather than invented facts.
- Design: dark background (#0b0f17), warm off-white text (#f2eee6), gold accent (#d9a955), generous spacing, readable at 360px wide and on desktop. Accessible controls with keyboard support.
- Keep it under ~700 lines. No alert(); show errors in the UI. Log useful progress with console.log.`;
  switch (template) {
    case "threejs":
      return `${common}
Template: 3D EXPLAINER.
- Output ONE \`\`\`html block: a complete HTML document using an import map:
  <script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/"}}</script>
  then <script type="module"> using OrbitControls, responsive renderer (devicePixelRatio <= 2), resize handling and good lighting.
- Explain visually: label parts with HTML overlays, add "Step 1/2/3" buttons that animate the explanation, and a short caption panel that quotes or paraphrases the sources.
- THEN output ONE \`\`\`python block that starts with "import bpy": a Blender 4.x script that rebuilds the main geometry, materials and camera of the same scene (clear the default scene first).`;
    case "python":
      return `${common}
Template: PYTHON (Pyodide in the browser).
- Output ONE \`\`\`python block. Standard library, numpy, pandas and matplotlib are available (imports are auto-loaded).
- print() output is shown to the user. For charts call show_figure() (provided) instead of plt.show().
- SOURCES is a Python list of dicts with keys "label", "name", "text".`;
    case "study":
      return `${common}
Template: STUDY GAME.
- Output ONE \`\`\`html block: a complete, self-contained HTML document with a genuinely fun, creative study activity built from the sources (score, feedback, progress, replay). Content must come from SOURCES.`;
    default:
      return `${common}
Template: WEB APP.
- Output ONE \`\`\`html block: a complete, self-contained HTML document (inline CSS + JS, ES modules allowed).`;
  }
}

export interface ExtractedCode {
  code: string | null;
  bpy?: string;
  notes: string;
  truncated: boolean;
}

/** Pull runnable code (and an optional bpy script) out of a model reply. */
export function extractLabCode(text: string, template: SpaceTemplate): ExtractedCode {
  const blocks: Array<{ lang: string; body: string }> = [];
  const re = /```([\w+-]*)[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let lastEnd = 0;
  while ((m = re.exec(text))) {
    blocks.push({ lang: m[1].toLowerCase(), body: m[2].replace(/\s+$/, "") });
    lastEnd = re.lastIndex;
  }
  // An opening fence after the last complete block means the reply was cut off.
  const truncated = /```/.test(text.slice(lastEnd));
  const notes = text
    .replace(re, "")
    .replace(/```[\s\S]*$/, "")
    .trim()
    .slice(0, 500);
  const isBpy = (b: { body: string }) => /^\s*(#.*\n\s*)*import bpy/m.test(b.body) || /\bimport bpy\b/.test(b.body);
  const bpy = blocks.find((b) => (b.lang === "python" || b.lang === "py") && isBpy(b))?.body;

  let code: string | null = null;
  if (template === "python") {
    code = blocks.find((b) => (b.lang === "python" || b.lang === "py" || b.lang === "") && !isBpy(b))?.body ?? null;
  } else {
    const html =
      blocks.find((b) => b.lang === "html") ??
      blocks.find((b) => /<!doctype html|<html[\s>]/i.test(b.body)) ??
      null;
    code = html?.body ?? null;
    if (!code && !blocks.length) {
      const i = text.search(/<!doctype html|<html[\s>]/i);
      if (i >= 0 && /<\/html>/i.test(text)) code = text.slice(i, text.search(/<\/html>/i) + 7);
    }
  }
  return { code: code && code.trim() ? code : null, bpy: template === "threejs" ? bpy : undefined, notes, truncated };
}

export interface LabSource {
  label: string;
  name: string;
  text: string;
}

const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

function headInjection(sources: LabSource[]): string {
  const csp = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: ${CDNS}; style-src 'unsafe-inline' ${CDNS}; img-src data: blob: ${CDNS}; font-src data: ${CDNS}; connect-src ${CDNS} data: blob:; worker-src blob:; media-src data: blob:`;
  const bridge = `(function(){var send=function(t,a){try{parent.postMessage({__marginaliaLab:1,type:t,text:Array.prototype.map.call(a,function(x){if(typeof x==='object'){try{return JSON.stringify(x)}catch(e){return String(x)}}return String(x)}).join(' ')},'*')}catch(e){}};['log','info','warn','error'].forEach(function(k){var o=console[k];console[k]=function(){send(k,arguments);o.apply(console,arguments)}});addEventListener('error',function(e){send('error',[e.message+(e.lineno?' (line '+e.lineno+')':'')])});addEventListener('unhandledrejection',function(e){send('error',['Unhandled: '+(e.reason&&e.reason.message||e.reason)])});window.SOURCES=${safeJson(sources)};})();`;
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><script>${bridge}</script>`;
}

const PY_PRELUDE = `import os
os.environ["MPLBACKEND"] = "AGG"
def show_figure(fig=None):
    import io, base64
    import matplotlib.pyplot as plt
    fig = fig or plt.gcf()
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=110, bbox_inches="tight", facecolor="#0b0f17")
    plt.close(fig)
    _add_img(base64.b64encode(buf.getvalue()).decode())
`;

/** Build the iframe document for a version of a space. */
export function buildSrcdoc(template: SpaceTemplate, code: string, sources: LabSource[]): string {
  const head = headInjection(sources);
  if (template === "python") {
    return `<!doctype html><html><head>${head}<style>body{margin:0;padding:14px;background:#0b0f17;color:#f2eee6;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace}#status{color:#d9a955;margin-bottom:8px}#out{white-space:pre-wrap}img{display:block;max-width:100%;border-radius:10px;margin:10px 0}</style></head><body><div id="status">Loading Python runtime…</div><div id="out"></div>
<script src="https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.js"></script>
<script>(async function(){var out=document.getElementById('out'),st=document.getElementById('status');
try{var py=await loadPyodide({stdout:function(t){out.append(t+'\\n');console.log(t)},stderr:function(t){out.append(t+'\\n');console.warn(t)}});
var code=${safeJson(code)};st.textContent='Loading packages…';
await py.loadPackagesFromImports(code+'\\nimport matplotlib');
py.globals.set('SOURCES',py.toPy(window.SOURCES));
py.globals.set('_add_img',function(b){var i=new Image();i.alt='Figure';i.src='data:image/png;base64,'+b;out.append(i)});
await py.runPythonAsync(${safeJson(PY_PRELUDE)});st.textContent='Running…';
await py.runPythonAsync(code);st.textContent='Finished';console.log('Python finished');}
catch(e){st.textContent='Error';console.error(String(e&&e.message||e))}})();</script></body></html>`;
  }
  if (/<head[^>]*>/i.test(code)) return code.replace(/<head[^>]*>/i, (h) => h + head);
  if (/<html[^>]*>/i.test(code)) return code.replace(/<html[^>]*>/i, (h) => `${h}<head>${head}</head>`);
  return `<!doctype html><html><head>${head}</head><body>${code}</body></html>`;
}

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "space";
}
