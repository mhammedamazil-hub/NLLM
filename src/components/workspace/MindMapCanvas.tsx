"use client";

/**
 * Interactive mind map: tidy horizontal tree layout, pan (drag), zoom (wheel,
 * pinch-free buttons), collapse/expand, per-branch colour, citation chips that
 * open the exact excerpt, and "ask about this node" into chat.
 */
import { Maximize2, MessageSquarePlus, Minus, Plus, ListTree, Network } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Citation, MindMapNode } from "@/lib/types";
import { cn } from "@/lib/utils";

const COL = 250;
const ROW = 58;
const NODE_W = 210;
const PALETTE = ["#e3b468", "#5cc1b8", "#7aa7ef", "#e48a9a", "#b39cf0", "#8fcf86", "#e7a26a"];

interface LNode {
  id: string;
  node: MindMapNode;
  depth: number;
  x: number;
  y: number;
  color: string;
  parent?: LNode;
  hasKids: boolean;
}

function layout(root: MindMapNode, collapsed: Set<string>) {
  const nodes: LNode[] = [];
  let leaf = 0;
  const walk = (n: MindMapNode, id: string, depth: number, color: string, parent?: LNode): LNode => {
    const me: LNode = { id, node: n, depth, x: depth * COL, y: 0, color, parent, hasKids: !!n.children?.length };
    nodes.push(me);
    const kids = !collapsed.has(id) ? n.children ?? [] : [];
    if (!kids.length) {
      me.y = leaf++ * ROW;
    } else {
      const placed = kids.map((k, i) => walk(k, `${id}.${i}`, depth + 1, depth === 0 ? PALETTE[i % PALETTE.length] : color, me));
      me.y = (placed[0].y + placed[placed.length - 1].y) / 2;
    }
    return me;
  };
  walk(root, "0", 0, "#f2eee6");
  const maxX = Math.max(...nodes.map((n) => n.x)) + NODE_W;
  const maxY = Math.max(...nodes.map((n) => n.y));
  return { nodes, width: maxX, height: maxY };
}

export function MindMapCanvas({
  root,
  citations,
  onCite,
  onAsk,
}: {
  root: MindMapNode;
  citations: Citation[];
  onCite: (c: Citation) => void;
  onAsk?: (label: string) => void;
}) {
  const [view, setView] = useState<"map" | "outline">("map");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [t, setT] = useState({ x: 40, y: 40, k: 1 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const fitted = useRef(false);
  // Once the user pans/zooms we stop auto-fitting on resize (e.g. full screen).
  const userMoved = useRef(false);
  const byLabel = useMemo(() => new Map(citations.map((c) => [c.label.toUpperCase(), c])), [citations]);
  const { nodes, width, height } = useMemo(() => layout(root, collapsed), [root, collapsed]);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const W = el.clientWidth, H = el.clientHeight;
    const k = Math.max(0.35, Math.min(1.15, (W - 48) / width, (H - 48) / (height + ROW)));
    setT({ k, x: (W - width * k) / 2, y: (H - height * k) / 2 });
  }, [width, height]);

  useLayoutEffect(() => {
    if (view !== "map" || fitted.current) return;
    fitted.current = true;
    fit();
  }, [fit, view]);

  useEffect(() => {
    const el = box.current;
    if (!el || view !== "map") return;
    const ro = new ResizeObserver(() => { if (!userMoved.current) fit(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, view]);

  useEffect(() => {
    const el = box.current;
    if (!el || view !== "map") return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      userMoved.current = true;
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      setT((p) => {
        const k = Math.max(0.25, Math.min(2.5, p.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: mx - ((mx - p.x) * k) / p.k, y: my - ((my - p.y) * k) / p.k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view]);

  const zoom = (f: number) => {
    userMoved.current = true;
    const el = box.current;
    if (!el) return;
    const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    setT((p) => {
      const k = Math.max(0.25, Math.min(2.5, p.k * f));
      return { k, x: mx - ((mx - p.x) * k) / p.k, y: my - ((my - p.y) * k) / p.k };
    });
  };
  const toggle = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const collapseAll = () => setCollapsed(new Set(nodes.filter((n) => n.depth >= 1 && n.hasKids).map((n) => n.id)));
  const resolve = (labels?: string[]) => (labels ?? []).map((l) => byLabel.get(l.toUpperCase())).filter((c): c is Citation => !!c);

  return (
    <div className="mindmap">
      <div className="mindmap-toolbar">
        <div className="seg" role="tablist" aria-label="Mind map view">
          <button role="tab" type="button" aria-selected={view === "map"} onClick={() => setView("map")}><Network size={14} /> Map</button>
          <button role="tab" type="button" aria-selected={view === "outline"} onClick={() => setView("outline")}><ListTree size={14} /> Outline</button>
        </div>
        {view === "map" && (
          <div className="flex items-center gap-1">
            <button type="button" className="icon-btn" onClick={() => zoom(1 / 1.2)} aria-label="Zoom out"><Minus size={15} /></button>
            <span className="w-11 text-center font-mono text-[11px] text-paper-400">{Math.round(t.k * 100)}%</span>
            <button type="button" className="icon-btn" onClick={() => zoom(1.2)} aria-label="Zoom in"><Plus size={15} /></button>
            <button type="button" className="icon-btn" onClick={() => { userMoved.current = false; fit(); }} aria-label="Fit to screen"><Maximize2 size={14} /></button>
            <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => (collapsed.size ? setCollapsed(new Set()) : collapseAll())}>
              {collapsed.size ? "Expand all" : "Collapse"}
            </button>
          </div>
        )}
      </div>

      {view === "map" ? (
        <div
          ref={box}
          className="mindmap-stage"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y };
            userMoved.current = true;
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setT((p) => ({ ...p, x: d.tx + e.clientX - d.x, y: d.ty + e.clientY - d.y }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          <div className="mindmap-world" style={{ transform: `translate(${t.x}px,${t.y}px) scale(${t.k})` }}>
            <svg className="mindmap-links" width={width + 40} height={height + ROW} aria-hidden="true">
              {nodes.filter((n) => n.parent).map((n) => {
                const p = n.parent!;
                const x1 = p.x + (p.depth === 0 ? NODE_W : NODE_W - 6), y1 = p.y + 20, x2 = n.x, y2 = n.y + 20;
                const mx = (x1 + x2) / 2;
                return <path key={n.id} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} stroke={n.color} strokeOpacity={0.55} strokeWidth={n.depth === 1 ? 2.2 : 1.4} fill="none" />;
              })}
            </svg>
            {nodes.map((n) => {
              const cites = resolve(n.node.cites);
              const isCollapsed = collapsed.has(n.id);
              return (
                <div
                  key={n.id}
                  className={cn("mm-card", n.depth === 0 && "is-root", n.depth === 1 && "is-branch")}
                  style={{ left: n.x, top: n.y, width: NODE_W, borderColor: n.depth ? `${n.color}66` : undefined, ["--branch" as string]: n.color }}
                >
                  <button
                    type="button"
                    className="mm-label"
                    onClick={() => n.hasKids && toggle(n.id)}
                    aria-expanded={n.hasKids ? !isCollapsed : undefined}
                    title={n.hasKids ? (isCollapsed ? "Expand" : "Collapse") : undefined}
                  >
                    {n.hasKids && <span className="mm-dot" style={{ background: isCollapsed ? n.color : "transparent", borderColor: n.color }} aria-hidden />}
                    <span>{n.node.label}</span>
                  </button>
                  {(cites.length > 0 || onAsk) && (
                    <span className="mm-meta">
                      {cites.map((c) => (
                        <button key={c.label} type="button" className="mm-cite" onClick={() => onCite(c)} title={`${c.sourceName} — open excerpt`}>
                          {c.label}
                        </button>
                      ))}
                      {onAsk && (
                        <button type="button" className="mm-ask" onClick={() => onAsk(n.node.label)} aria-label={`Ask about ${n.node.label}`} title="Ask about this in chat">
                          <MessageSquarePlus size={12} />
                        </button>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <p className="mindmap-hint">Drag to pan · scroll to zoom · click a node to fold</p>
        </div>
      ) : (
        <Outline node={root} depth={0} resolve={resolve} onCite={onCite} />
      )}
    </div>
  );
}

function Outline({ node, depth, resolve, onCite }: { node: MindMapNode; depth: number; resolve: (l?: string[]) => Citation[]; onCite: (c: Citation) => void }) {
  return (
    <div style={{ marginLeft: depth ? 18 : 0 }} className={depth ? "border-l border-paper-50/12 pl-3" : ""}>
      <p className={cn("py-1", depth === 0 ? "font-display text-lg text-paper-50" : depth === 1 ? "text-paper-50" : "text-sm text-paper-200")}>
        {node.label}
        {resolve(node.cites).map((c) => (
          <button key={c.label} type="button" className="mm-cite ml-1.5" onClick={() => onCite(c)}>{c.label}</button>
        ))}
      </p>
      {node.children?.map((c, i) => <Outline key={i} node={c} depth={depth + 1} resolve={resolve} onCite={onCite} />)}
    </div>
  );
}
