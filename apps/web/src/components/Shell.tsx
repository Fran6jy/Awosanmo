import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Files, HardDrive, LayoutGrid, Music2, Search, Server, Upload, X } from "lucide-react";
import { Logo } from "./Logo";
import { AppIcon, type AppIconName } from "./AppIcon";
import { AnimatePresence, motion } from "framer-motion";
import type { CSSProperties, ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CommandPalette } from "./CommandPalette";
import { api, authenticatedFetch, logout, token } from "../lib/api";
import { readClipboardMagnet } from "../lib/clipboard";
import { formatBytes } from "../lib/format";
import { pushToast } from "./Toast";
import { ThemeToggle } from "./ThemeToggle";
import { requestTorrentFileSelection, TorrentFilePickerHost } from "./TorrentFilePicker";

type StorageStats = { used: number; available: number; total: number; user?: { used: number; quota: number; available: number; unlimited: boolean } };
type AddTorrentResponse = { id: string; reused?: boolean; selectionRequired?: boolean };

function AddMagnet() {
  const [open, setOpen] = useState(false);
  const [magnet, setMagnet] = useState("");
  const qc = useQueryClient();
  const nav = useNavigate();
  const add = useMutation({
    mutationFn: () => api<AddTorrentResponse>("/api/torrents", { method: "POST", body: JSON.stringify({ magnetUri: magnet.trim() }) }),
    onSuccess: (result) => {
      setMagnet("");
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["torrents"] });
      pushToast({
        type: "success",
        title: result.reused ? "Torrent found" : "Magnet accepted",
        body: result.selectionRequired ? "Choose which files you want to download." : "Using the existing torrent entry."
      });
      if (result.selectionRequired) requestTorrentFileSelection(result.id);
      nav("/");
    },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not add magnet", body: e.message.slice(0, 140) }),
  });
  const saveForLater = useMutation({
    mutationFn: () => api("/api/wishlist", { method: "POST", body: JSON.stringify({ magnetUri: magnet.trim() }) }),
    onSuccess: () => { setMagnet(""); setOpen(false); qc.invalidateQueries({ queryKey: ["wishlist"] }); pushToast({ type: "success", title: "Saved to wishlist" }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not save", body: e.message.slice(0, 140) }),
  });
  async function autoPasteMagnet() {
    if (magnet.trim().startsWith("magnet:")) return;
    const next = await readClipboardMagnet();
    if (next) setMagnet(next);
  }

  return (
    <>
      <motion.button
        whileTap={{ scale: 0.98 }}
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-white shadow-sm transition hover:bg-accent2 focus:outline-none focus:ring-2 focus:ring-stream sm:px-5"
      >
        <Upload className="h-5 w-5" /> <span className="hidden sm:inline">Add magnet</span>
      </motion.button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="scrim grid place-items-center px-4"
              onClick={() => setOpen(false)}
            >
              <motion.form
                initial={{ opacity: 0, y: 16, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.98 }}
                onClick={(e) => e.stopPropagation()}
                onSubmit={(e) => { e.preventDefault(); add.mutate(); }}
                className="panel w-full max-w-lg p-6"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-bold">Add a magnet link</h2>
                  <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white" aria-label="Close">
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-1 text-sm text-slate-400">Paste a magnet URI and Awosanmo joins the swarm on your server.</p>
                <input
                  autoFocus
                  value={magnet}
                  onChange={(e) => setMagnet(e.target.value)}
                  onFocus={autoPasteMagnet}
                  onClick={autoPasteMagnet}
                  placeholder="magnet:?xt=urn:btih:…"
                  className="mt-4 min-h-12 w-full rounded-xl border border-line bg-white/[0.04] px-4 text-white outline-none focus:ring-2 focus:ring-stream"
                />
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-xl border border-line px-4 text-slate-200 transition hover:bg-white/10">Cancel</button>
                  <button type="button" onClick={() => saveForLater.mutate()} disabled={saveForLater.isPending || !magnet.trim().startsWith("magnet:")} className="min-h-11 rounded-xl border border-line px-4 font-semibold text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">
                    Save for later
                  </button>
                  <button disabled={add.isPending || !magnet.trim().startsWith("magnet:")} className="min-h-11 rounded-xl bg-accent px-5 font-bold text-white transition hover:bg-accent2 disabled:cursor-not-allowed disabled:opacity-50">
                    {add.isPending ? "Adding…" : "Join swarm"}
                  </button>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
}

function StorageQuota() {
  const authed = !!token();
  const storage = useQuery({
    queryKey: ["storage"],
    queryFn: () => api<StorageStats>("/api/storage"),
    refetchInterval: 8000,
    enabled: authed
  });
  const quota = storage.data?.user;
  const used = quota?.used ?? storage.data?.used ?? 0;
  const total = quota && !quota.unlimited ? quota.quota : storage.data?.total ?? 0;
  const available = quota && !quota.unlimited ? quota.available : storage.data?.available ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;

  return (
    <div className="storage-quota order-last w-full min-w-0 rounded-xl border border-line bg-white/5 px-3 py-2 sm:order-none sm:w-52 md:w-64">
      <div className="storage-summary flex items-center justify-between gap-3 text-xs text-slate-300">
        <span className="inline-flex items-center gap-2 font-medium"><HardDrive className="h-4 w-4 text-accent2" /> Storage</span>
        <span className="shrink-0 font-mono text-slate-400">{quota?.unlimited ? `${formatBytes(used)} used` : `${formatBytes(used)} / ${formatBytes(total)}`}</span>
      </div>
      <div className="storage-meter mt-2 h-2 overflow-hidden rounded-full bg-slate-400/25">
        <div className="h-full rounded-full bg-[#2563eb] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="storage-free mt-1 truncate text-xs text-slate-400">{storage.isLoading ? "Checking disk..." : quota?.unlimited ? `${formatBytes(storage.data?.available ?? 0)} disk free` : `${formatBytes(available)} quota free`}</p>
    </div>
  );
}

const NAV: { icon: typeof Files; href: string; label: string }[] = [
  { icon: LayoutGrid, href: "/", label: "Dashboard" },
  { icon: Files, href: "/files", label: "Files" },
  { icon: Music2, href: "/music", label: "Music" },
  { icon: Server, href: "/system", label: "System" },
];

const DOCK_ICONS: Record<string, AppIconName> = { Dashboard: "dashboard", Files: "files", Music: "music", System: "system" };

function DesktopDock() {
  const { pathname } = useLocation();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  return (
    <nav className="os-dock fixed bottom-3 left-1/2 z-40 hidden -translate-x-1/2 items-end gap-2 px-3 py-2 lg:flex" aria-label="Applications">
      <Link to="/" aria-label="Awosanmo dashboard" title="Awosanmo" className="dock-app dock-home"><Logo className="h-11 w-11" rounded="rounded-[12px]" /></Link>
      <span className="mx-0.5 h-9 w-px bg-white/15" aria-hidden="true" />
        {NAV.map(({ href, label }) => {
          const active = isActive(href);
          return (
            <Link
              key={href} to={href} aria-label={label} title={label}
              className={`dock-app dock-${label.toLowerCase()} group ${active ? "is-active" : ""}`}
            >
              <AppIcon name={DOCK_ICONS[label] ?? "dashboard"} />
              <span className="dock-tooltip">{label}</span>
              {active && <span className="dock-dot" />}
            </Link>
          );
        })}
    </nav>
  );
}

/**
 * macOS traffic lights that work: red closes the app back to the desktop, yellow minimises it into
 * the dock, green zooms every window to fill the screen (remembered) and back.
 */
const ZOOM_KEY = "awosanmo-window-zoom";
if (typeof document !== "undefined" && localStorage.getItem(ZOOM_KEY) === "1") document.documentElement.classList.add("windows-zoomed");
export function WindowControls() {
  const navigate = useNavigate();
  const leave = (kind: "close" | "minimize") => {
    const main = document.querySelector("main");
    document.documentElement.classList.add(kind === "close" ? "window-closing" : "window-minimizing");
    window.setTimeout(() => {
      document.documentElement.classList.remove("window-closing", "window-minimizing");
      navigate("/");
    }, kind === "close" ? 160 : 380);
    if (!main) navigate("/");
  };
  const zoom = () => {
    const on = document.documentElement.classList.toggle("windows-zoomed");
    localStorage.setItem(ZOOM_KEY, on ? "1" : "0");
  };
  return (
    <div className="window-controls">
      <button type="button" className="wc-close" onClick={() => leave("close")} aria-label="Close window" title="Close"><svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5m0-5l-5 5" /></svg></button>
      <button type="button" className="wc-min" onClick={() => leave("minimize")} aria-label="Minimise window" title="Minimise"><svg viewBox="0 0 12 12"><path d="M3 6h6" /></svg></button>
      <button type="button" className="wc-zoom" onClick={zoom} aria-label="Zoom window" title="Zoom"><svg viewBox="0 0 12 12"><path d="M3.2 6.8V3.2h3.6zM8.8 5.2v3.6H5.2z" /></svg></button>
    </div>
  );
}


/**
 * macOS window behaviour on desktop: drag a window by its title bar, resize it from its edges and
 * corners, double-click the title bar to zoom. Position and size are remembered per app.
 */
type Frame = { x: number; y: number; w?: number; h?: number };
function useWindowFrame(key: string | null) {
  const ref = useRef<HTMLElement>(null);
  const storageKey = key ? `awosanmo-window-${key}` : null;
  const [frame, setFrame] = useState<Frame>(() => {
    try { return (storageKey && JSON.parse(localStorage.getItem(storageKey) ?? "null")) || { x: 0, y: 0 }; } catch { return { x: 0, y: 0 }; }
  });
  useEffect(() => {
    try { setFrame((storageKey && JSON.parse(localStorage.getItem(storageKey) ?? "null")) || { x: 0, y: 0 }); } catch { setFrame({ x: 0, y: 0 }); }
  }, [storageKey]);
  const save = (next: Frame) => { setFrame(next); if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next)); };
  const desktop = () => window.matchMedia("(min-width: 1024px)").matches && !document.documentElement.classList.contains("windows-zoomed");

  useEffect(() => {
    const el = ref.current;
    if (!el || !storageKey) return;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !desktop()) return;
      const target = event.target as HTMLElement;
      const handle = target.closest<HTMLElement>("[data-resize]");
      const bar = !handle && target.closest(".finder-titlebar") && !target.closest("button,a,input,select,textarea,form,[role=tab]");
      if (!handle && !bar) return;
      event.preventDefault();
      const start = { px: event.clientX, py: event.clientY, ...frame };
      const rect = el.getBoundingClientRect();
      const baseW = frame.w ?? rect.width, baseH = frame.h ?? rect.height;
      const dir = handle?.dataset.resize ?? "";
      let next: Frame = frame;
      document.documentElement.classList.add(handle ? "window-resizing" : "window-dragging");
      const onMove = (move: PointerEvent) => {
        const dx = move.clientX - start.px, dy = move.clientY - start.py;
        if (!handle) {
          // Keep the title bar on screen, below the menu bar.
          const y = Math.max(start.y + dy, -rect.top + 34);
          next = { ...frame, x: start.x + dx, y: Math.min(y, start.y + window.innerHeight - rect.top - 60) };
        } else {
          let { x, y } = start; let w = baseW, h = baseH;
          if (dir.includes("e")) w = baseW + dx;
          if (dir.includes("s")) h = baseH + dy;
          if (dir.includes("w")) w = baseW - dx;
          if (dir.includes("n")) h = baseH - dy;
          w = Math.max(520, Math.min(w, window.innerWidth - 24));
          h = Math.max(360, Math.min(h, window.innerHeight - 60));
          // main is centred, so widening by d moves each edge by d/2: shift to keep the far edge put.
          if (dir.includes("e")) x = start.x + (w - baseW) / 2;
          if (dir.includes("w")) x = start.x - (w - baseW) / 2;
          if (dir.includes("n")) y = start.y - (h - baseH);
          next = { x, y, w, h };
        }
        setFrame(next);
      };
      const onUp = () => {
        document.documentElement.classList.remove("window-resizing", "window-dragging");
        window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
        save(next);
      };
      window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
    };
    const onDouble = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".finder-titlebar") || target.closest("button,a,input,select,textarea,form")) return;
      const on = document.documentElement.classList.toggle("windows-zoomed");
      localStorage.setItem("awosanmo-window-zoom", on ? "1" : "0");
    };
    el.addEventListener("pointerdown", onDown); el.addEventListener("dblclick", onDouble);
    return () => { el.removeEventListener("pointerdown", onDown); el.removeEventListener("dblclick", onDouble); };
  });

  const sized = Boolean(frame.w || frame.h);
  const style = storageKey ? ({ "--win-x": `${frame.x}px`, "--win-y": `${frame.y}px`, ...(frame.w ? { "--win-w": `${frame.w}px` } : {}), ...(frame.h ? { "--win-h": `${frame.h}px` } : {}) } as CSSProperties) : undefined;
  return { ref, style, sized };
}

const RESIZE_HANDLES = ["n", "e", "s", "w", "ne", "nw", "se", "sw"];

type MenuEntry = { label: string; shortcut?: string; onSelect: () => void } | "divider";
function MenuBarMenu({ label, bold, entries }: { label: ReactNode; bold?: boolean; entries: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className={`menubar-item ${bold ? "font-bold" : ""} ${open ? "is-open" : ""}`}>{label}</button>
      {open && <div role="menu" className="menubar-menu">
        {entries.map((entry, index) => entry === "divider" ? <hr key={index} /> : (
          <button key={entry.label} role="menuitem" type="button" onClick={() => { setOpen(false); entry.onSelect(); }}>
            <span>{entry.label}</span>{entry.shortcut && <kbd>{entry.shortcut}</kbd>}
          </button>
        ))}
      </div>}
    </div>
  );
}

function MenuBarClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 10_000); return () => clearInterval(timer); }, []);
  return <time dateTime={now.toISOString()} className="tabular-nums">{now.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}&nbsp;&nbsp;{now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>;
}

function MenuBar() {
  const { pathname } = useLocation();
  const nav = useNavigate();
  const page = pathname.startsWith("/files") ? "Files" : pathname.startsWith("/music") ? "Music" : pathname.startsWith("/system") ? "System" : "Finder";
  const openSearch = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next); localStorage.setItem("awosanmo-macos-theme", next);
  };
  const go: MenuEntry[] = [
    { label: "Desktop", onSelect: () => nav("/") },
    { label: "Files", onSelect: () => nav("/files") },
    { label: "Music", onSelect: () => nav("/music") },
    { label: "System", onSelect: () => nav("/system") },
  ];
  return (
    <div className="os-menubar fixed inset-x-0 top-0 z-40 hidden h-8 items-center justify-between px-2 text-[13px] lg:flex">
      <div className="flex items-center">
        <MenuBarMenu label={<Logo className="h-4 w-4" rounded="rounded-[5px]" />} entries={[
          { label: "About Awosanmo", onSelect: () => nav("/system") },
          "divider",
          { label: "System Settings…", onSelect: () => nav("/system") },
          { label: "Toggle Appearance", onSelect: toggleTheme },
          "divider",
          { label: "Lock Screen", shortcut: "⌃⌘Q", onSelect: () => { localStorage.setItem("awosanmo-locked", "1"); sessionStorage.setItem("awosanmo-lock-return", pathname); nav("/lock"); } },
          { label: "Log Out…", shortcut: "⇧⌘Q", onSelect: () => logout() },
        ]} />
        <MenuBarMenu label={page} bold entries={[{ label: `About ${page}`, onSelect: () => nav("/system") }, "divider", { label: "Close Window", shortcut: "⌘W", onSelect: () => nav("/") }]} />
        <MenuBarMenu label="File" entries={[{ label: "Open Files", onSelect: () => nav("/files") }, { label: "Open Music", onSelect: () => nav("/music") }]} />
        <MenuBarMenu label="Go" entries={go} />
        <MenuBarMenu label="Help" entries={[{ label: "Search…", shortcut: "⌘K", onSelect: openSearch }]} />
      </div>
      <div className="flex items-center gap-3 px-2">
        <button type="button" onClick={openSearch} aria-label="Search" className="menubar-item"><Search className="h-3.5 w-3.5" /></button>
        <span className="status-dot" title="Server online" />
        <MenuBarClock />
      </div>
    </div>
  );
}

// Solid glyphs, like iOS tab bars use; they match Awosanmo's own app icons.
const TAB_GLYPHS: Record<string, ReactNode> = {
  Home: <><rect x="3" y="3" width="8" height="8" rx="2.4" /><rect x="13" y="3" width="8" height="8" rx="2.4" /><rect x="3" y="13" width="8" height="8" rx="2.4" /><rect x="13" y="13" width="8" height="8" rx="2.4" /></>,
  Files: <path d="M2.5 6.5A2.5 2.5 0 0 1 5 4h4.6l2 2H19a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5z" />,
  Music: <path d="M9 17.2V6.6a1 1 0 0 1 .78-.98l9-2a1 1 0 0 1 1.22.98v11a3.2 2.7 0 1 1-1.8-2.43V7.8L10.8 9.4v8.2A3.2 2.7 0 1 1 9 17.2z" />,
  Settings: <path fillRule="evenodd" d="M10.3 2.6a1 1 0 0 1 1-.6h1.4a1 1 0 0 1 1 .6l.6 1.8 1.6.7 1.7-.9a1 1 0 0 1 1.2.2l1 1a1 1 0 0 1 .2 1.2l-.9 1.7.7 1.6 1.8.6a1 1 0 0 1 .6 1v1.4a1 1 0 0 1-.6 1l-1.8.6-.7 1.6.9 1.7a1 1 0 0 1-.2 1.2l-1 1a1 1 0 0 1-1.2.2l-1.7-.9-1.6.7-.6 1.8a1 1 0 0 1-1 .6h-1.4a1 1 0 0 1-1-.6l-.6-1.8-1.6-.7-1.7.9a1 1 0 0 1-1.2-.2l-1-1a1 1 0 0 1-.2-1.2l.9-1.7-.7-1.6-1.8-.6a1 1 0 0 1-.6-1v-1.4a1 1 0 0 1 .6-1l1.8-.6.7-1.6-.9-1.7a1 1 0 0 1 .2-1.2l1-1a1 1 0 0 1 1.2-.2l1.7.9 1.6-.7zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />,
};
const TABS = [
  { href: "/", label: "Home" },
  { href: "/files", label: "Files" },
  { href: "/music", label: "Music" },
  { href: "/system", label: "Settings" },
];

/** iOS-style tab bar for phones and tablets. Sign-out lives in Settings, as on iOS. */
function MobileNav() {
  const { pathname } = useLocation();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  return (
    <nav className="ios-tabbar lg:hidden" aria-label="Apps">
      {TABS.map(({ href, label }) => {
        const active = isActive(href);
        return (
          <Link key={href} to={href} aria-current={active ? "page" : undefined} className={active ? "is-active" : ""}>
            <svg viewBox="0 0 24 24" className="ios-tab-glyph" fill="currentColor" aria-hidden="true">{TAB_GLYPHS[label]}</svg>
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

const WallpaperContext = createContext<{ wallpaper: string | null | undefined; refreshWallpaper: () => Promise<void> }>({ wallpaper: null, refreshWallpaper: async () => {} });

// A downscaled copy of the wallpaper is cached so every screen (and the lock screen) paints the
// right image immediately instead of flashing the default one while the original downloads.
const WALLPAPER_CACHE = "awosanmo-wallpaper-cache";
let wallpaperUrl: string | null | undefined; // survives page changes within the session
export function cachedWallpaper(): string | null | undefined {
  if (wallpaperUrl !== undefined) return wallpaperUrl;
  const stored = localStorage.getItem(WALLPAPER_CACHE);
  return stored === "none" ? null : stored ?? undefined;
}
async function cacheWallpaper(blob: Blob | null) {
  if (!blob) { localStorage.setItem(WALLPAPER_CACHE, "none"); return; }
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 1600 / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    localStorage.setItem(WALLPAPER_CACHE, canvas.toDataURL("image/jpeg", 0.78));
  } catch { localStorage.removeItem(WALLPAPER_CACHE); }
}

export function useWallpaper() {
  return useContext(WallpaperContext);
}

export function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const home = pathname === "/";
  const files = pathname.startsWith("/files") || pathname.startsWith("/music") || pathname.startsWith("/system");
  const windowFrame = useWindowFrame(files ? pathname.split("/")[1] : null);
  const title = pathname.startsWith("/files") ? "Files" : pathname.startsWith("/music") ? "Music" : pathname.startsWith("/system") ? "System" : "Awosanmo";
  const [wallpaper, setWallpaper] = useState<string | null | undefined>(cachedWallpaper);
  const refreshWallpaper = useCallback(async () => {
    const response = await authenticatedFetch("/api/account/wallpaper", { cache: "no-store" });
    if (!response.ok) throw new Error("Wallpaper could not be loaded");
    const blob = response.status === 204 ? null : await response.blob();
    const previous = wallpaperUrl;
    wallpaperUrl = blob ? URL.createObjectURL(blob) : null;
    if (previous?.startsWith("blob:")) URL.revokeObjectURL(previous);
    setWallpaper(wallpaperUrl);
    void cacheWallpaper(blob);
  }, []);
  useEffect(() => {
    localStorage.removeItem("awosanmo_wallpaper");
    if (wallpaperUrl === undefined) void refreshWallpaper().catch(() => undefined);
  }, [refreshWallpaper]);
  return (
    <WallpaperContext.Provider value={{ wallpaper, refreshWallpaper }}>
    <div className="os-desktop min-h-screen overflow-x-hidden" style={wallpaper ? { backgroundImage: `linear-gradient(rgba(7, 16, 29, .04), rgba(7, 16, 29, .04)), url(${wallpaper})`, ["--wallpaper" as string]: `url(${wallpaper})` } : wallpaper === undefined ? { backgroundImage: "none", backgroundColor: "#5d6b74" } : undefined}>
      <MenuBar />
      <DesktopDock />
      <MobileNav />
      <TorrentFilePickerHost />
      <main ref={windowFrame.ref} style={windowFrame.style} className={`min-w-0 px-3 pb-24 pt-3 sm:px-4 lg:mx-auto lg:max-w-[1600px] lg:px-6 lg:pb-28 lg:pt-12 ${home ? "desktop-main" : ""} ${files ? `os-window-frame os-window-${pathname.split("/")[1]}` : ""} ${windowFrame.sized ? "win-sized" : ""}`}>
        {files && RESIZE_HANDLES.map(dir => <span key={dir} data-resize={dir} className={`win-resize win-resize-${dir}`} aria-hidden="true" />)}
        {home ? (
          <header className="desktop-utilities">
            <StorageQuota />
            <CommandPalette showTrigger={false} />
            <ThemeToggle />
          </header>
        ) : files ? null : (
          <header className="os-window glass mb-4 overflow-hidden sm:mb-5">
            <div className="window-titlebar flex min-h-12 items-center gap-3 px-4">
              <WindowControls />
              <div className="flex min-w-0 flex-1 items-center gap-3 lg:justify-center">
                <Link to="/" aria-label="Awosanmo" className="lg:hidden"><Logo className="h-9 w-9" /></Link>
                <h1 className="truncate text-sm font-semibold text-white">{title}</h1>
              </div>
            </div>
            <div className="window-toolbar flex min-w-0 flex-wrap items-center justify-end gap-2 px-3 py-3 sm:px-4">
              <StorageQuota />
              <CommandPalette showTrigger={false} />
              <ThemeToggle />
            </div>
          </header>
        )}
        {children}
      </main>
    </div>
    </WallpaperContext.Provider>
  );
}
