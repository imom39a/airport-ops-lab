import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { OperatingRuntimeController } from "../../runtime";

/** Scroll remains task intent, not a second operating frame. */
export function useHomeScroll(runtime: OperatingRuntimeController, taskKey: string | null) {
  const capture = useRef<(() => void) | null>(null);
  const save = useCallback(() => capture.current?.(), []);
  useLayoutEffect(() => {
    if (!taskKey) return;
    const resource = runtime.resource("home"), lease = resource.capture();
    const saved = runtime.selection.snapshot().scroll[taskKey];
    window.scrollTo(saved?.left ?? 0, saved?.top ?? 0);
    let position = { left: window.scrollX, top: window.scrollY }, scheduled: number | undefined, closed = false;
    const flush = () => { if (lease.isCurrent()) runtime.selection.rememberScroll(taskKey, position); };
    const current = () => { position = { left: window.scrollX, top: window.scrollY }; flush(); };
    const scroll = () => {
      position = { left: window.scrollX, top: window.scrollY };
      if (scheduled !== undefined) return;
      scheduled = requestAnimationFrame(() => { scheduled = undefined; flush(); });
    };
    const close = () => {
      if (closed) return;
      closed = true;
      if (scheduled !== undefined) cancelAnimationFrame(scheduled);
      flush();
      window.removeEventListener("scroll", scroll);
      if (capture.current === current) capture.current = null;
    };
    capture.current = current;
    window.addEventListener("scroll", scroll, { passive: true });
    const forget = resource.own(close);
    return () => { forget(); close(); resource.dispose(); };
  }, [runtime, taskKey]);
  return save;
}

export function useDepartureScroll(runtime: OperatingRuntimeController, runId: string, table: RefObject<HTMLTableElement | null>, visible: boolean) {
  useLayoutEffect(() => {
    if (!visible) return;
    // The owned Table exposes a native table ref inside its named scroll region.
    const region = table.current?.parentElement;
    if (!region || region.getAttribute("role") !== "region") return;
    const resource = runtime.resource("home"), lease = resource.capture(), key = JSON.stringify([runId, "home", "departures"]);
    const saved = runtime.selection.snapshot().scroll[key];
    region.scrollLeft = saved?.left ?? 0;
    region.scrollTop = saved?.top ?? 0;
    let position = { left: region.scrollLeft, top: region.scrollTop }, closed = false;
    const save = () => { if (lease.isCurrent()) runtime.selection.rememberScroll(key, position); };
    const scroll = () => { position = { left: region.scrollLeft, top: region.scrollTop }; save(); };
    const close = () => { if (closed) return; closed = true; save(); region.removeEventListener("scroll", scroll); };
    region.addEventListener("scroll", scroll, { passive: true });
    const forget = resource.own(close);
    return () => { forget(); close(); resource.dispose(); };
  }, [runtime, runId, table, visible]);
}
