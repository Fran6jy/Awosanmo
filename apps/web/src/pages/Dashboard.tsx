import { useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Play, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import { addByUrl, api, token, uploadFile, uploadTorrentFile } from "../lib/api";
import { readClipboardMagnet } from "../lib/clipboard";
import { pushToast } from "../components/Toast";
import { Shell } from "../components/Shell";
import { AppIcon } from "../components/AppIcon";
import { requestTorrentFileSelection } from "../components/TorrentFilePicker";

type Torrent = { id: string; name: string; progress: number; status: string; download_speed: number; upload_speed: number; size: number };
type AddTorrentResponse = { id: string; reused?: boolean; selectionRequired?: boolean };
type StorageStats = { used: number; available: number; total: number; user?: { used: number } };
type UrlDownload = { id: string; name: string; status: string; downloaded: number; size: number; error?: string | null };

const fmt = (bytes = 0) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1073741824 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1073741824).toFixed(2)} GB`;

const statusTone: Record<string, string> = {
  downloading: "text-stream",
  completed: "text-emerald-400",
  paused: "text-amber-400",
  connecting: "text-sky-400",
  resuming: "text-sky-400",
  fetching_metadata: "text-sky-400",
  awaiting_selection: "text-amber-400",
  error: "text-rose-400",
};

export function Dashboard() {
  const authed = !!token();
  const qc = useQueryClient();
  const [magnetUri, setMagnetUri] = useState("");
    const torrents = useQuery({ queryKey: ["torrents"], queryFn: () => api<Torrent[]>("/api/torrents"), refetchInterval: 15000, enabled: authed });
  const storage = useQuery({ queryKey: ["storage"], queryFn: () => api<StorageStats>("/api/storage"), refetchInterval: 8000, enabled: authed });
  const urlDownloads = useQuery({ queryKey: ["url-downloads"], queryFn: () => api<UrlDownload[]>("/api/uploads/url"), refetchInterval: (query) => query.state.data?.some((d) => d.status !== "completed" && d.status !== "error") ? 1000 : 15000, enabled: authed });

  const add = useMutation({
    mutationFn: (uri: string) => api<AddTorrentResponse>("/api/torrents", { method: "POST", body: JSON.stringify({ magnetUri: uri }) }),
    onMutate: async (uri) => {
      const tempId = `optimistic-${Date.now()}`;
      await qc.cancelQueries({ queryKey: ["torrents"] });
      const previous = qc.getQueryData<Torrent[]>(["torrents"]);
      qc.setQueryData<Torrent[]>(["torrents"], (rows = []) => [
        {
          id: tempId,
          name: "Fetching metadata",
          progress: 0,
          status: "connecting",
          download_speed: 0,
          upload_speed: 0,
          size: 0
        },
        ...rows
      ]);
      setMagnetUri("");
      pushToast({ type: "success", title: "Magnet accepted", body: "Awosanmo is joining the swarm." });
      return { previous, tempId, uri };
    },
    onSuccess: (result, _uri, context) => {
      qc.setQueryData<Torrent[]>(["torrents"], (rows = []) => rows.filter((row) => row.id !== context?.tempId));
      qc.invalidateQueries({ queryKey: ["torrents"] });
      if (result.reused) pushToast({ type: "success", title: "Already in your library", body: "Using the existing torrent entry." });
      if (result.selectionRequired) requestTorrentFileSelection(result.id);
    },
    onError: (e: Error, _uri, context) => {
      if (context?.previous) qc.setQueryData(["torrents"], context.previous);
      else qc.invalidateQueries({ queryKey: ["torrents"] });
      setMagnetUri(context?.uri ?? "");
      pushToast({ type: "error", title: "Could not add magnet", body: e.message.slice(0, 140) });
    },
  });
  async function autoPasteMagnet() {
    if (magnetUri.trim().startsWith("magnet:")) return;
    const next = await readClipboardMagnet();
    if (next) setMagnetUri(next);
  }

  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  function bindFolderInput(node: HTMLInputElement | null) {
    folderInput.current = node;
    if (!node) return;
    const directoryInput = node as HTMLInputElement & { webkitdirectory: boolean; directory: boolean };
    directoryInput.webkitdirectory = true;
    directoryInput.directory = true;
    node.setAttribute("webkitdirectory", "");
    node.setAttribute("directory", "");
  }
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  async function onUpload(list: FileList | null, preserveFolders = false) {
    if (!list?.length) return;
    const pending = Array.from(list);
    let failed = 0;
    for (const [index, file] of pending.entries()) {
      const isTorrent = !preserveFolders && file.name.toLowerCase().endsWith(".torrent");
      try {
        setUploadPct(Math.round((index / pending.length) * 100));
        if (isTorrent) { const result = await uploadTorrentFile(file); requestTorrentFileSelection(result.id); pushToast({ type: "success", title: "Torrent added", body: "Choose which files you want." }); }
        else { await uploadFile(file, (f) => setUploadPct(Math.round(((index + f) / pending.length) * 100)), { relativePath: preserveFolders ? file.webkitRelativePath : undefined }); }
        qc.invalidateQueries({ queryKey: ["files"] });
        qc.invalidateQueries({ queryKey: ["torrents"] });
      } catch (e) {
        failed += 1;
        pushToast({ type: "error", title: isTorrent ? "Could not add torrent" : "Upload failed", body: (e as Error).message.slice(0, 140) });
      }
    }
    setUploadPct(null);
    if (fileInput.current) fileInput.current.value = "";
    if (folderInput.current) folderInput.current.value = "";
    if (preserveFolders && failed === 0) pushToast({ type: "success", title: "Folder uploaded", body: `${pending.length} file${pending.length === 1 ? "" : "s"} added with their folder structure.` });
  }
  const addUrl = useMutation({
    mutationFn: (url: string) => addByUrl(url),
    onSuccess: () => {
      pushToast({ type: "success", title: "Download started", body: "Awosanmo is saving the file in the background." });
      qc.invalidateQueries({ queryKey: ["url-downloads"] });
      qc.invalidateQueries({ queryKey: ["files"] });
      qc.invalidateQueries({ queryKey: ["storage"] });
    },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not add URL", body: e.message.slice(0, 140) })
  });
  const action = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "pause" | "resume" | "reannounce" | "delete" }) =>
      kind === "delete" ? api(`/api/torrents/${id}?destroy=false`, { method: "DELETE" }) : api(`/api/torrents/${id}/${kind}`, { method: "POST" }),
    onMutate: async ({ id, kind }) => {
      await qc.cancelQueries({ queryKey: ["torrents"] });
      const previous = qc.getQueryData<Torrent[]>(["torrents"]);
      if (kind === "pause" || kind === "resume") {
        qc.setQueryData<Torrent[]>(["torrents"], (rows = []) => rows.map((row) =>
          row.id === id
            ? { ...row, status: kind === "pause" ? "paused" : "downloading", download_speed: kind === "pause" ? 0 : row.download_speed, upload_speed: kind === "pause" ? 0 : row.upload_speed }
            : row
        ));
      }
      if (kind === "delete") qc.setQueryData<Torrent[]>(["torrents"], (rows = []) => rows.filter((row) => row.id !== id));
      return { previous };
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["torrents"] }); qc.invalidateQueries({ queryKey: ["files"] }); },
    onError: (_error, _variables, context) => {
      if (context?.previous) qc.setQueryData(["torrents"], context.previous);
    },
  });

  const stats = useMemo(() => {
    const rows = torrents.data ?? [];
    return {
      active: rows.filter((r) => r.status === "downloading").length,
      down: rows.reduce((s, r) => s + r.download_speed, 0),
      up: rows.reduce((s, r) => s + r.upload_speed, 0),
      stored: storage.data?.user?.used ?? storage.data?.used ?? rows.reduce((s, r) => s + r.size * r.progress, 0),
    };
  }, [storage.data?.used, storage.data?.user?.used, torrents.data]);
  const visibleTorrents = useMemo(
    () => (torrents.data ?? []).filter((t) => !t.id.startsWith("local-uploads") && t.status !== "completed"),
    [torrents.data]
  );
  const visibleUrlDownloads = (urlDownloads.data ?? []).filter((download) => download.status !== "completed");

  if (!authed) return <Navigate to="/login" replace />;

  return (
    <Shell>
      <section className="desktop-stage">
        <div className="desktop-shortcuts" aria-label="Quick actions">
          <Link to="/files" className="desktop-shortcut ios-only">
            <span className="shortcut-icon has-app-icon"><AppIcon name="files" /></span><span>Files</span>
          </Link>
          <a href="#transfers" className="desktop-shortcut">
            <span className="shortcut-icon has-app-icon"><AppIcon name="downloads" /></span><span>Downloads</span>
          </a>
          <button type="button" onClick={() => folderInput.current?.click()} disabled={uploadPct !== null} className="desktop-shortcut">
            <span className="shortcut-icon has-app-icon"><AppIcon name="upload" /></span><span>{uploadPct === null ? "Upload folder" : `${uploadPct}%`}</span>
          </button>
          <Link to="/music" className="desktop-shortcut ios-only">
            <span className="shortcut-icon has-app-icon"><AppIcon name="music" /></span><span>Music</span>
          </Link>
          <Link to="/system" className="desktop-shortcut ios-only">
            <span className="shortcut-icon has-app-icon"><AppIcon name="system" /></span><span>System</span>
          </Link>
        </div>

        <section className="desktop-command" aria-label="Add content">
          <form onSubmit={(e) => { e.preventDefault(); const value = magnetUri.trim(); if (value.startsWith("magnet:")) add.mutate(value); else if (/^https?:\/\//i.test(value)) { addUrl.mutate(value, { onSuccess: () => setMagnetUri("") }); } }} className="spotlight">
            <label className="sr-only" htmlFor="magnet">Magnet link or file URL</label>
            <Plus className="spotlight-icon" aria-hidden="true" />
            <input id="magnet" value={magnetUri} onFocus={autoPasteMagnet} onChange={(e) => setMagnetUri(e.target.value)} placeholder="Add a magnet link or file URL" autoComplete="off" spellCheck={false} />
            {magnetUri.trim() ? (
              <button disabled={add.isPending || addUrl.isPending || !(magnetUri.trim().startsWith("magnet:") || /^https?:\/\//i.test(magnetUri.trim()))} className="spotlight-go">
                {add.isPending || addUrl.isPending ? "Adding…" : magnetUri.trim().startsWith("magnet:") ? "Join swarm" : "Download"} <kbd>↵</kbd>
              </button>
            ) : (
              <button type="button" title="Upload files, or a .torrent to add it to the swarm" onClick={() => fileInput.current?.click()} disabled={uploadPct !== null} className="spotlight-upload">
                <Upload className="h-4 w-4" />{uploadPct === null ? "Upload" : `${uploadPct}%`}
              </button>
            )}
            <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => onUpload(e.target.files)} />
            <input ref={bindFolderInput} type="file" multiple className="hidden" onChange={(e) => onUpload(e.target.files, true)} />
          </form>
          {uploadPct !== null && <div className="spotlight-progress"><div style={{ width: `${uploadPct}%` }} /></div>}
        </section>

        <div className="desktop-status" aria-label="Transfer status">
          <span><b>{stats.active}</b> active</span>
          <span><b>{fmt(stats.down)}/s</b> down</span>
          <span><b>{fmt(stats.up)}/s</b> up</span>
        </div>
      </section>

      {(visibleTorrents.length > 0 || visibleUrlDownloads.length > 0) && <section id="transfers" className="finder-window glass mt-5 min-w-0 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Downloads</h2>
          <span className="chip">{visibleTorrents.length + visibleUrlDownloads.length} active</span>
        </div>
        <div className="space-y-2.5">
          {visibleUrlDownloads.map((download) => {
            const pct = download.size > 0 ? Math.min(100, (download.downloaded / download.size) * 100) : 0;
            return (
              <article key={download.id} className="card rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-white">{download.name}</p>
                    <p className={`mt-0.5 text-sm ${download.status === "error" || download.status === "interrupted" ? "text-rose-400" : "text-stream"}`}>
                      URL {download.status}{download.size > 0 ? ` · ${fmt(download.downloaded)} of ${fmt(download.size)} · ${pct.toFixed(1)}%` : ` · ${fmt(download.downloaded)}`}
                    </p>
                    {download.error ? <p className="mt-1 truncate text-xs text-rose-400">{download.error}</p> : null}
                  </div>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                  <div className="h-full rounded-full bg-stream transition-all" style={{ width: `${pct}%` }} />
                </div>
              </article>
            );
          })}
          {visibleTorrents.map((torrent) => {
            const pct = torrent.status === "completed" ? 100 : Math.min(99.9, Math.floor(torrent.progress * 1000) / 10);
            return (
              <article key={torrent.id} className="card card-hover rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/torrents/${torrent.id}`} className="block truncate font-semibold text-white transition hover:text-accent2">{torrent.name}</Link>
                    <p className="mt-0.5 text-sm text-slate-400">
                      <span className={`font-medium ${statusTone[torrent.status] ?? "text-slate-400"}`}>{torrent.status}</span>
                      {" · "}{fmt(torrent.download_speed)}/s{" · "}{pct}%
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {torrent.status === "awaiting_selection" && (
                      <button onClick={() => requestTorrentFileSelection(torrent.id)} className="btn-primary min-h-10 px-3 text-xs">Choose files</button>
                    )}
                    {torrent.status !== "completed" && torrent.status !== "awaiting_selection" && torrent.status !== "fetching_metadata" && (
                      <>
                        <button aria-label={torrent.status === "paused" ? "Resume" : "Pause"} onClick={() => action.mutate({ id: torrent.id, kind: torrent.status === "paused" ? "resume" : "pause" })} className="icon-btn">
                          {torrent.status === "paused" ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                        </button>
                        <button aria-label="Reannounce" onClick={() => action.mutate({ id: torrent.id, kind: "reannounce" })} className="icon-btn"><RefreshCw className="h-4 w-4" /></button>
                      </>
                    )}
                    <button aria-label="Delete" onClick={() => action.mutate({ id: torrent.id, kind: "delete" })} className="icon-btn hover:bg-rose-500/10 hover:text-rose-400"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                  <div className={`h-full rounded-full ${torrent.status === "completed" ? "bg-emerald-400" : "bg-stream"}`} style={{ width: `${pct}%` }} />
                </div>
              </article>
            );
          })}
        </div>
      </section>}
    </Shell>
  );
}
