import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { OperatingRuntimeController } from "../../runtime";

/** Scroll and input selection belong to the exact Home task, not its hidden frame. */
export function useHomeScroll(runtime: OperatingRuntimeController, taskKey: string | null) {
  const capture = useRef<(() => void) | null>(null);
  const owner = useRef<{ key: string; current: () => boolean; main: HTMLElement | null } | null>(null);
  const input = useRef<{ key: string; current: () => boolean; start: number | null; end: number | null } | null>(null);
  const save = useCallback(() => capture.current?.(), []);
  useLayoutEffect(() => {
    let closed = false;
    const rememberInput = () => {
      const task = owner.current, element = document.activeElement;
      if (task?.current() && element instanceof HTMLInputElement && element.id === "home-query" && task.main?.contains(element))
        input.current = { key: task.key, current: task.current, start: element.selectionStart, end: element.selectionEnd };
    };
    const focus = () => {
      if (document.activeElement instanceof HTMLInputElement && document.activeElement.id === "home-query") rememberInput();
      else input.current = null;
    };
    const userIntent = (event: Event) => {
      // A later explicit destination or control owns focus, including while
      // current operating data is hidden. Native removal is not a user intent.
      if (!(event.target instanceof HTMLInputElement && event.target.id === "home-query")) input.current = null;
    };
    const wheel = () => {
      const task = owner.current;
      if (!task?.main || !task.current()) return;
      requestAnimationFrame(() => {
        if (!closed && task.current()) runtime.selection.rememberScroll(task.key, { left: task.main!.scrollLeft, top: task.main!.scrollTop });
      });
    };
    document.addEventListener("focusin", focus);
    document.addEventListener("select", rememberInput);
    document.addEventListener("selectionchange", rememberInput);
    document.addEventListener("pointerdown", userIntent, true);
    document.addEventListener("keydown", userIntent, true);
    document.addEventListener("wheel", wheel, { passive: true });
    return () => {
      closed = true; owner.current = null; input.current = null;
      document.removeEventListener("focusin", focus);
      document.removeEventListener("select", rememberInput);
      document.removeEventListener("selectionchange", rememberInput);
      document.removeEventListener("pointerdown", userIntent, true);
      document.removeEventListener("keydown", userIntent, true);
      document.removeEventListener("wheel", wheel);
    };
  }, [runtime]);
  useLayoutEffect(() => {
    if (!taskKey) return;
    const resource = runtime.resource("home"), lease = resource.capture(), context = runtime.capture();
    const main = document.querySelector<HTMLElement>('main[aria-label="Workspace content"]');
    owner.current = { key: taskKey, current: () => runtime.isCurrent(context), main };
    const saved = runtime.selection.snapshot().scroll[taskKey];
    if (main) main.scrollTo(saved?.left ?? 0, saved?.top ?? 0);
    else window.scrollTo(saved?.left ?? 0, saved?.top ?? 0);
    // Returning from another module remounts this task. Panels that settle after the
    // first frame shift the page. Hold the restored position until layout settles,
    // unless the participant has moved on.
    let settle: ResizeObserver | undefined, settleTimer: number | undefined, holding = false;
    const hold = () => { if (holding && main && saved && (main.scrollTop !== saved.top || main.scrollLeft !== saved.left)) main.scrollTo(saved.left, saved.top); };
    const settled = () => { holding = false; settle?.disconnect(); settle = undefined; if (settleTimer !== undefined) clearTimeout(settleTimer); main?.removeEventListener("scroll", hold); for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) document.removeEventListener(type, settled, true); };
    if (main && saved && (saved.top || saved.left)) {
      holding = true;
      settle = new ResizeObserver(hold);
      for (const child of main.children) settle.observe(child);
      main.addEventListener("scroll", hold, { passive: true });
      for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) document.addEventListener(type, settled, true);
      settleTimer = window.setTimeout(settled, 1500);
    }
    const previous = input.current, query = document.getElementById("home-query");
    if (previous?.key === taskKey && previous.current() && query instanceof HTMLInputElement && document.activeElement === document.body) {
      query.focus({ preventScroll: true });
      query.setSelectionRange(previous.start, previous.end);
      input.current = previous;
    } else if (previous && (previous.key !== taskKey || !previous.current())) input.current = null;
    const positionNow = () => ({ left: main?.scrollLeft ?? window.scrollX, top: main?.scrollTop ?? window.scrollY });
    let position = positionNow(), scheduled: number | undefined, closed = false;
    const flush = () => { if (lease.isCurrent()) runtime.selection.rememberScroll(taskKey, position); };
    // An explicit capture is where the participant left. Layout shifts while a
    // destination opens can move the page; only their own later input replaces it.
    let pinned = false;
    const unpin = () => { pinned = false; };
    const current = () => { position = positionNow(); pinned = true; flush(); };
    const scroll = () => {
      if (pinned || holding) return;
      position = positionNow();
      if (scheduled !== undefined) return;
      scheduled = requestAnimationFrame(() => { scheduled = undefined; flush(); });
    };
    const target = main ?? window;
    const close = () => {
      if (closed) return;
      closed = true;
      if (scheduled !== undefined) cancelAnimationFrame(scheduled);
      settled();
      for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) document.removeEventListener(type, unpin, true);
      flush(); target.removeEventListener("scroll", scroll);
      if (capture.current === current) capture.current = null;
    };
    capture.current = current; target.addEventListener("scroll", scroll, { passive: true });
    for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) document.addEventListener(type, unpin, true);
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
