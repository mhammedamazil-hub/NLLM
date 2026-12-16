/**
 * Handwriting font from a photo of the user's own writing.
 *
 * Flow: download a 7x5 template (a–z, 1–9 = 35 cells) -> write one character
 * per cell -> photograph -> crop to the thick outer border -> each cell is
 * thresholded (Otsu) into an ink mask, trimmed, and stored as a white-ink PNG
 * with its position relative to the cell so baselines/descenders survive.
 *
 * Rendering draws those glyphs as chalk. Characters you didn't provide
 * (uppercase, punctuation, 0) fall back gracefully: uppercase uses your
 * lowercase glyph enlarged, "0" uses "o", others use a handwritten-style font.
 */
import type { Glyph, HandwritingFont } from "./types";

export const HW_CHARS = "abcdefghijklmnopqrstuvwxyz123456789".split("");
export const HW_COLS = 7;
export const HW_ROWS = 5;
const CELL = 200;
const LABEL = 38; // top label strip, excluded from extraction
const INSET = 12; // keep away from grid lines

export function templateDataUrl(): string {
  const c = document.createElement("canvas");
  c.width = HW_COLS * CELL + 40;
  c.height = HW_ROWS * CELL + 40;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.translate(20, 20);
  HW_CHARS.forEach((ch, i) => {
    const x = (i % HW_COLS) * CELL;
    const y = Math.floor(i / HW_COLS) * CELL;
    g.strokeStyle = "#c9c9c9";
    g.lineWidth = 2;
    g.strokeRect(x, y, CELL, CELL);
    g.fillStyle = "#b0b0b0";
    g.font = "22px sans-serif";
    g.fillText(ch, x + 10, y + 27);
    g.setLineDash([6, 6]);
    g.strokeStyle = "#e3e3e3";
    g.beginPath();
    g.moveTo(x + 6, y + LABEL);
    g.lineTo(x + CELL - 6, y + LABEL);
    // baseline guide at 72% of writing area
    const base = y + LABEL + (CELL - LABEL) * 0.72;
    g.moveTo(x + 14, base);
    g.lineTo(x + CELL - 14, base);
    g.stroke();
    g.setLineDash([]);
  });
  g.strokeStyle = "#000";
  g.lineWidth = 8;
  g.strokeRect(-4, -4, HW_COLS * CELL + 8, HW_ROWS * CELL + 8);
  return c.toDataURL("image/png");
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function otsu(hist: number[], total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/** Extract glyphs from a photo cropped to the template's outer border. */
export function extractGlyphs(img: CanvasImageSource, crop: CropRect): { font: HandwritingFont; missing: string[] } {
  const W = HW_COLS * CELL, H = HW_ROWS * CELL;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H);
  g.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, W, H);
  const data = g.getImageData(0, 0, W, H).data;
  const lum = new Uint8ClampedArray(W * H);
  const hist = new Array(256).fill(0);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const v = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    lum[p] = v;
    hist[v]++;
  }
  // Ink is the dark class. Clamp so faint template guides never count as ink.
  const thr = Math.min(otsu(hist, W * H), 150);
  const areaH = CELL - LABEL - INSET * 2;
  const glyphs: Record<string, Glyph> = {};
  const missing: string[] = [];

  HW_CHARS.forEach((ch, i) => {
    const cx = (i % HW_COLS) * CELL + INSET;
    const cy = Math.floor(i / HW_COLS) * CELL + LABEL + INSET;
    const cw = CELL - INSET * 2;
    let minX = cw, minY = areaH, maxX = -1, maxY = -1, count = 0;
    const alpha = new Float32Array(cw * areaH);
    for (let y = 0; y < areaH; y++) {
      for (let x = 0; x < cw; x++) {
        const v = lum[(cy + y) * W + cx + x];
        const a = Math.max(0, Math.min(1, (thr - v) / (thr * 0.45)));
        alpha[y * cw + x] = a;
        if (a > 0.3) {
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (count < 25 || maxX < 0) { missing.push(ch); return; }
    const pad = 2;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(cw - 1, maxX + pad); maxY = Math.min(areaH - 1, maxY + pad);
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const out = document.createElement("canvas");
    out.width = bw;
    out.height = bh;
    const og = out.getContext("2d")!;
    const im = og.createImageData(bw, bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const a = alpha[(minY + y) * cw + minX + x];
        const o = (y * bw + x) * 4;
        im.data[o] = im.data[o + 1] = im.data[o + 2] = 255;
        im.data[o + 3] = Math.round(a * 255);
      }
    }
    og.putImageData(im, 0, 0);
    glyphs[ch] = { src: out.toDataURL("image/png"), w: bw / areaH, h: bh / areaH, top: minY / areaH };
  });
  return { font: { glyphs, createdAt: Date.now() }, missing };
}

/* ---------- Rendering ---------- */

export type GlyphImages = Map<string, HTMLImageElement>;

export async function loadGlyphImages(font: HandwritingFont | null): Promise<GlyphImages> {
  const map: GlyphImages = new Map();
  if (!font) return map;
  await Promise.all(
    Object.entries(font.glyphs).map(
      ([ch, gl]) =>
        new Promise<void>((resolve) => {
          const im = new Image();
          im.onload = () => { map.set(ch, im); resolve(); };
          im.onerror = () => resolve();
          im.src = gl.src;
        }),
    ),
  );
  return map;
}

const FALLBACK_FONT = '"Segoe Print","Bradley Hand","Chalkboard SE","Comic Sans MS",cursive';

interface Placed {
  ch: string;
  x: number;
  advance: number;
}

/** Lay out a line; returns per-character placements (x relative to line start). */
export function layoutLine(g: CanvasRenderingContext2D, text: string, size: number, font: HandwritingFont | null): { placed: Placed[]; width: number } {
  const placed: Placed[] = [];
  let x = 0;
  g.font = `${size * 0.66}px ${FALLBACK_FONT}`;
  for (const ch of text) {
    let adv: number;
    const lower = ch.toLowerCase();
    const key = ch === "0" ? "o" : lower;
    const gl = font?.glyphs[key];
    if (ch === " ") adv = size * 0.34;
    else if (gl) adv = gl.w * size * (ch !== lower ? 1.25 : 1) + size * 0.07;
    else adv = g.measureText(ch).width + size * 0.03;
    placed.push({ ch, x, advance: adv });
    x += adv;
  }
  return { placed, width: x };
}

/** Wrap text to max width using the same metrics as drawing. */
export function wrapLine(g: CanvasRenderingContext2D, text: string, size: number, font: HandwritingFont | null, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && layoutLine(g, next, size, font).width > maxW) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

/**
 * Draw the first `count` characters of a laid-out line at (x0, top).
 * `top` is the top of the line box; size is the writing-area height.
 * `jitter` seeds a tiny deterministic rotation so it looks hand-drawn.
 */
export function drawLine(
  g: CanvasRenderingContext2D,
  placed: Placed[],
  count: number,
  x0: number,
  top: number,
  size: number,
  font: HandwritingFont | null,
  images: GlyphImages,
  color = "rgba(245,243,236,0.93)",
) {
  for (let i = 0; i < Math.min(count, placed.length); i++) {
    const p = placed[i];
    if (p.ch === " ") continue;
    const lower = p.ch.toLowerCase();
    const key = p.ch === "0" ? "o" : lower;
    const gl = font?.glyphs[key];
    const im = images.get(key);
    const rot = Math.sin((i + 1) * 12.9898 + p.x) * 0.025;
    if (gl && im) {
      const k = p.ch !== lower ? 1.25 : 1;
      const w = gl.w * size * k, h = gl.h * size * k;
      const y = top + gl.top * size - (k > 1 ? gl.h * size * 0.25 : 0);
      g.save();
      g.translate(x0 + p.x + w / 2, y + h / 2);
      g.rotate(rot);
      g.globalAlpha = 0.95;
      g.shadowColor = "rgba(255,255,255,0.35)";
      g.shadowBlur = 1.5;
      g.drawImage(im, -w / 2, -h / 2, w, h);
      g.restore();
    } else {
      g.save();
      g.font = `${size * 0.66}px ${FALLBACK_FONT}`;
      g.fillStyle = color;
      g.shadowColor = "rgba(255,255,255,0.3)";
      g.shadowBlur = 1.5;
      g.translate(x0 + p.x, top + size * 0.72);
      g.rotate(rot);
      g.fillText(p.ch, 0, 0);
      g.restore();
    }
  }
}
