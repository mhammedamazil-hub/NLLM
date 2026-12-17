/**
 * Browser-side document extraction. Every parser returns plain text plus
 * metadata, or throws an Error with a user-facing message. Nothing here
 * touches a server of ours; URL imports go straight from the browser to the
 * target site (subject to that site's CORS policy).
 */
import type { SourceType } from "../types";
import { normalizeTextRust } from "../ai/rust-core.ts";

export interface ParsedDocument {
  text: string;
  meta: { pages?: number; url?: string; mime?: string; sizeBytes?: number; title?: string };
}

export const MAX_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_TEXT_CHARS = 3_000_000;

export function detectType(file: File): SourceType | null {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".md") || name.endsWith(".markdown") || file.type === "text/markdown") return "md";
  if (
    file.type.startsWith("text/") ||
    /\.(txt|csv|json|log|xml|html?|rst|tex|yml|yaml|ini|js|ts|py|java|c|cpp|rb|go|rs)$/.test(name)
  )
    return "txt";
  return null;
}

export const ACCEPT_FILES = ".pdf,.txt,.md,.markdown,.csv,.json,.html,.htm,text/*,application/pdf";

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((mod) => {
      // Worker is copied to /public at build time (see README / package setup).
      mod.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return mod;
    });
  }
  return pdfjsPromise;
}

export async function parsePdf(file: File, onProgress?: (done: number, total: number) => void): Promise<ParsedDocument> {
  const pdfjs = await loadPdfJs();
  const data = await file.arrayBuffer();
  const task = pdfjs.getDocument({ data });
  let doc: import("pdfjs-dist").PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) throw new Error("This PDF is password-protected and cannot be read.");
    throw new Error(`Could not open PDF: ${msg}`);
  }
  const parts: string[] = [];
  const numPages = doc.numPages;
  try {
    for (let i = 1; i <= numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = "";
      const lines: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = "";
        } else if (item.str && !item.str.endsWith(" ")) {
          line += " ";
        }
      }
      if (line) lines.push(line);
      const pageText = lines.join("\n").trim();
      if (pageText) parts.push(`[Page ${i}]\n${pageText}`);
      page.cleanup();
      onProgress?.(i, numPages);
      // Yield to the event loop so the UI stays responsive on big files.
      if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    await task.destroy();
  }
  const text = await normalizeTextRust(parts.join("\n\n"));
  if (!text)
    throw new Error("No extractable text found. This PDF is probably scanned images; OCR is not available in the browser build.");
  return { text, meta: { pages: numPages, mime: "application/pdf", sizeBytes: file.size } };
}

export async function parseTextFile(file: File): Promise<ParsedDocument> {
  const raw = await file.text();
  const text = await normalizeTextRust(raw);
  if (!text) throw new Error("The file is empty.");
  return { text: text.slice(0, MAX_TEXT_CHARS), meta: { mime: file.type || "text/plain", sizeBytes: file.size } };
}

export async function parseFile(file: File, onProgress?: (done: number, total: number) => void): Promise<ParsedDocument> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const type = detectType(file);
  if (type === "pdf") return parsePdf(file, onProgress);
  if (type === "md" || type === "txt") return parseTextFile(file);
  throw new Error(`Unsupported file type (${file.type || file.name.split(".").pop()}). Use PDF, TXT, Markdown or paste text.`);
}

/** Convert an HTML document into readable text, preferring the main article body. */
export async function htmlToText(html: string, url?: string): Promise<{ text: string; title?: string }> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const title = doc.querySelector("title")?.textContent?.trim() || undefined;
  doc.querySelectorAll("script,style,noscript,svg,canvas,iframe,nav,footer,header,aside,form,button,template").forEach((n) =>
    n.remove(),
  );
  const root =
    doc.querySelector("article") ||
    doc.querySelector("main") ||
    doc.querySelector('[role="main"]') ||
    doc.body ||
    doc.documentElement;
  // Insert newlines around block elements so textContent keeps structure.
  root.querySelectorAll("p,div,section,li,h1,h2,h3,h4,h5,h6,br,tr,blockquote,pre,dt,dd").forEach((el) => {
    el.insertAdjacentText("beforebegin", "\n");
    el.insertAdjacentText("afterend", "\n");
  });
  root.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((el) => {
    const level = Number(el.tagName[1]);
    el.insertAdjacentText("afterbegin", `${"#".repeat(level)} `);
  });
  let text = await normalizeTextRust(root.textContent ?? "");
  if (url && title) text = `# ${title}\n\n${text}`;
  return { text, title };
}

const READER_PROXY = "https://r.jina.ai/";

export async function parseUrl(input: string, opts: { allowReaderProxy: boolean }): Promise<ParsedDocument> {
  let url: URL;
  try {
    url = new URL(input.trim());
    if (!/^https?:$/.test(url.protocol)) throw new Error();
  } catch {
    throw new Error("Enter a full http(s) URL.");
  }

  const tryFetch = async (target: string, viaProxy: boolean): Promise<ParsedDocument> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let res: Response;
    try {
      res = await fetch(target, { signal: controller.signal, headers: viaProxy ? { Accept: "text/plain" } : {} });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw new Error("The request timed out after 20s.");
      throw new Error(
        viaProxy
          ? "The reader proxy could not be reached."
          : "The site blocked the request (CORS) or is unreachable from the browser.",
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`The server responded with HTTP ${res.status}.`);
    const mime = res.headers.get("content-type") || "";
    if (/application\/pdf/.test(mime)) {
      const blob = await res.blob();
      const file = new File([blob], url.pathname.split("/").pop() || "document.pdf", { type: "application/pdf" });
      const parsed = await parsePdf(file);
      return { ...parsed, meta: { ...parsed.meta, url: url.href } };
    }
    const body = await res.text();
    if (/text\/html|application\/xhtml/.test(mime) || /^\s*<(!doctype|html)/i.test(body)) {
      const { text, title } = await htmlToText(body, url.href);
      if (text.length < 80) throw new Error("The page contained almost no readable text (it may be rendered by JavaScript).");
      return { text: text.slice(0, MAX_TEXT_CHARS), meta: { url: url.href, mime: "text/html", title } };
    }
    const text = await normalizeTextRust(body);
    if (!text) throw new Error("The response was empty.");
    return { text: text.slice(0, MAX_TEXT_CHARS), meta: { url: url.href, mime: mime || "text/plain" } };
  };

  try {
    return await tryFetch(url.href, false);
  } catch (directErr) {
    if (!opts.allowReaderProxy) {
      throw new Error(
        `${(directErr as Error).message} Tip: enable the public reader proxy in Settings → Import, or copy the text and paste it instead.`,
      );
    }
    try {
      return await tryFetch(READER_PROXY + url.href, true);
    } catch (proxyErr) {
      throw new Error(`Direct fetch failed (${(directErr as Error).message}) and proxy failed (${(proxyErr as Error).message}).`);
    }
  }
}
