import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "react-router-dom";
import { Download, ExternalLink, FolderOpen, MoreHorizontal, Music2, Pause, Play, Search, Trash2, Upload, Volume2 } from "lucide-react";
import { Shell } from "../components/Shell";
import { ContextMenu, type MenuItem } from "../components/ContextMenu";
import { OpenStreamWithModal } from "../components/OpenStreamWithModal";
import { API_URL, api, authenticatedFetch, token } from "../lib/api";

type Track = { title: string; artists: string[]; album: string; albumArtist: string; durationMs?: number; isrc?: string; sourceUrl?: string; coverArtUrl?: string };
type LibraryTrack = { id: string; folderId: string; name: string; title: string; artist: string; album: string; size: number; duration?: number | null; bitDepth: number | null; sampleRate: number | null };
type Job = { id: string; status: string; error?: string | null; timed_out?: boolean; payload?: { url?: string; quality?: string; items?: number; completed_items?: number; items_detail?: { source?: string; provider?: string }[] } };
type Tab = "discover" | "library" | "queue" | "settings";
type Registry = { extensions: { id: string; display_name: string; category: string }[] };
const DEFAULT_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry-python.json";
const LEGACY_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json";
const initialRegistry = localStorage.getItem("music-registry-url") && localStorage.getItem("music-registry-url") !== LEGACY_REGISTRY ? localStorage.getItem("music-registry-url")! : DEFAULT_REGISTRY;
const tabs: { id: Tab; label: string }[] = [{ id: "discover", label: "Discover & Download" }, { id: "library", label: "Library (/Music)" }, { id: "queue", label: "Queue" }, { id: "settings", label: "Extensions & Settings" }];
const primary = "music-primary inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const secondary = "music-secondary inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45";
const isUrl = (value: string) => /^https:\/\/(?:open\.spotify\.com|(?:www\.)?(?:deezer\.com|tidal\.com|qobuz\.com))\//i.test(value);
const time = (seconds?: number | null) => seconds && Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "—";

function Cover({ id, src }: { id?: string; src?: string }) {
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
  return src || cover ? <img src={src || cover || undefined} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover shadow-sm" loading="lazy" /> : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-blue-100 text-blue-600"><Music2 className="h-5 w-5" /></span>;
}
function QualityBadge({ track, compact = false }: { track: LibraryTrack; compact?: boolean }) {
  const label = track.bitDepth && track.sampleRate ? `${track.bitDepth}-BIT / ${track.sampleRate / 1000} KHZ FLAC` : "FLAC · unverified";
  return <span className={`music-quality inline-block max-w-full truncate rounded-md px-1.5 py-0.5 font-semibold ${compact ? "text-[9px]" : "text-[10px]"}`}>{label}</span>;
}
function TableHeader() { return <div className="music-grid music-table-head border-y px-5 py-3 text-[10px] font-bold uppercase"><span>Track</span><span>Album</span><span>Quality</span><span>Duration</span><span className="text-right">Actions</span></div>; }
function Empty({ children }: { children: ReactNode }) { return <p className="music-muted px-5 py-12 text-center text-sm">{children}</p>; }

export function MusicPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [tab, setTab] = useState<Tab>("discover");
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [selected, setSelected] = useState<Track | null>(null);
  const [downloadQuality, setDownloadQuality] = useState<"LOSSLESS" | "HI_RES_LOSSLESS">("HI_RES_LOSSLESS");
  const [message, setMessage] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [playing, setPlaying] = useState<LibraryTrack | null>(null);
  const [streamSrc, setStreamSrc] = useState("");
  const [openWith, setOpenWith] = useState(false);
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
  const search = useQuery({ queryKey: ["music-search", submitted], queryFn: () => api<Track[]>(`/api/music/search?q=${encodeURIComponent(submitted)}`), enabled: authed && Boolean(submitted) });
  const registry = useQuery({ queryKey: ["music-registry", registryUrl], queryFn: () => api<Registry>(`/api/music/registry?url=${encodeURIComponent(registryUrl)}`), enabled: authed && tab === "settings" });
  const imports = useQuery({ queryKey: ["music-imports"], queryFn: () => api<{ id: string; metadata_json: string; status: string; error?: string }[]>("/api/music/imports"), enabled: authed && tab === "settings", refetchInterval: 3000 });
  const jobs = downloads.data?.jobs ?? [];
  const activeJobs = jobs.filter(job => ["queued", "running"].includes(job.status));
  const finishedJobs = jobs.filter(job => ["done", "failed", "cancelled"].includes(job.status));
  const running = jobs.find(job => job.status === "running");
  const installedCount = mornye.data?.providers.filter(provider => provider.installed).length ?? 0;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !streamSrc) return;
    audio.load();
    void audio.play().then(() => setPaused(false)).catch(() => setPaused(true));
  }, [streamSrc]);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; }, [volume]);
  async function queueDownload(url: string) {
    try {
      await api("/api/music/mornye/downloads", { method: "POST", body: JSON.stringify({ url, quality: downloadQuality }) });
      setMessage("Download added to the queue."); setTab("queue"); setInput("");
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not start download"); }
  }
  async function clearFinishedDownloads() {
    try {
      const result = await api<{ cleared: number }>("/api/music/mornye/downloads/finished", { method: "DELETE" });
      setMessage(`Cleared ${result.cleared} finished queue ${result.cleared === 1 ? "entry" : "entries"}. Your music files are safe.`);
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not clear downloads"); }
  }
  async function stopDownload(job: Job) {
    try { await api(`/api/music/mornye/downloads/${encodeURIComponent(job.id)}/cancel`, { method: "POST" }); await downloads.refetch(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not stop download"); }
  }
  async function retryCdLossless(job: Job) {
    const url = job.payload?.url;
    if (!url) return;
    try {
      await api("/api/music/mornye/downloads", { method: "POST", body: JSON.stringify({ url, quality: "LOSSLESS" }) });
      setMessage("CD Lossless retry added to the queue.");
      await downloads.refetch();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not retry download"); }
  }
  function submitInput() {
    const value = input.trim();
    if (!value) return;
    setMessage("");
    if (isUrl(value)) void queueDownload(value);
    else { setSubmitted(value); setTab("discover"); }
  }
  async function streamFor(track: LibraryTrack) {
    const { streamToken } = await api<{ streamToken: string }>(`/api/stream-token/${track.id}`, { method: "POST" });
    return `${API_URL}/api/stream/${track.id}?st=${encodeURIComponent(streamToken)}`;
  }
  async function playTrack(track: LibraryTrack) {
    try { setStreamSrc(await streamFor(track)); setPlaying(track); setPosition(0); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not play this file"); }
  }
  async function showOpenWith(track: LibraryTrack) {
    try { if (playing?.id !== track.id || !streamSrc) { setStreamSrc(await streamFor(track)); setPlaying(track); } setOpenWith(true); }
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
      if (playing?.id === track.id) { audioRef.current?.pause(); setPlaying(null); setStreamSrc(""); }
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
  if (!authed) return <Navigate to="/login" replace />;
  return <Shell>
    <section className="music-window glass mx-auto mb-24 flex w-full max-w-[1240px] flex-col overflow-hidden rounded-2xl border border-white/40 bg-white/85 shadow-2xl backdrop-blur-2xl">
      <div className="finder-titlebar music-titlebar">
        <div className="window-controls" aria-hidden="true"><span className="bg-[#ff5f57]" /><span className="bg-[#febc2e]" /><span className="bg-[#28c840]" /></div>
        <strong className="text-sm">Music</strong>
        <span className={`music-status justify-self-end whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium ${mornye.data?.connected ? "is-online" : ""}`}>{mornye.data?.connected ? `● Mornye · ${installedCount} extensions` : "○ Mornye offline"}</span>
      </div>
      <div className="music-toolbar flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <nav aria-label="Music views" className="music-tabs flex max-w-full gap-1 overflow-x-auto rounded-lg p-1">
          {tabs.map(item => <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`shrink-0 rounded-md px-3 py-2 text-xs font-semibold transition ${tab === item.id ? "is-active" : ""}`}>{item.label}{item.id === "queue" && activeJobs.length ? <span className="ml-1 rounded-full bg-white/20 px-1.5 py-0.5">{activeJobs.length}</span> : null}</button>)}
        </nav>
        <form className="flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:max-w-[650px] lg:justify-end" onSubmit={event => { event.preventDefault(); submitInput(); }}>
          <label className="finder-search min-w-[180px] flex-1"><Search /><input value={input} onChange={event => setInput(event.target.value)} placeholder="Search or paste music link..." aria-label="Search or paste a music URL" /></label>
          <select aria-label="Audio quality" className={secondary} value={downloadQuality} onChange={event => setDownloadQuality(event.target.value as "LOSSLESS" | "HI_RES_LOSSLESS")}><option value="HI_RES_LOSSLESS">Hi-Res Lossless</option><option value="LOSSLESS">CD Lossless</option></select>
          <button type="submit" disabled={!input.trim()} className={primary}>{isUrl(input.trim()) ? <Download className="h-4 w-4" /> : <Search className="h-4 w-4" />}{isUrl(input.trim()) ? "Download FLAC" : "Search"}</button>
        </form>
      </div>
      {message && <div role="status" className="music-notice mx-4 mt-3 rounded-lg px-3 py-2 text-sm">{message}<button className="ml-3 underline" onClick={() => setMessage("")}>Dismiss</button></div>}
      {tab === "discover" && <div className="music-body">
        <div className="px-5 py-5"><p className="music-eyebrow">LOSSLESS AUDIO</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Discover & Download</h1><p className="music-muted mt-1 text-sm">Search public track metadata or paste a music link to start a download.</p></div>
        <TableHeader />
        {search.isLoading && <Empty>Searching the catalog…</Empty>}
        {search.isError && <Empty>Search failed. Try again.</Empty>}
        {submitted && search.data?.length === 0 && <Empty>No matches found for “{submitted}”.</Empty>}
        {!submitted && <Empty>Search for a track or paste a Spotify, Tidal, Qobuz, or Deezer link above.</Empty>}
        {search.data?.map(track => {
          const match = library.data?.find(item => item.title.toLowerCase() === track.title.toLowerCase() && item.artist.toLowerCase() === track.artists[0]?.toLowerCase());
          return <div key={`${track.sourceUrl}-${track.isrc}`} className="music-row music-grid" onClick={() => setSelected(track)}>
            <div className="flex min-w-0 items-center gap-3"><Cover src={track.coverArtUrl} /><span className="min-w-0"><strong className="block truncate text-sm">{track.title}</strong><small className="music-muted block truncate">{track.artists.join(", ")}</small></span></div>
            <span className="truncate text-sm">{track.album}</span>
            <span>{match ? <QualityBadge track={match} /> : <span className="music-muted text-xs">Catalog result</span>}</span>
            <span className="music-muted text-sm">{time(track.durationMs ? track.durationMs / 1000 : null)}</span>
            <div className="flex items-center justify-end gap-2">{match ? <button className={primary} onClick={event => { event.stopPropagation(); void playTrack(match); }}><Play className="h-3.5 w-3.5" />Play</button> : <button className={primary} disabled={!track.sourceUrl || !mornye.data?.connected} onClick={event => { event.stopPropagation(); if (track.sourceUrl) void queueDownload(track.sourceUrl); }}><Download className="h-3.5 w-3.5" />Download FLAC</button>}</div>
          </div>;
        })}
      </div>}
      {tab === "library" && <div className="music-body">
        <div className="flex flex-wrap items-end justify-between gap-3 px-5 py-5"><div><p className="music-eyebrow">LIBRARY</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Music</h1><p className="music-muted mt-1 text-sm">Verified FLAC files indexed in Files → Music.</p></div><span className="music-muted text-sm">{library.data?.length ?? 0} tracks</span></div>
        <TableHeader />
        {library.isLoading && <Empty>Loading your music…</Empty>}
        {library.isError && <Empty>Could not load your Music folder.</Empty>}
        {library.data?.length === 0 && <Empty>No FLAC files in /Music yet. Download a track to add it here.</Empty>}
        {library.data?.map(track => <div key={track.id} className="music-row music-grid" onContextMenu={event => openMenu(event, track)}>
          <div className="flex min-w-0 items-center gap-3"><Cover id={track.id} /><span className="min-w-0"><strong className="block truncate text-sm">{track.title}</strong><small className="music-muted block truncate">{track.artist}</small></span></div>
          <span className="truncate text-sm">{track.album}</span><span><QualityBadge track={track} /></span><span className="music-muted text-sm">{time(track.duration)}</span>
          <div className="flex items-center justify-end gap-2"><button className={primary} onClick={() => void playTrack(track)}><Play className="h-3.5 w-3.5" />Play</button><button className={`${secondary} hidden sm:inline-flex`} onClick={() => void downloadFile(track)}><Download className="h-3.5 w-3.5" />Save</button><button className={secondary} onClick={event => openMenu(event, track)} aria-label={`More actions for ${track.title}`}><MoreHorizontal className="h-4 w-4" /></button></div>
        </div>)}
      </div>}
      {tab === "queue" && <div className="music-body min-h-64">
        <div className="flex flex-wrap items-end justify-between gap-3 px-5 py-5"><div><p className="music-eyebrow">DOWNLOADS</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Queue</h1><p className="music-muted mt-1 text-sm">Provider order: Qobuz → Tidal → Deezer.</p></div><button className={secondary} disabled={!finishedJobs.length} onClick={() => void clearFinishedDownloads()}><Trash2 className="h-4 w-4" />Clear finished</button></div>
        {!jobs.length && <Empty>No downloads queued.</Empty>}
        {jobs.map(job => <div key={job.id} className="music-queue-row flex flex-wrap items-center justify-between gap-3 border-t px-5 py-4"><div className="min-w-0"><strong className="block max-w-xl truncate text-sm">{job.payload?.url ?? job.payload?.items_detail?.[0]?.source ?? job.id}</strong><small className="music-muted">{job.payload?.items_detail?.[0]?.provider ? `${job.payload.items_detail[0].provider} · ` : ""}{job.payload?.completed_items ?? 0}/{job.payload?.items ?? 1} tracks</small>{job.error && <p className="mt-1 text-xs text-red-600">{job.error}</p>}{job.timed_out && <p className="mt-1 text-xs text-amber-700">Provider took too long. Stopping this download; retry at CD Lossless once it stops.</p>}{job.status === "failed" && <p className="mt-1 text-xs text-amber-700">Provider could not deliver this track. Try CD Lossless or a different link.</p>}{job.status === "cancelled" && <p className="mt-1 text-xs text-amber-700">Download stopped. You can retry at CD Lossless.</p>}</div><div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${job.status === "done" ? "music-ok" : job.status === "failed" ? "music-error" : "music-pending"}`}>{job.timed_out ? "stopping" : job.status}</span>{["queued", "running", "paused"].includes(job.status) && <button className={secondary} onClick={() => void stopDownload(job)}>Stop</button>}{["failed", "cancelled"].includes(job.status) && job.payload?.url && <button className={secondary} onClick={() => void retryCdLossless(job)}>Retry CD Lossless</button>}</div></div>)}
      </div>}
      {tab === "settings" && <div className="music-body space-y-6 px-5 py-5">
        <div><p className="music-eyebrow">CONFIGURATION</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Extensions & Settings</h1><p className="music-muted mt-1 text-sm">Manage the Mornye runtime and import FLAC files you already own.</p></div>
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Installed extensions</h2><p className="music-muted text-sm">{installedCount} packages available in the Mornye sidecar.</p></div><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{mornye.data?.providers.filter(provider => provider.installed).map(provider => <div key={provider.provider} className="music-extension rounded-lg p-3 text-sm"><strong>{provider.provider.replace(/^ext:/, "").replace(/-web$/, "").replace(/\b\w/g, char => char.toUpperCase())}</strong><small className="mt-1 block text-emerald-700">Installed in Mornye</small></div>)}</div></section>
        <section className="music-settings-card"><h2 className="font-semibold">Download preferences</h2><p className="music-muted mt-1 text-sm">Provider priority: Qobuz → Tidal → Deezer. Hi-Res Lossless falls back to CD Lossless. Actual quality is verified from each completed file.</p></section>
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Extension repository</h2><p className="music-muted text-sm">Python utilities and provider adapters are installed from separate Mornye registries.</p></div><form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); const url = registryInput.trim(); localStorage.setItem("music-registry-url", url); setRegistryUrl(url); }}><input className="music-field min-w-0 flex-1 rounded-lg px-3 py-2 text-sm" aria-label="Extension registry URL" value={registryInput} onChange={event => setRegistryInput(event.target.value)} /><button className={secondary}>Load registry</button></form><button className={primary} disabled={!registry.data || !mornye.data?.connected || installing} onClick={() => { setInstalling(true); void api("/api/music/registry/install", { method: "POST", body: JSON.stringify({ url: registryUrl }) }).then(async () => { setMessage("Registry installed in Mornye."); await mornye.refetch(); }).catch(error => setMessage(error instanceof Error ? error.message : "Installation failed")).finally(() => setInstalling(false)); }}>{installing ? "Installing…" : "Install registry on server"}</button>{registry.isError && <p className="text-xs text-red-600">Could not load this registry.</p>}<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{registry.data?.extensions.map(extension => { const installed = mornye.data?.providers.some(provider => provider.provider === `ext:${extension.id}` && provider.installed); return <div key={extension.id} className="music-extension rounded-lg p-3 text-sm"><strong>{extension.display_name}</strong><span className="music-muted ml-2 text-xs">{extension.category}</span><small className={`mt-1 block ${installed ? "text-emerald-700" : "text-amber-700"}`}>{installed ? "Installed" : "Not installed"}</small></div>; })}</div><p className="music-muted text-xs">{installedCount} extensions installed in Mornye.</p></section>
        <section className="music-settings-card space-y-3"><div><h2 className="font-semibold">Import your FLAC</h2><p className="music-muted text-sm">Select a catalog result in Discover, then import a FLAC file to verify and tag it.</p></div><div className="flex flex-wrap items-center gap-2"><input type="file" accept=".flac,audio/flac" onChange={event => setFile(event.target.files?.[0] ?? null)} aria-label="Choose FLAC file" /><button className={primary} disabled={!file || !selected} onClick={() => void importFile()}><Upload className="h-4 w-4" />Import selected track</button></div>{selected && <p className="music-muted text-xs">Selected: {selected.title} · {selected.artists.join(", ")}</p>}{importMessage && <p role="status" className="text-sm">{importMessage}</p>}{imports.data?.map(job => <div key={job.id} className="flex justify-between gap-2 border-t pt-2 text-xs"><span className="truncate">{(JSON.parse(job.metadata_json) as Track).title}</span><span>{job.status}{job.error ? ` · ${job.error}` : ""}</span></div>)}</section>
      </div>}
      {running && <div className="music-progress mx-4 mb-3 flex items-center gap-3 rounded-lg px-3 py-2 text-xs"><span className="h-2 w-2 animate-pulse rounded-full bg-blue-600" /><span className="min-w-0 flex-1 truncate">Downloading {running.payload?.url ?? "music"}</span><span>{running.payload?.completed_items ?? 0}/{running.payload?.items ?? 1}</span><button className="font-semibold text-blue-700" onClick={() => setTab("queue")}>View queue</button></div>}
      {playing && <div className="music-now-playing flex flex-wrap items-center gap-3 border-t px-4 py-3"><Cover id={playing.id} /><div className="min-w-0 flex-1 sm:max-w-48"><strong className="block truncate text-xs">{playing.title}</strong><span className="music-muted block truncate text-[11px]">{playing.artist}</span><QualityBadge track={playing} compact /></div><button className={secondary} onClick={() => { if (!audioRef.current) return; if (audioRef.current.paused) void audioRef.current.play(); else audioRef.current.pause(); }} aria-label={paused ? "Play" : "Pause"}>{paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}</button><span className="music-muted text-xs">{time(position)}</span><input aria-label="Seek" type="range" min={0} max={playing.duration || audioRef.current?.duration || 1} value={position} onChange={event => { const next = Number(event.target.value); if (audioRef.current) audioRef.current.currentTime = next; setPosition(next); }} className="min-w-28 flex-1 accent-[#2563EB]" /><span className="music-muted text-xs">{time(playing.duration)}</span><Volume2 className="h-4 w-4" /><input aria-label="Volume" type="range" min={0} max={1} step={0.01} value={volume} onChange={event => setVolume(Number(event.target.value))} className="w-20 accent-[#2563EB]" /><button className={secondary} onClick={() => setOpenWith(true)}>Open stream with…</button><audio ref={audioRef} src={streamSrc} onTimeUpdate={event => setPosition(event.currentTarget.currentTime)} onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onError={() => setMessage("This browser could not play the FLAC. Use Open stream with for VLC or another player.")} className="hidden" /></div>}
    </section>
    {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    {openWith && streamSrc && <OpenStreamWithModal src={streamSrc} title={playing?.title ?? "Music"} onClose={() => setOpenWith(false)} />}
  </Shell>;
}
