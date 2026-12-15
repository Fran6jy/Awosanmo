import { createContext, lazy, Suspense, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * Multitasking desktop. Files, Music and Settings open as real windows on the desktop instead of
 * separate pages: several can be open at once, they stay mounted while you switch (so music keeps
 * playing), and the yellow button parks a window in the dock exactly as you left it.
 *
 * The URL names the focused app (/files, /music, /system); "/" means the desktop has focus. On phones
 * only the focused app shows, full screen, like iOS; the others stay alive in the background.
 */
export type AppId = "files" | "music" | "system" | "viewer";
export const APP_IDS: AppId[] = ["files", "music", "system", "viewer"];
/** /files, /music, /system, or /view/:fileId (the file preview window). */
export const appFromPath = (pathname: string): AppId | null => {
  const first = pathname.split("/")[1];
  if (first === "view") return pathname.split("/")[2] ? "viewer" : null;
  return (APP_IDS as string[]).includes(first) && first !== "viewer" ? (first as AppId) : null;
};
const paramFromPath = (pathname: string) => (pathname.startsWith("/view/") ? pathname.split("/")[2] : undefined);
const pathOf = (win: { id: AppId; param?: string }) => (win.id === "viewer" ? `/view/${win.param ?? ""}` : `/${win.id}`);

type Win = { id: AppId; param?: string; minimized: boolean; zoomed: boolean; x: number; y: number; w: number; h: number };
type State = { wins: Win[] }; // array order is stacking order: last is on top

const GEOMETRY_KEY = (id: AppId) => `awosanmo-window-${id}`;
const SESSION_KEY = "awosanmo-open-windows";
const MENU_BAR = 46, DOCK_SPACE = 96;

function defaultGeometry(id: AppId, index: number) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const size: Record<AppId, [number, number]> = { files: [1120, 700], music: [1040, 640], system: [920, 600], viewer: [1000, 680] };
  const w = Math.min(size[id][0], vw - 80), h = Math.min(size[id][1], vh - MENU_BAR - DOCK_SPACE - 20);
  return fitAboveDock({ x: Math.round((vw - w) / 2) + index * 28, y: MENU_BAR + 16 + index * 28, w, h });
}
function clampGeometry(g: { x: number; y: number; w: number; h: number }) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const w = Math.max(520, Math.min(g.w, vw - 16)), h = Math.max(360, Math.min(g.h, vh - MENU_BAR - 8));
  return { w, h, x: Math.max(-w + 120, Math.min(g.x, vw - 120)), y: Math.max(MENU_BAR, Math.min(g.y, vh - 60)) };
}
/** Keep a window's bottom edge above the dock: move it up first, then shrink it if it is still too tall. */
function fitAboveDock(g: { x: number; y: number; w: number; h: number }) {
  const limit = window.innerHeight - DOCK_SPACE;
  let { y, h } = g;
  if (y + h > limit) y = Math.max(MENU_BAR + 8, limit - h);
  if (y + h > limit) h = Math.max(360, limit - y);
  return { ...g, y, h };
}
function savedGeometry(id: AppId) {
  try {
    const raw = JSON.parse(localStorage.getItem(GEOMETRY_KEY(id)) ?? "null");
    return raw && typeof raw.w === "number" && typeof raw.x === "number" ? fitAboveDock(clampGeometry(raw)) : null;
  } catch { return null; }
}

let state: State = { wins: [] };
try {
  const ids = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "[]") as AppId[];
  state = { wins: ids.filter(id => APP_IDS.includes(id)).map((id, i) => ({ id, minimized: true, zoomed: false, ...(savedGeometry(id) ?? defaultGeometry(id, i)) })) };
} catch { /* start empty */ }
const listeners = new Set<() => void>();
function set(next: State) {
  state = next;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(next.wins.filter(w => w.id !== "viewer").map(w => w.id)));
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const useWindows = () => useSyncExternalStore(subscribe, () => state);

// Windows opened while the browser was small keep that size, so refit them when it grows.
window.addEventListener("resize", () => {
  if (window.innerWidth < 1024 || !state.wins.length) return;
  let changed = false;
  const wins = state.wins.map((w, i) => {
    const g = savedGeometry(w.id) ?? (w.w < 520 || w.h < 360 ? defaultGeometry(w.id, i) : fitAboveDock(clampGeometry(w)));
    if (g.x === w.x && g.y === w.y && g.w === w.w && g.h === w.h) return w;
    changed = true;
    return { ...w, x: g.x, y: g.y, w: g.w, h: g.h };
  });
  if (changed) set({ wins });
});

function openOrFocus(id: AppId, param?: string) {
  const existing = state.wins.find(w => w.id === id);
  if (existing && state.wins[state.wins.length - 1] === existing && !existing.minimized && existing.param === param) return;
  const win: Win = existing ? { ...existing, param: param ?? existing.param, minimized: false } : { id, param, minimized: false, zoomed: false, ...(savedGeometry(id) ?? defaultGeometry(id, state.wins.length)) };
  set({ wins: [...state.wins.filter(w => w.id !== id), win] });
}
function update(id: AppId, patch: Partial<Win>, persist = false) {
  set({ wins: state.wins.map(w => (w.id === id ? { ...w, ...patch } : w)) });
  const win = state.wins.find(w => w.id === id);
  if (persist && win) localStorage.setItem(GEOMETRY_KEY(id), JSON.stringify({ x: win.x, y: win.y, w: win.w, h: win.h }));
}
/** The window to focus once `id` goes away: the topmost one still on screen. */
const nextPath = (without: AppId) => {
  const next = [...state.wins].reverse().find(w => w.id !== without && !w.minimized);
  return next ? pathOf(next) : "/";
};

type Actions = { close: () => void; minimize: () => void; zoom: () => void };
const WindowActionsContext = createContext<Actions | null>(null);
export const useWindowActions = () => useContext(WindowActionsContext);
/** True inside a window: pages then render only their content, not a whole desktop of their own. */
export const InWindowContext = createContext(false);

/** Close or minimise whichever window has focus (menu bar ⌘W / ⌘M). */
export function useFocusedWindowCommands() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const focused = appFromPath(pathname);
  return {
    focused,
    close: () => { if (!focused) return; const to = nextPath(focused); set({ wins: state.wins.filter(w => w.id !== focused) }); navigate(to); },
    minimize: () => { if (!focused) return; const to = nextPath(focused); update(focused, { minimized: true }); navigate(to); },
  };
}

const FilesPage = lazy(() => import("../pages/FilesPage").then(m => ({ default: m.FilesPage })));
const MusicPage = lazy(() => import("../pages/MusicPage").then(m => ({ default: m.MusicPage })));
const SystemPage = lazy(() => import("../pages/SystemPage").then(m => ({ default: m.SystemPage })));
const FileViewer = lazy(() => import("../pages/FileViewer").then(m => ({ default: m.FileViewer })));
const APPS: Record<AppId, { title: string; render: (win: Win) => ReactNode }> = {
  files: { title: "Files", render: () => <FilesPage /> },
  music: { title: "Music", render: () => <MusicPage /> },
  system: { title: "Settings", render: () => <SystemPage /> },
  viewer: { title: "Preview", render: win => <FileViewer fileId={win.param} /> },
};

export function WindowLayer() {
  const { pathname } = useLocation();
  const focused = appFromPath(pathname);
  const { wins } = useWindows();
  // The URL is the source of truth for focus: visiting /music opens (or restores) Music on top.
  const param = paramFromPath(pathname);
  useEffect(() => { if (focused) openOrFocus(focused, param); }, [focused, param]);
  useEffect(() => {
    document.documentElement.classList.toggle("app-focused", Boolean(focused));
    return () => document.documentElement.classList.remove("app-focused");
  }, [focused]);
  return (
    <div className="window-layer">
      {wins.map((win, index) => <AppWindow key={win.id} win={win} z={index} focused={win.id === focused} />)}
    </div>
  );
}

const RESIZE_HANDLES = ["n", "e", "s", "w", "ne", "nw", "se", "sw"];

function AppWindow({ win, z, focused }: { win: Win; z: number; focused: boolean }) {
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const desktop = () => window.matchMedia("(min-width: 1024px)").matches;
  const focus = () => { if (!focused) navigate(pathOf(win)); };

  const actions: Actions = {
    close: () => {
      ref.current?.classList.add("is-closing");
      window.setTimeout(() => { const to = focused ? nextPath(win.id) : null; set({ wins: state.wins.filter(w => w.id !== win.id) }); if (to) navigate(to); }, 150);
    },
    minimize: () => {
      ref.current?.classList.add("is-minimizing");
      window.setTimeout(() => { ref.current?.classList.remove("is-minimizing"); const to = focused ? nextPath(win.id) : null; update(win.id, { minimized: true }); if (to) navigate(to); }, 360);
    },
    zoom: () => update(win.id, { zoomed: !win.zoomed }),
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onDown = (event: PointerEvent) => {
      focus();
      if (event.button !== 0 || !desktop()) return;
      const target = event.target as HTMLElement;
      const handle = target.closest<HTMLElement>("[data-resize]");
      const bar = !handle && target.closest(".finder-titlebar") && !target.closest("button,a,input,select,textarea,form,[role=tab]");
      if (!handle && !bar) return;
      if (win.zoomed && bar) return;
      event.preventDefault();
      const start = { px: event.clientX, py: event.clientY, x: win.x, y: win.y, w: win.w, h: win.h };
      const dir = handle?.dataset.resize ?? "";
      let next = start;
      document.documentElement.classList.add(handle ? "window-resizing" : "window-dragging");
      const onMove = (move: PointerEvent) => {
        const dx = move.clientX - start.px, dy = move.clientY - start.py;
        let { x, y, w, h } = start;
        if (!handle) { x += dx; y += dy; }
        else {
          if (dir.includes("e")) w += dx;
          if (dir.includes("s")) h += dy;
          if (dir.includes("w")) { w -= dx; x += dx; }
          if (dir.includes("n")) { h -= dy; y += dy; }
          // Stop at the minimum size without the far edge sliding.
          if (w < 520) { if (dir.includes("w")) x -= 520 - w; w = 520; }
          if (h < 360) { if (dir.includes("n")) y -= 360 - h; h = 360; }
        }
        next = { ...start, ...clampGeometry({ x, y, w, h }) };
        // Resizing downwards stops at the dock (dragging a window can still tuck it behind, as on a Mac).
        if (handle && dir.includes("s")) next.h = Math.max(360, Math.min(next.h, window.innerHeight - DOCK_SPACE - next.y));
        el.style.left = `${next.x}px`; el.style.top = `${next.y}px`; el.style.width = `${next.w}px`; el.style.height = `${next.h}px`;
      };
      const onUp = () => {
        document.documentElement.classList.remove("window-resizing", "window-dragging");
        window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
        update(win.id, { x: next.x, y: next.y, w: next.w, h: next.h }, true);
      };
      window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
    };
    const onDouble = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest(".finder-titlebar") && !target.closest("button,a,input,select,textarea,form")) actions.zoom();
    };
    el.addEventListener("pointerdown", onDown); el.addEventListener("dblclick", onDouble);
    return () => { el.removeEventListener("pointerdown", onDown); el.removeEventListener("dblclick", onDouble); };
  });

  const style = win.zoomed
    ? { zIndex: 10 + z }
    : { zIndex: 10 + z, left: win.x, top: win.y, width: win.w, height: win.h };
  return (
    <WindowActionsContext.Provider value={actions}>
      <InWindowContext.Provider value={true}>
        <div ref={ref} style={style} aria-label={`${APPS[win.id].title} window`}
          className={`app-window app-window-${win.id} ${focused ? "is-focused" : ""} ${win.minimized ? "is-minimized" : ""} ${win.zoomed ? "is-zoomed" : ""}`}>
          {!win.zoomed && RESIZE_HANDLES.map(dir => <span key={dir} data-resize={dir} className={`win-resize win-resize-${dir}`} aria-hidden="true" />)}
          <Suspense fallback={<div className="app-window-loading" />}>{APPS[win.id].render(win)}</Suspense>
        </div>
      </InWindowContext.Provider>
    </WindowActionsContext.Provider>
  );
}
