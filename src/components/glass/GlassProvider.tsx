"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { GlassEngine } from "@/lib/glass/engine";

const GlassContext = createContext<{ engine: GlassEngine | null; resolved: boolean }>({ engine: null, resolved: false });
export function useGlass() { return useContext(GlassContext); }

export function GlassProvider({ children, enabled = true, scene = "ink" }: {
  children: ReactNode; enabled?: boolean; scene?: "ink" | "amber";
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<GlassEngine | null>(null);
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    if (!enabled || !ref.current) { setEngine(null); setResolved(true); return; }
    let renderer: GlassEngine | null = null;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => renderer?.setReducedMotion(motion.matches);
    try {
      renderer = new GlassEngine(ref.current, () => setEngine(null));
      renderer.setReducedMotion(motion.matches);
      setEngine(renderer);
      renderer.startLoop();
    } catch {
      // A normal fallback, not a fatal application error.
      renderer?.destroy(); setEngine(null);
    }
    setResolved(true);
    motion.addEventListener("change", apply);
    return () => { motion.removeEventListener("change", apply); renderer?.destroy(); };
  }, [enabled]);
  useEffect(() => { engine?.setScene(scene); }, [engine, scene]);
  return (
    <GlassContext.Provider value={{ engine, resolved }}>
      <canvas ref={ref} aria-hidden="true" data-glass-wallpaper data-mode={engine ? "webgl2" : "fallback"}
        className="glass-wallpaper" style={{ visibility: engine ? "visible" : "hidden" }} />
      {children}
    </GlassContext.Provider>
  );
}
