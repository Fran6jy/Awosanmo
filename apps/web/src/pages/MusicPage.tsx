import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { rankFiles } from "../lib/fuzzySearch";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, Library, Settings2, CheckCircle2, Clock3, Download, ExternalLink, FolderOpen, Loader2, MoreHorizontal, Music2, Pause, Play, RotateCcw, Search, SkipBack, SkipForward, Square, Trash2, Upload, Volume2, X } from "lucide-react";
import { Shell, WindowControls } from "../components/Shell";
import { ContextMenu, type MenuItem } from "../components/ContextMenu";
import { OpenStreamWithModal } from "../components/OpenStreamWithModal";
import { API_URL, api, authenticatedFetch, token } from "../lib/api";

type Track = { title: string; artists: string[]; album: string; albumArtist: string; durationMs?: number; isrc?: string; sourceUrl?: string; coverArtUrl?: string };
type LibraryTrack = { id: string; folderId: string; name: string; title: string; artist: string; album: string; size: number; duration?: number | null; bitDepth: number | null; sampleRate: number | null; codec?: string; bitRate?: number | null };
type Job = { id: string; status: "queued" | "running" | "paused" | "stopping" | "done" | "failed" | "cancelled"; url: string | null; title: string | null; artist: string | null; cover: string | null; provider: string | null; items: number; completed: number; createdAt: number | null; startedAt: number | null; finishedAt: number | null; error: string | null; fileIds: string[]; inLibrary: boolean };
type Tab = "discover" | "library" | "queue" | "settings";
type Registry = { extensions: { id: string; display_name: string; category: string }[] };
const DEFAULT_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry-python.json";
const LEGACY_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json";
const initialRegistry = localStorage.getItem("music-registry-url") && localStorage.getItem("music-registry-url") !== LEGACY_REGISTRY ? localStorage.getItem("music-registry-url")! : DEFAULT_REGISTRY;
const tabs: { id: Tab; label: string; icon: typeof Search }[] = [{ id: "discover", label: "Discover", icon: Search }, { id: "library", label: "Library", icon: Library }, { id: "queue", label: "Downloads", icon: Download }, { id: "settings", label: "Settings", icon: Settings2 }];
const primary = "music-primary inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const secondary = "music-secondary inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45";
const isUrl = (value: string) => /^https:\/\/(?:open\.spotify\.com|music\.youtube\.com|(?:www\.)?(?:deezer\.com|tidal\.com|qobuz\.com))\//i.test(value);
const ago = (epoch?: number | null) => { if (!epoch) return ""; const s = Math.max(0, Date.now() / 1000 - epoch); return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };
const elapsed = (from?: number | null) => from ? time(Date.now() / 1000 - from) : "";
const providerName = (id?: string | null) => id ? id.replace(/^ext:/, "").replace(/-web$/, "").replace(/^\w/, c => c.toUpperCase()) : "";
const jobTitle = (job: Job) => job.title ?? job.url?.replace(/^https:\/\/(www\.)?/, "") ?? "Music download";
const time = (seconds?: number | null) => seconds && Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "—";

function Cover({ id, src, large = false }: { id?: string; src?: string; large?: boolean }) {
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    if (src || !id) return;
    let active = true;
    let objectUrl: string | null = null;
    void authenticatedFetch(`/api/music/library/${id}/cover`).then(async response => {
      if (!response.ok || !active) return;
      objectUrl = URL.createObjectURL(await response.blob());
      if (active) setCover(objectUrl);
    }).catch(() => undefined);
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, src]);
  return src || cover ? <img src={src || cover || undefined} alt="" className={`${large ? "aspect-square w-full rounded-xl" : "h-11 w-11 rounded-lg"} shrink-0 object-cover shadow-sm`} loading="lazy" /> : <span className={`grid ${large ? "aspect-square w-full rounded-xl" : "h-11 w-11"} shrink-0 place-items-center rounded-lg bg-blue-100 text-blue-600`}><Music2 className="h-5 w-5" /></span>;
}
function QualityBadge({ track, compact = false }: { track: LibraryTrack; compact?: boolean }) {
  const label = track.codec && track.codec !== "flac" ? `${track.codec.toUpperCase()}${track.bitRate ? ` · ${Math.round(track.bitRate / 1000)} kbps` : ""}` : track.bitDepth && track.sampleRate ? `${track.bitDepth}-BIT / ${track.sampleRate / 1000} KHZ FLAC` : "FLAC · unverified";
  return <span className={`music-quality inline-block max-w-full truncate rounded-md px-1.5 py-0.5 font-semibold ${compact ? "text-[9px]" : "text-[10px]"}`}>{label}</span>;
}
function TableHeader() { return <div className="music-grid music-table-head border-y px-5 py-3 text-[10px] font-bold uppercase"><span>Track</span><span>Album</span><span>Quality</span><span>Duration</span><span className="text-right">Actions</span></div>; }
function QueueSection({ label, children }: { label: string; children: ReactNode }) {
  return <section><h2 className="music-table-head border-y px-5 py-2 text-[10px] font-bold uppercase tracking-wide">{label}</h2><ul>{children}</ul></section>;
}
function QueueStatus({ job, position }: { job: Job; position?: number }) {
  const via = job.provider ? ` via ${providerName(job.provider)}` : "";
  switch (job.status) {
    case "running": return <span className="music-pending music-chip"><Loader2 className="h-3 w-3 animate-spin" />Finding the best source · {elapsed(job.startedAt)}</span>;
    case "queued": return <span className="music-chip music-neutral"><Clock3 className="h-3 w-3" />{position ? `Waiting · ${position} ahead` : "Starting…"}</span>;
    case "paused": return <span className="music-chip music-neutral"><Pause className="h-3 w-3" />Paused</span>;
    case "stopping": return <span className="music-chip music-warn"><Loader2 className="h-3 w-3 animate-spin" />Taking too long, stopping…</span>;
    case "done": return job.inLibrary ? <span className="music-ok music-chip"><CheckCircle2 className="h-3 w-3" />In your Library{via}</span> : <span className="music-pending music-chip"><Loader2 className="h-3 w-3 animate-spin" />Verifying &amp; adding to Library{via}</span>;
    case "failed": return <span className="music-error music-chip"><AlertTriangle className="h-3 w-3" />{job.error ?? "Couldn’t download"}</span>;
    default: return <span className="music-chip music-warn"><Square className="h-3 w-3" />Stopped</span>;
  }
}
function QueueRow({ job, position, children }: { job: Job; position?: number; children: ReactNode }) {
  const active = job.status === "running";
  return <li className={`music-queue-row relative flex flex-wrap items-center gap-3 border-b px-5 py-3 ${active ? "is-active" : ""}`}>
    <Cover src={job.cover ?? undefined} />
    <div className="min-w-0 flex-1"><strong className="block truncate text-sm" title={job.url ?? undefined}>{jobTitle(job)}</strong><small className="music-muted block truncate">{[job.artist, job.items > 1 ? `${job.completed}/${job.items} tracks` : null, ["done", "failed", "cancelled"].includes(job.status) ? ago(job.finishedAt) : null].filter(Boolean).join(" · ")}</small><div className="mt-1.5"><QueueStatus job={job} position={position} /></div></div>
    <div className="flex items-center gap-2">{children}</div>
    {active && <span className="music-indeterminate" aria-hidden="true" />}
  </li>;
}
function Empty({ children }: { children: ReactNode }) { return <p className="music-muted px-5 py-12 text-center text-sm">{children}</p>; }

export function MusicPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [tab, setTab] = useState<Tab>("discover");
  const [input, setInput] = useState("");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [selected, setSelected] = useState<Track | null>(null);
  const [downloadQuality, setDownloadQuality] = useState<"LOSSLESS" | "HI_RES_LOSSLESS">("HI_RES_LOSSLESS");
  const [allowLossy, setAllowLossy] = useState(() => localStorage.getItem("music-allow-lossy") === "true");
  const [searchSource, setSearchSource] = useState<"all" | "deezer" | "spotify" | "tidal" | "youtube" | "archive">("all");
  const [message, setMessage] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [playing, setPlaying] = useState<LibraryTrack | null>(null);
  const [openWith, setOpenWith] = useState<{ src: string; title: string } | null>(null);
  const { pathname } = useLocation();
  const [isPhone, setIsPhone] = useState(() => window.matchMedia("(max-width: 1023px)").matches);
  // The list being played through, and the next song's address fetched ahead so a locked phone can move on.
  const queueRef = useRef<LibraryTrack[]>([]);
  const latest = useRef("");
  const upNext = useRef<{ id: string; src: string } | null>(null);
  const [paused, setPaused] = useState(true);
  const [position, setPosition] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [registryInput, setRegistryInput] = useState(initialRegistry);
  const [registryUrl, setRegistryUrl] = useState(initialRegistry);
  const [installing, setInstalling] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [importMessage, setImportMessage] = useState("");
  const authed = Boolean(token());
  const mornye = useQuery({ queryKey: ["music-mornye-status"], queryFn: () => api<{ connected: boolean; providers: { provider: string; installed: boolean }[] }>("/api/music/mornye/status"), enabled: authed, retry: false, refetchInterval: 10_000 });
  const downloads = useQuery({ queryKey: ["music-downloads"], queryFn: () => api<{ jobs: Job[] }>("/api/music/mornye/downloads"), enabled: authed && mornye.data?.connected === true, refetchInterval: 3000 });
  const library = useQuery({ queryKey: ["music-library"], queryFn: () => api<LibraryTrack[]>("/api/music/library"), enabled: authed, refetchInterval: 5000 });
  // Library filter: words in any order, typo-tolerant, best match first (title, artist, album).
  const libraryTracks = useMemo(() => {
    const all = library.data ?? [];
    if (!libraryQuery.trim()) return all;
    return rankFiles(all.map(t => ({ ...t, name: `${t.title} ${t.artist}`, path: t.album, media_kind: null })), libraryQuery, 1000);
  }, [library.data, libraryQuery]);
  const search = useQuery({ queryKey: ["music-search", submitted, searchSource], queryFn: () => api<Track[]>(`/api/music/search?q=${encodeURIComponent(submitted)}&source=${searchSource}`), enabled: authed && Boolean(submitted) });
  const registry = useQuery({ queryKey: ["music-registry", registryUrl], queryFn: () => api<Registry>(`/api/music/registry?url=${encodeURIComponent(registryUrl)}`), enabled: authed && tab === "settings" });
  const imports = useQuery({ queryKey: ["music-imports"], queryFn: () => api<{ id: string; metadata_json: string; status: string; error?: string }[]>("/api/music/imports"), enabled: authed && tab === "settings", refetchInterval: 3000 });
  const jobs = downloads.data?.jobs ?? [];
  const activeJobs = jobs.filter(job => ["queued", "running", "paused", "stopping"].includes(job.status));
  const finishedJobs = jobs.filter(job => ["done", "failed", "cancelled"].includes(job.status));
  const running = jobs.find(job => job.status === "running");
  const [, tick] = useState(0);
  useEffect(() => { if (!running) return; const timer = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(timer); }, [running]);
  useEffect(() => { setMessage(""); setMenu(null); }, [tab]);
  useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(""), 6000); return () => clearTimeout(timer); }, [message]);
  // When a download lands in the Library, refresh it right away instead of waiting for the next poll.
  const landed = jobs.filter(job => job.inLibrary).map(job => job.id).join();
  useEffect(() => { if (landed) void qc.invalidateQueries({ queryKey: ["music-library"] }); }, [landed, qc]);
  const installedCount = mornye.data?.providers.filter(provider => provider.installed).length ?? 0;
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setIsPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  // Phones use their own volume buttons, so the slider is hidden there.
  useEffect(() => { if (audioRef.current) audioRef.current.volume = isPhone ? 1 : volume; }, [volume, isPhone]);
  // Starting a video or another sound pauses the music.
  useEffect(() => {
    const onPlay = (event: Event) => { if (event.target !== audioRef.current) audioRef.current?.pause(); };
    document.addEventListener("play", onPlay, true);
    return () => document.removeEventListener("play", onPlay, true);
  }, []);
  // The phone player floats above the tab bar on every page except previews.
  const showMini = Boolean(playing) && isPhone && !pathname.startsWith("/view/");
  useEffect(() => {
    document.documentElement.classList.toggle("has-mini-player", showMini);
    return () => document.documentElement.classList.remove("has-mini-player");
  }, [showMini]);
  const [archivePending, setArchivePending] = useState("");
  async function queueDownload(url: string) {
    if (url.startsWith("https://archive.org/download/")) {
      setArchivePending(url);
      try {
        const result = await api<{ title: string }>("/api/music/archive/downloads", { method: "POST", body: JSON.stringify({ url }) });
        setMessage(result.title + " downloaded and verified. Library indexing may take 30 seconds.");
      } catch (error) { setMessage(error instanceof Error ? error.message : "Archive download failed"); }
      finally { setArchivePending(""); }
      return;
    }
    try {
      await api("/api/music/mornye/downloads", { method: "POST", body: JSON.stringify({ url, quality: downloadQuality, allowLossy }) });
      setMessage("Download added to the queue."); setTab("queue"); setInput("");
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not start download"); }
  }
  async function clearFinishedDownloads(ids?: string[]) {
    try {
      const result = await api<{ cleared: number }>("/api/music/mornye/downloads/finished", { method: "DELETE", body: JSON.stringify(ids ? { ids } : {}) });
      if (!ids) setMessage(`Cleared ${result.cleared} finished ${result.cleared === 1 ? "download" : "downloads"}. Your music files are safe.`);
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not clear downloads"); }
  }
  async function stopDownload(job: Job) {
    try { await api(`/api/music/mornye/downloads/${encodeURIComponent(job.id)}/cancel`, { method: "POST" }); await downloads.refetch(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not stop download"); }
  }
  async function retryCdLossless(job: Job) {
    const url = job.url;
    if (!url) return;
    try {
      // The server hides the old attempt once the same link is queued again, so the row is replaced, not duplicated.
      await api("/api/music/mornye/downloads", { method: "POST", body: JSON.stringify({ url, quality: "LOSSLESS", allowLossy }) });
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not retry download"); }
  }
  function submitInput() {
    const value = input.trim();
    if (!value) return;
    setMessage("");
    if (value.startsWith("https://archive.org/details/")) { setSearchSource("archive"); setSubmitted(value); setTab("discover"); }
    else if (isUrl(value)) void queueDownload(value);
    else { setSubmitted(value); setTab("discover"); }
  }
  async function streamFor(track: LibraryTrack) {
    const { streamToken } = await api<{ streamToken: string }>(`/api/stream-token/${track.id}`, { method: "POST" });
    return `${API_URL}/api/stream/${track.id}?st=${encodeURIComponent(streamToken)}`;
  }
  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setPaused(true)); else audio.pause();
  }
  async function start(track: LibraryTrack) {
    const audio = audioRef.current;
    if (!audio) return;
    // iPhones only allow sound that starts from the tap itself. load() here unlocks the player before the request below.
    audio.pause(); audio.load();
    setPlaying(track); setPosition(0);
    latest.current = track.id;
    try {
      const src = upNext.current?.id === track.id ? upNext.current.src : await streamFor(track);
      if (latest.current !== track.id) return; // another song was chosen meanwhile
      audio.src = src;
      await audio.play();
    } catch (error) {
      if (latest.current !== track.id || (error as DOMException).name === "AbortError") return;
      setPaused(true);
      if (!(error instanceof DOMException)) setMessage(error instanceof Error ? error.message : "Could not play this file");
    }
  }
  async function playTrack(track: LibraryTrack) {
    if (playing?.id === track.id && audioRef.current?.src && !audioRef.current.error) { toggle(); return; }
    queueRef.current = tab === "library" ? libraryTracks : library.data ?? [track];
    await start(track);
  }
  function neighbour(step: number) {
    const index = queueRef.current.findIndex(item => item.id === playing?.id);
    return index < 0 ? undefined : queueRef.current[index + step];
  }
  function skip(step: number) {
    const audio = audioRef.current;
    const track = neighbour(step);
    if (step < 0 && audio && (audio.currentTime > 3 || !track)) { audio.currentTime = 0; return; }
    if (track) void start(track);
  }
  // Lock screen title, cover and buttons.
  const controls = useRef({ toggle, skip });
  controls.current = { toggle, skip };
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!playing) { if (session) session.metadata = null; return; }
    let active = true;
    const next = neighbour(1);
    upNext.current = null;
    if (next) void streamFor(next).then(src => { if (active) upNext.current = { id: next.id, src }; }).catch(() => undefined);
    if (session && "MediaMetadata" in window) {
      const details = { title: playing.title, artist: playing.artist, album: playing.album };
      session.metadata = new MediaMetadata(details);
      void authenticatedFetch(`/api/music/library/${playing.id}/cover`).then(async response => {
        if (!response.ok) return;
        const blob = await response.blob();
        const reader = new FileReader();
        reader.onload = () => { if (active) session.metadata = new MediaMetadata({ ...details, artwork: [{ src: String(reader.result), type: blob.type }] }); };
        reader.readAsDataURL(blob);
      }).catch(() => undefined);
      const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
        ["play", () => { void audioRef.current?.play(); }], ["pause", () => audioRef.current?.pause()],
        ["previoustrack", () => controls.current.skip(-1)], ["nexttrack", () => controls.current.skip(1)],
        ["seekto", details => { if (audioRef.current && details.seekTime != null) audioRef.current.currentTime = details.seekTime; }],
      ];
      for (const [action, handler] of handlers) { try { session.setActionHandler(action, handler); } catch { /* not supported here */ } }
    }
    return () => { active = false; };
  }, [playing?.id]);
  async function showOpenWith(track: LibraryTrack) {
    try { setOpenWith({ src: await streamFor(track), title: track.title }); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not open stream"); }
  }
  async function downloadFile(track: LibraryTrack) {
    try {
      const { downloadToken } = await api<{ downloadToken: string }>(`/api/download-token/${track.id}`, { method: "POST" });
      window.location.href = `${API_URL}/api/download/${track.id}?dt=${encodeURIComponent(downloadToken)}`;
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this file"); }
  }
  async function deleteTrack(track: LibraryTrack) {
    if (!window.confirm(`Delete ${track.name} from Music?`)) return;
    try {
      await api(`/api/music/library/${track.id}`, { method: "DELETE" });
      if (playing?.id === track.id) { latest.current = ""; audioRef.current?.pause(); audioRef.current?.removeAttribute("src"); setPlaying(null); }
      await qc.invalidateQueries({ queryKey: ["music-library"] });
      await qc.invalidateQueries({ queryKey: ["files"] });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not delete this file"); }
  }
  function openMenu(event: MouseEvent, track: LibraryTrack) {
    event.preventDefault();
    const items: MenuItem[] = [
      { label: "Play", icon: Play, onClick: () => { void playTrack(track); } },
      { label: "Open stream with…", icon: ExternalLink, onClick: () => { void showOpenWith(track); } },
      { label: "Show in Files", icon: FolderOpen, onClick: () => navigate(`/files?folderId=${encodeURIComponent(track.folderId)}`) },
      { label: "Download FLAC", icon: Download, onClick: () => { void downloadFile(track); } },
      "divider",
      { label: "Delete", icon: Trash2, danger: true, onClick: () => { void deleteTrack(track); } },
    ];
    setMenu({ x: event.clientX, y: event.clientY, items });
  }
  async function importFile() {
    if (!file || !selected) return;
    const data = new FormData(); data.append("file", file); data.append("metadata", JSON.stringify(selected));
    try {
      const response = await authenticatedFetch("/api/music/imports", { method: "POST", body: data });
      if (!response.ok) throw new Error(await response.text());
      setImportMessage("FLAC import queued for verification."); setFile(null); await imports.refetch();
    } catch (error) { setImportMessage(error instanceof Error ? error.message : "Import failed"); }
  }
  const duration = playing?.duration || audioRef.current?.duration || 1;
  const seek = (next: number) => { if (audioRef.current) audioRef.current.currentTime = next; setPosition(next); };
  if (!authed) return <Navigate to="/login" replace />;
  return <Shell>
    <section className="music-window glass mx-auto mb-24 flex w-full max-w-[1240px] flex-col overflow-hidden rounded-2xl border border-white/40 bg-white/85 shadow-2xl backdrop-blur-2xl">
      <div className="finder-titlebar music-titlebar">
        <WindowControls />
        <strong className="text-sm">Music</strong>
        <span className="justify-self-end">{mornye.data && !mornye.data.connected ? <span className="music-status rounded-full px-2 py-1 text-[11px] font-medium">Downloads offline</span> : null}</span>
      </div>
      <div className="music-layout">
        <aside className="music-sidebar" aria-label="Music views">
          <p className="music-sidebar-label">Music</p>
          {tabs.map(item => { const Icon = item.icon; return <button key={item.id} type="button" onClick={() => setTab(item.id)} aria-current={tab === item.id ? "page" : undefined} className={tab === item.id ? "is-active" : ""}><Icon className="h-4 w-4" /><span className="flex-1 text-left">{item.label}</span>{item.id === "queue" && activeJobs.length ? <span className="music-count">{activeJobs.length}</span> : item.id === "library" && library.data?.length ? <span className="music-count is-quiet">{library.data.length}</span> : null}</button>; })}
        </aside>
        <div className="music-main">
      <div className="finder-toolbar music-toolbar">
        <h1 className="music-title">{tabs.find(item => item.id === tab)?.label}</h1>
        {tab === "library" ? <div className="music-search"><label className="finder-search min-w-[180px] flex-1"><Search /><input value={libraryQuery} onChange={event => setLibraryQuery(event.target.value)} placeholder="Search your music" aria-label="Search your music" />{libraryQuery && <button type="button" className="music-search-clear" onClick={() => setLibraryQuery("")} aria-label="Clear search"><X className="h-3.5 w-3.5" /></button>}</label></div> : <form className="music-search" onSubmit={event => { event.preventDefault(); submitInput(); }}>
          <select aria-label="Search source" className={secondary} value={searchSource} onChange={event => setSearchSource(event.target.value as typeof searchSource)}><option value="all">All catalogs</option><option value="deezer">Deezer</option><option value="spotify">Spotify</option><option value="tidal">Tidal</option><option value="youtube">YouTube Music</option><option value="archive">Internet Archive</option></select>
          <label className="finder-search min-w-[180px] flex-1"><Search /><input value={input} onChange={event => setInput(event.target.value)} placeholder={searchSource === "archive" ? "Search indexed albums or paste an Archive link" : "Search or paste music link..."} aria-label="Search or paste a music URL" /></label>
          {searchSource === "archive" ? <span className="music-muted">Original audio</span> : <select aria-label="Audio quality" className={secondary} value={downloadQuality} onChange={event => setDownloadQuality(event.target.value as "LOSSLESS" | "HI_RES_LOSSLESS")}><option value="HI_RES_LOSSLESS">Hi-Res</option><option value="LOSSLESS">CD quality</option></select>}
          {isUrl(input.trim()) && <button type="submit" className={primary}><Download className="h-4 w-4" />Download</button>}
        </form>}
      </div>
      {message && <div role="status" className="music-notice mx-4 mt-3 rounded-lg px-3 py-2 text-sm">{message}<button className="ml-3 underline" onClick={() => setMessage("")}>Dismiss</button></div>}
      {tab === "discover" && <div className="music-body">
        {searchSource === "archive" && <p className="music-muted p-3 text-sm">Search indexed albums by artist or title, or paste an archive.org/details/ link. Download only recordings you have permission to save. MP3 and M4A files retain their original quality.</p>}
        {submitted && <TableHeader />}
        {search.isLoading && <Empty>Searching the catalog…</Empty>}
        {search.isError && <Empty>Search failed. Try again.</Empty>}
        {submitted && search.data?.length === 0 && <Empty>No matches found for “{submitted}”.</Empty>}
        {!submitted && <div className="music-welcome">
          <div><strong>Find something to listen to</strong><p className="music-muted">Search by song or artist, or paste a Spotify, Tidal, Qobuz or Deezer link.</p></div>
          {library.data?.length ? <><p className="music-sidebar-label">Recently added</p><div className="music-recent">{library.data.slice(0, 6).map(track => <button key={track.id} onClick={() => void playTrack(track)} className="music-recent-card" title={`Play ${track.title}`}><span className="music-cover-play"><Cover id={track.id} large /><span><Play className="h-5 w-5" /></span></span><strong>{track.title}</strong><small className="music-muted">{track.artist}</small></button>)}</div></> : null}
        </div>}
        {search.data?.map(track => {
          const match = library.data?.find(item => item.title.toLowerCase() === track.title.toLowerCase() && item.artist.toLowerCase() === track.artists[0]?.toLowerCase());
          return <div key={`${track.sourceUrl}-${track.isrc}`} className="music-row music-grid" onClick={() => setSelected(track)}>
            <div className="flex min-w-0 items-center gap-3"><Cover src={track.coverArtUrl} /><span className="min-w-0"><strong className="block truncate text-sm">{track.title}</strong><small className="music-muted block truncate">{track.artists.join(", ")}</small></span></div>
            <span className="truncate text-sm">{track.album}</span>
            <span>{match ? <QualityBadge track={match} /> : <span className="music-muted text-xs">{track.sourceUrl?.startsWith("https://archive.org/") ? track.sourceUrl.split(".").pop()?.toUpperCase() : "Catalog result"}</span>}</span>
            <span className="music-muted text-sm">{time(track.durationMs ? track.durationMs / 1000 : null)}</span>
            <div className="music-result-action flex items-center justify-end gap-2">{match ? <button className={primary} aria-label={`Play ${track.title}`} onClick={event => { event.stopPropagation(); void playTrack(match); }}><Play className="h-3.5 w-3.5" /><span>Play</span></button> : <button className={primary} disabled={!track.sourceUrl || (track.sourceUrl.startsWith("https://archive.org/") ? !!archivePending : !mornye.data?.connected) || (track.sourceUrl.startsWith("https://music.youtube.com/") && !allowLossy)} onClick={event => { event.stopPropagation(); if (track.sourceUrl) void queueDownload(track.sourceUrl); }} aria-label={`Download ${track.title}`} title={track.sourceUrl?.startsWith("https://archive.org/") ? "Download original audio" : track.sourceUrl?.startsWith("https://music.youtube.com/") ? "Download available audio quality" : "Download FLAC"}><Download className="h-3.5 w-3.5" /><span>{archivePending && archivePending === track.sourceUrl ? "Downloading…" : "Download"}</span></button>}</div>
          </div>;
        })}
      </div>}
      {tab === "library" && <div className="music-body">
        <TableHeader />
        {library.isLoading && <Empty>Loading your music…</Empty>}
        {library.isError && <Empty>Could not load your Music folder.</Empty>}
        {library.data?.length === 0 && <Empty>No FLAC files in /Music yet. Download a track to add it here.</Empty>}
        {libraryQuery.trim() && library.data?.length && !libraryTracks.length ? <Empty>No songs match “{libraryQuery}”.</Empty> : null}
        {libraryTracks.map(track => <div key={track.id} className={`music-row music-grid ${playing?.id === track.id ? "is-playing" : ""}`} onDoubleClick={() => void playTrack(track)} onContextMenu={event => openMenu(event, track)} title="Double-click to play">
          <div className="flex min-w-0 items-center gap-3"><button className="music-cover-play" onClick={() => void playTrack(track)} aria-label={`Play ${track.title}`}><Cover id={track.id} /><span>{playing?.id === track.id && !paused ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</span></button><span className="min-w-0"><strong className="block truncate text-sm" title={track.title}>{track.title}</strong><small className="music-muted flex min-w-0 items-center gap-1.5"><span className="truncate">{track.artist}</span><span className="music-quality-inline"><QualityBadge track={track} compact /></span></small></span></div>
          <span className="truncate text-sm">{track.album}</span><span><QualityBadge track={track} /></span><span className="music-muted text-sm">{time(track.duration)}</span>
          <div className="music-row-actions"><button className="music-icon-btn" onClick={() => void downloadFile(track)} aria-label={`Save ${track.title}`} title="Save FLAC"><Download className="h-4 w-4" /></button><button className="music-icon-btn" onClick={event => openMenu(event, track)} aria-label={`More actions for ${track.title}`} title="More"><MoreHorizontal className="h-4 w-4" /></button></div>
        </div>)}
      </div>}
      {tab === "queue" && <div className="music-body min-h-64">
        {finishedJobs.length > 0 && <div className="music-subbar"><span className="music-muted">Qobuz → Tidal → Deezer · one at a time</span><button className="music-textbtn" onClick={() => void clearFinishedDownloads()}>Clear {finishedJobs.length} finished</button></div>}
        {!jobs.length && <div className="flex flex-col items-center gap-3 px-5 py-14 text-center"><span className="grid h-14 w-14 place-items-center rounded-2xl bg-blue-100 text-blue-600"><Download className="h-6 w-6" /></span><strong>Nothing downloading</strong><p className="music-muted max-w-sm text-sm">Search for a track in Discover or paste a Spotify, Tidal, Qobuz, or Deezer link above.</p><button className={primary} onClick={() => setTab("discover")}><Search className="h-4 w-4" />Find music</button></div>}
        {activeJobs.length > 0 && <QueueSection label={`In progress · ${activeJobs.length}`}>{activeJobs.map((job, index) => <QueueRow key={job.id} job={job} position={index}>
          {job.status !== "stopping" && <button className={secondary} onClick={() => void stopDownload(job)} aria-label={`Stop ${jobTitle(job)}`}><Square className="h-3.5 w-3.5" />Stop</button>}
        </QueueRow>)}</QueueSection>}
        {finishedJobs.length > 0 && <QueueSection label="Recent">{finishedJobs.map(job => { const track = library.data?.find(item => job.fileIds.includes(item.id)); return <QueueRow key={job.id} job={job}>
          {track && <button className={`${primary} music-queue-play`} onClick={() => void playTrack(track)} aria-label={`Play ${track.title}`}><Play className="h-3.5 w-3.5" /><span className="music-btn-label">Play</span></button>}
          {job.inLibrary && <button className={`${secondary} hidden sm:inline-flex`} onClick={() => setTab("library")}>Library</button>}
          {["failed", "cancelled"].includes(job.status) && job.url && <button className={secondary} onClick={() => void retryCdLossless(job)}><RotateCcw className="h-3.5 w-3.5" />{job.url.startsWith("https://music.youtube.com/") ? "Retry YouTube Music" : "Retry in CD quality"}</button>}
          <button className="music-dismiss" onClick={() => void clearFinishedDownloads([job.id])} aria-label={`Remove ${jobTitle(job)} from the queue`} title="Remove from queue"><X className="h-4 w-4" /></button>
        </QueueRow>; })}</QueueSection>}
      </div>}
      {tab === "settings" && <div className="music-body space-y-6 px-5 py-5">
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Installed extensions</h2><p className="music-muted text-sm">{installedCount} packages available in the Mornye sidecar.</p></div><div className="music-ext-grid grid gap-2">{mornye.data?.providers.filter(provider => provider.installed).map(provider => <div key={provider.provider} className="music-extension rounded-lg p-3 text-sm"><strong>{provider.provider.replace(/^ext:/, "").replace(/-web$/, "").replace(/\b\w/g, char => char.toUpperCase())}</strong><small className="mt-1 block text-emerald-700">Installed in Mornye</small></div>)}</div></section>
        <section className="music-settings-card"><h2 className="font-semibold">Download preferences</h2><p className="music-muted mt-1 text-sm">Provider priority: Qobuz → Tidal → Deezer. Hi-Res Lossless falls back to CD Lossless. Actual quality is verified from each completed file.</p><label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={allowLossy} onChange={event => { setAllowLossy(event.target.checked); localStorage.setItem("music-allow-lossy", String(event.target.checked)); }} />Allow lossy fallback from YouTube Music (Opus/M4A)</label></section>
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Extension repository</h2><p className="music-muted text-sm">Python utilities and provider adapters are installed from separate Mornye registries.</p></div><form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); const url = registryInput.trim(); localStorage.setItem("music-registry-url", url); setRegistryUrl(url); }}><input className="music-field min-w-0 flex-1 rounded-lg px-3 py-2 text-sm" aria-label="Extension registry URL" value={registryInput} onChange={event => setRegistryInput(event.target.value)} /><button className={secondary}>Load registry</button></form><button className={primary} disabled={!registry.data || !mornye.data?.connected || installing} onClick={() => { setInstalling(true); void api("/api/music/registry/install", { method: "POST", body: JSON.stringify({ url: registryUrl }) }).then(async () => { setMessage("Registry installed in Mornye."); await mornye.refetch(); }).catch(error => setMessage(error instanceof Error ? error.message : "Installation failed")).finally(() => setInstalling(false)); }}>{installing ? "Installing…" : "Install registry on server"}</button>{registry.isError && <p className="text-xs text-red-600">Could not load this registry.</p>}<div className="music-ext-grid grid gap-2">{registry.data?.extensions.map(extension => { const installed = mornye.data?.providers.some(provider => provider.provider === `ext:${extension.id}` && provider.installed); return <div key={extension.id} className="music-extension rounded-lg p-3 text-sm"><strong>{extension.display_name}</strong><span className="music-muted ml-2 text-xs">{extension.category}</span><small className={`mt-1 block ${installed ? "text-emerald-700" : "text-amber-700"}`}>{installed ? "Installed" : "Not installed"}</small></div>; })}</div><p className="music-muted text-xs">{installedCount} extensions installed in Mornye.</p></section>
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Import your FLAC</h2><p className="music-muted text-sm">Select a catalog result in Discover, then import a FLAC file to verify and tag it.</p></div><div className="flex flex-wrap items-center gap-2"><input type="file" accept=".flac,audio/flac" onChange={event => setFile(event.target.files?.[0] ?? null)} aria-label="Choose FLAC file" /><button className={primary} disabled={!file || !selected} onClick={() => void importFile()}><Upload className="h-4 w-4" />Import selected track</button></div>{selected && <p className="music-muted text-xs">Selected: {selected.title} · {selected.artists.join(", ")}</p>}{importMessage && <p role="status" className="text-sm">{importMessage}</p>}{imports.data?.map(job => <div key={job.id} className="flex justify-between gap-2 border-t pt-2 text-xs"><span className="truncate">{(JSON.parse(job.metadata_json) as Track).title}</span><span>{job.status}{job.error ? ` · ${job.error}` : ""}</span></div>)}</section>
      </div>}
        </div>
      </div>
      {running && tab !== "queue" && <div className="music-progress mx-4 mb-3 flex items-center gap-3 rounded-lg px-3 py-2 text-xs"><Loader2 className="h-3.5 w-3.5 animate-spin" /><span className="min-w-0 flex-1 truncate">Downloading <strong>{jobTitle(running)}</strong>{running.artist ? ` · ${running.artist}` : ""}</span><span className="tabular-nums">{elapsed(running.startedAt)}</span><button className="font-semibold text-blue-700" onClick={() => setTab("queue")}>View queue</button></div>}
      <audio ref={audioRef} onTimeUpdate={event => setPosition(event.currentTarget.currentTime)} onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onEnded={() => { if (neighbour(1)) skip(1); else setPaused(true); }} onError={event => { if (event.currentTarget.getAttribute("src")) setMessage("This browser could not play the FLAC. Use Open stream with for VLC or another player."); }} className="hidden" />
      {playing && !isPhone && <div className="music-now-playing flex flex-wrap items-center gap-3 border-t px-4 py-3"><Cover key={playing.id} id={playing.id} /><div className="min-w-0 flex-1 sm:max-w-48"><strong className="block truncate text-xs">{playing.title}</strong><span className="music-muted block truncate text-[11px]">{playing.artist}</span><QualityBadge track={playing} compact /></div><button className={secondary} onClick={() => skip(-1)} aria-label="Previous"><SkipBack className="h-4 w-4" /></button><button className={secondary} onClick={toggle} aria-label={paused ? "Play" : "Pause"}>{paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}</button><button className={secondary} onClick={() => skip(1)} disabled={!neighbour(1)} aria-label="Next"><SkipForward className="h-4 w-4" /></button><span className="music-muted text-xs">{time(position)}</span><input aria-label="Seek" type="range" min={0} max={duration} value={position} onChange={event => seek(Number(event.target.value))} className="min-w-28 flex-1 accent-[#2563EB]" /><span className="music-muted text-xs">{time(playing.duration)}</span><Volume2 className="h-4 w-4" /><input aria-label="Volume" type="range" min={0} max={1} step={0.01} value={volume} onChange={event => setVolume(Number(event.target.value))} className="w-20 accent-[#2563EB]" /><button className={secondary} onClick={() => void showOpenWith(playing)}>Open stream with…</button></div>}
    </section>
    {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    {openWith && <OpenStreamWithModal src={openWith.src} title={openWith.title} onClose={() => setOpenWith(null)} />}
    {showMini && playing && createPortal(<div className="mini-player" role="region" aria-label="Now playing">
      <div className="mini-player-row">
        <button className="mini-player-track" onClick={() => navigate("/music")} aria-label={`${playing.title}, ${playing.artist}. Open Music`}><Cover key={playing.id} id={playing.id} /><span><strong>{playing.title}</strong><small>{playing.artist}</small></span></button>
        <button onClick={() => skip(-1)} aria-label="Previous"><SkipBack className="h-5 w-5" fill="currentColor" /></button>
        <button onClick={toggle} aria-label={paused ? "Play" : "Pause"}>{paused ? <Play className="h-6 w-6" fill="currentColor" /> : <Pause className="h-6 w-6" fill="currentColor" />}</button>
        <button onClick={() => skip(1)} disabled={!neighbour(1)} aria-label="Next"><SkipForward className="h-5 w-5" fill="currentColor" /></button>
      </div>
      <div className="mini-player-seek"><span>{time(position) === "—" ? "0:00" : time(position)}</span><input aria-label="Seek" type="range" min={0} max={duration} value={position} onChange={event => seek(Number(event.target.value))} /><span>{time(duration)}</span></div>
    </div>, document.body)}
  </Shell>;
}
