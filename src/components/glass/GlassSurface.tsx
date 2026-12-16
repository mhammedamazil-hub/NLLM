"use client";
import { useEffect, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import type { SurfaceHandle, SurfaceOptions } from "@/lib/glass/engine";
import { cn } from "@/lib/utils";
import { useGlass } from "./GlassProvider";

export type GlassPreset = "panel" | "bar" | "pill" | "card" | "button" | "dialog";
const PRESETS: Record<GlassPreset, Partial<SurfaceOptions>> = {
  panel: { radius: 26, bevel: 25, intensity: 1.7, blur: .4 },
  bar: { radius: 24, bevel: 23, intensity: 1.65, blur: .3 },
  pill: { radius: 999, bevel: 25, intensity: 1.9, blur: .15 },
  card: { radius: 22, bevel: 26, intensity: 1.8, blur: .2 },
  button: { radius: 18, bevel: 22, intensity: 1.9, blur: .25, aberration: .42 },
  dialog: { radius: 26, bevel: 24, intensity: 1.5, blur: 1.0, tint: [.014, .02, .033, .6] },
};
interface Props {
  as?: ElementType;
  preset?: GlassPreset;
  options?: Partial<SurfaceOptions>;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  clipRef?: React.RefObject<HTMLElement | null>;
  interactive?: boolean;
  [key: string]: unknown;
}
/** One DOM material canvas. Native clipping and stacking are preserved;
 * no text capture, no distorted controls, no per-surface WebGL contexts. */
export function GlassSurface({ as: Tag = "div", preset = "panel", options, className, style, children, clipRef, interactive = false, ...rest }: Props) {
  const ref = useRef<HTMLElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<SurfaceHandle | null>(null);
  const { engine } = useGlass();
  const serialized = JSON.stringify(options ?? {});
  const radius = options?.radius ?? PRESETS[preset].radius;
  useEffect(() => {
    if (!engine || !ref.current || !canvas.current) return;
    const registration = engine.addSurface(ref.current, canvas.current, {
      ...PRESETS[preset], ...JSON.parse(serialized), clipEl: clipRef?.current ?? null,
    });
    handle.current = registration;
    return () => { registration.remove(); handle.current = null; };
  }, [engine, preset, serialized, clipRef]);
  return (
    <Tag ref={ref} className={cn("glass-surface", !engine && "glass-fallback", interactive && "glass-interactive", className)}
      style={{ borderRadius: radius, ...style }} data-material={preset} data-glass-mode={engine ? "webgl" : "css"}
      onPointerEnter={interactive ? () => handle.current?.setHover(true) : undefined}
      onPointerLeave={interactive ? () => handle.current?.setHover(false) : undefined}
      onFocus={interactive ? () => handle.current?.setHover(true) : undefined}
      onBlur={interactive ? () => handle.current?.setHover(false) : undefined} {...rest}>
      <canvas ref={canvas} aria-hidden="true" className="glass-material" style={{ display: engine ? "block" : "none" }} />
      {children}
    </Tag>
  );
}
