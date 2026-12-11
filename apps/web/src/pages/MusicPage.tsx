import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import { Shell } from "../components/Shell";
import { api, authenticatedFetch, token } from "../lib/api";

type Track = { title: string; artists: string[]; album: string; albumArtist: string; durationMs?: number; isrc?: string; sourceUrl?: string; coverArtUrl?: string };
const DEFAULT_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry-python.json";
const LEGACY_REGISTRY = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json";
const savedRegistry = localStorage.getItem("music-registry-url");
const initialRegistry = savedRegistry && savedRegistry !== LEGACY_REGISTRY ? savedRegistry : DEFAULT_REGISTRY;
type Registry = { extensions: { id: string; display_name: string; category: string; compatible: boolean; reason: string }[] };
export function MusicPage() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [selected, setSelected] = useState<Track | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [importMessage, setImportMessage] = useState("");
  const [registryInput, setRegistryInput] = useState(initialRegistry);
  const [registryUrl, setRegistryUrl] = useState(initialRegistry);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadQuality, setDownloadQuality] = useState<"LOSSLESS" | "HI_RES_LOSSLESS">("LOSSLESS");
  const [downloadMessage, setDownloadMessage] = useState("");
  const [registryMessage, setRegistryMessage] = useState("");
  const [installingRegistry, setInstallingRegistry] = useState(false);
  const search = useQuery({ queryKey: ["music-search", submitted], queryFn: () => api<Track[]>(`/api/music/search?q=${encodeURIComponent(submitted)}`), enabled: !!submitted });
  const registry = useQuery({ queryKey: ["music-registry", registryUrl], queryFn: () => api<Registry>(`/api/music/registry?url=${encodeURIComponent(registryUrl)}`) });
  const mornye = useQuery({ queryKey: ["music-mornye-status"], queryFn: () => api<{ connected: boolean; providers: { provider: string; installed: boolean }[] }>("/api/music/mornye/status"), retry: false, refetchInterval: 10000 });
  const downloads = useQuery({ queryKey: ["music-downloads"], queryFn: () => api<{ jobs: { id: string; url?: string; status: string; error?: string }[] }>("/api/music/mornye/downloads"), enabled: mornye.data?.connected === true, refetchInterval: 3000 });
  const libraryFiles = useQuery({ queryKey: ["music-library-files"], queryFn: () => api<{ path: string; size: number }[]>("/api/music/mornye/files"), enabled: mornye.data?.connected === true, refetchInterval: 5000 });
  const imports = useQuery({ queryKey: ["music-imports"], queryFn: () => api<{ id: string; metadata_json: string; status: string; error?: string; bit_depth?: number; sample_rate?: number }[]>("/api/music/imports"), refetchInterval: 3000 });
  async function importFile() {
    if (!file || !selected) return;
    const data = new FormData(); data.append("file", file); data.append("metadata", JSON.stringify(selected));
    const response = await authenticatedFetch("/api/music/imports", { method: "POST", body: data });
    if (!response.ok) throw new Error(await response.text());
    setFile(null); setImportMessage("Import queued. Verification may take a moment."); await imports.refetch();
  }
  async function queueDownload(url: string) {
    setDownloadMessage("");
    try {
      await api("/api/music/mornye/downloads", { method: "POST", body: JSON.stringify({ url, quality: downloadQuality }) });
      setDownloadMessage("Queued in Mornye. Check download status below.");
      await downloads.refetch();
    } catch (error) { setDownloadMessage(error instanceof Error ? error.message : "Could not queue download"); }
  }
  async function saveLibraryFile(filePath: string) {
    try {
      const response = await authenticatedFetch(`/api/music/mornye/files/download?path=${encodeURIComponent(filePath)}`);
      if (!response.ok) throw new Error("Could not download file");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = objectUrl; link.download = filePath.split("/").pop() || "music.flac"; link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) { setDownloadMessage(error instanceof Error ? error.message : "Could not download file"); }
  }
  if (!token()) return <Navigate to="/login" replace />;
  return <Shell><main className="mx-auto max-w-5xl space-y-6 p-4 pb-28 sm:p-8">
    <header className="rounded-2xl border border-white/25 bg-slate-950/65 p-5 shadow-xl backdrop-blur-md"><h1 className="text-3xl font-bold !text-white drop-shadow-md">Music</h1><p className="mt-1 !text-slate-100 drop-shadow-sm">Find track metadata, download music, and organize your FLAC library.</p></header>
    <section className="panel border-amber-400/40 p-4"><h2 className="font-semibold">{mornye.data?.connected ? "Mornye download engine connected" : "Mornye download engine unavailable"}</h2><p className="mt-1 text-sm">Search uses public catalog metadata. Audio availability and quality depend on the installed Mornye extensions and the source track.</p><p className="mt-1 text-xs text-slate-400">{mornye.data?.providers.filter(p => p.installed).length ?? 0} extensions installed</p></section>
    <form className="panel flex flex-wrap gap-2 p-4" onSubmit={e => { e.preventDefault(); void queueDownload(downloadUrl.trim()); }}><input aria-label="Music track, album, or playlist URL" className="min-w-0 flex-1 rounded-lg border border-line bg-white/5 px-3 py-2" value={downloadUrl} onChange={e => setDownloadUrl(e.target.value)} placeholder="Paste a Spotify, Deezer, Tidal, or Qobuz link" /><select aria-label="Download quality" className="rounded-lg border border-line bg-slate-900 p-2 !text-white" style={{ color: "#ffffff", backgroundColor: "#0f172a" }} value={downloadQuality} onChange={e => setDownloadQuality(e.target.value as "LOSSLESS" | "HI_RES_LOSSLESS")}><option value="LOSSLESS">Lossless</option><option value="HI_RES_LOSSLESS">Hi-Res FLAC</option></select><button disabled={!mornye.data?.connected || !downloadUrl.trim()} className="rounded-lg bg-accent px-4 py-2 font-semibold text-white disabled:opacity-50">Download</button></form>
    {downloadMessage && <p role="status" className="text-sm">{downloadMessage}</p>}
    <form className="panel flex gap-2 p-4" onSubmit={e => { e.preventDefault(); setSubmitted(query.trim()); setSelected(null); }}>
      <input aria-label="Search track metadata" className="min-w-0 flex-1 rounded-lg border border-line bg-white/5 px-3 py-2" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search track or artist metadata" />
      <button className="rounded-lg bg-accent px-4 py-2 font-semibold text-white" disabled={!query.trim()}>Search</button>
    </form>
    <section className="panel p-4"><h2 className="mb-3 text-lg font-semibold">Results</h2>
      {search.isLoading && <p>Searching…</p>}{search.isError && <p role="alert">Search failed.</p>}
      {search.data?.length === 0 && <p className="text-slate-400">No catalog matches found.</p>}
      <div className="space-y-2">{search.data?.map(track => <div key={`${track.title}-${track.isrc}-${track.sourceUrl}`} className="flex items-center justify-between gap-3 rounded-lg border border-line p-3">{track.coverArtUrl && <img src={track.coverArtUrl} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}<button className="min-w-0 flex-1 text-left" onClick={() => setSelected(track)}><strong>{track.title}</strong><span className="block text-sm text-slate-400">{track.artists.join(", ")} · {track.album}</span></button><button disabled={!mornye.data?.connected || !track.sourceUrl} className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => { if (track.sourceUrl) void queueDownload(track.sourceUrl); }}>Download</button></div>)}</div>
    </section>
    <section className="panel p-4"><h2 className="mb-3 text-lg font-semibold">Download queue</h2>{downloads.data?.jobs.length ? downloads.data.jobs.map(job => <div key={job.id} className="flex flex-wrap justify-between gap-2 border-b border-line py-2 text-sm"><span className="max-w-lg truncate">{job.url || job.id}</span><span>{job.status}{job.error ? ` · ${job.error}` : ""}</span></div>) : <p className="text-sm text-slate-400">No downloads queued.</p>}</section>
    <section className="panel p-4"><h2 className="mb-3 text-lg font-semibold">Downloaded files</h2>{libraryFiles.data?.length ? libraryFiles.data.map(file => <div key={file.path} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm"><span className="max-w-xl truncate">{file.path}</span><button className="rounded-lg bg-accent px-3 py-2 font-semibold text-white" onClick={() => { void saveLibraryFile(file.path); }}>Save to device</button></div>) : <p className="text-sm text-slate-400">No completed downloads yet.</p>}</section>
    <section className="panel p-4"><h2 className="mb-3 text-lg font-semibold">Selected metadata</h2>
      {!selected && <p className="text-slate-400">Choose a search result to tag a FLAC you already have.</p>}
      {selected && <div className="flex flex-wrap items-center justify-between gap-3"><span>{selected.title} · {selected.artists.join(", ")}</span><span className="rounded-full bg-white/10 px-3 py-1 text-sm">{selected.isrc || "No ISRC"}</span></div>}
    </section>
    <section className="panel space-y-3 p-4"><h2 className="text-lg font-semibold">Import your FLAC</h2>
      <p className="text-sm text-slate-400">Select a search result, then upload a FLAC file you own. The server verifies its audio and stores a tagged copy in your music library.</p>
      <div className="flex flex-wrap items-center gap-3"><input type="file" accept=".flac,audio/flac" onChange={e => setFile(e.target.files?.[0] ?? null)} /><button className="rounded-lg bg-accent px-4 py-2 text-white disabled:opacity-50" disabled={!file || !selected} onClick={() => { void importFile().catch(e => setImportMessage(e.message)); }}>Import selected track</button></div>
      {importMessage && <p role="status" className="text-sm">{importMessage}</p>}
      <div className="space-y-2">{imports.data?.map(job => { const track = JSON.parse(job.metadata_json) as Track; return <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3"><span>{track.title}</span><span className="text-sm">{job.status === "complete" ? `FLAC ${job.bit_depth}/${(job.sample_rate ?? 0) / 1000}` : job.status}{job.error ? ` · ${job.error}` : ""}</span>{job.status === "complete" && <button className="underline" onClick={() => { void authenticatedFetch(`/api/music/imports/${job.id}/file`).then(async response => { if (!response.ok) throw new Error("Download failed"); const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `${track.title}.flac`; link.click(); URL.revokeObjectURL(url); }).catch(e => setImportMessage(e.message)); }}>Download</button>}{job.status === "failed" && <button className="underline" onClick={() => { void api(`/api/music/imports/${job.id}/retry`, { method: "POST" }).then(() => imports.refetch()); }}>Retry</button>}</div>; })}</div>
    </section>
    <section className="panel space-y-4 p-4"><h2 className="text-lg font-semibold">Extension repository</h2>
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); localStorage.setItem("music-registry-url", registryInput.trim()); setRegistryUrl(registryInput.trim()); }}><input aria-label="Mornye registry URL" className="min-w-0 flex-1 rounded-lg border border-line bg-white/5 px-3 py-2" value={registryInput} onChange={e => setRegistryInput(e.target.value)} /><button className="rounded-lg bg-accent px-4 py-2 font-semibold text-white">Load registry</button></form>
      {registry.isLoading && <p>Loading registry…</p>}{registry.isError && <p role="alert">Could not load this registry. Use a raw.githubusercontent.com registry JSON URL.</p>}
      <p className="text-sm text-slate-400">The Python registry provides utilities; the standard registry provides Qobuz, Tidal, Deezer, and Spotify adapters. Both are configured on the server. Load a custom registry here to review and install it.</p>
      <button disabled={!registry.data || !mornye.data?.connected || installingRegistry} className="rounded-lg border border-line px-4 py-2 font-semibold disabled:opacity-50" onClick={() => { setInstallingRegistry(true); setRegistryMessage(""); void api("/api/music/registry/install", { method: "POST", body: JSON.stringify({ url: registryUrl }) }).then(async () => { setRegistryMessage("Registry installed in Mornye."); await mornye.refetch(); }).catch(error => setRegistryMessage(error instanceof Error ? error.message : "Installation failed")).finally(() => setInstallingRegistry(false)); }}>{installingRegistry ? "Installing…" : "Install registry on server"}</button>
      {registryMessage && <p role="status" className="text-sm">{registryMessage}</p>}
      <div className="grid gap-2 sm:grid-cols-2">{registry.data?.extensions.map(extension => { const installed = mornye.data?.providers.some(provider => provider.provider === `ext:${extension.id}` && provider.installed); return <div key={extension.id} className="rounded-lg border border-line p-3"><strong>{extension.display_name}</strong><span className="ml-2 text-xs text-slate-400">{extension.category}</span><p className={`text-xs ${installed ? "text-emerald-600 dark:text-emerald-300" : "text-amber-600 dark:text-amber-300"}`}>{installed ? "Installed in Mornye" : "Not installed in Mornye"}</p></div>; })}</div>
    </section>
  </main></Shell>;
}
