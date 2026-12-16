"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Full-screen for any panel. Uses the Fullscreen API where allowed; otherwise
 * (e.g. iPhone Safari, which only fullscreens <video>) falls back to a fixed
 * "focus" overlay. Esc exits either mode.
 */
export function useFullscreen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [native, setNative] = useState(false);
  const [focus, setFocus] = useState(false);

  useEffect(() => {
    const onChange = () => setNative(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setFocus(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [focus]);

  useEffect(() => () => {
    if (ref.current && document.fullscreenElement === ref.current) void document.exitFullscreen().catch(() => {});
  }, []);

  const toggle = useCallback(async () => {
    if (native) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (focus) {
      setFocus(false);
      return;
    }
    const el = ref.current;
    if (el && typeof el.requestFullscreen === "function" && document.fullscreenEnabled) {
      try {
        await el.requestFullscreen({ navigationUI: "hide" });
        return;
      } catch {
        /* fall through to focus mode */
      }
    }
    setFocus(true);
  }, [native, focus]);

  return { ref, isFull: native || focus, focus, toggle };
}
