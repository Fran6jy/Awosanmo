import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import Hls from "hls.js";
import { ArrowLeft, Download, Expand, ExternalLink, FileText, Image as ImageIcon, Loader2, Maximize2, Minus, Music, Plus, Video } from "lucide-react";
import { API_URL, api, token } from "../lib/api";
import { formatBytes } from "../lib/format";
import { previewKind } from "../lib/fileTypes";
import { WindowControls } from "../components/Shell";
import { OpenStreamWithModal } from "../components/OpenStreamWithModal";
import { pushToast } from "../components/Toast";
const PdfPages = lazy(() => import("../components/PdfPages").then((m) => ({ default: m.PdfPages })));

type FileRow = {
  id: string; name: string; path: string; size: number; mime?: string | null; media_kind: string; streamable: number;
  duration?: number | null; width?: number | null; height?: number | null;
  codec_video?: string | null; codec_audio?: string | null; probe_status?: string | null;
};
type Playback = { positionSeconds: number; updatedAt: string | null; subtitles: { id: string; name: string; path: string }[] };

export function FileViewer({ fileId }: { fileId?: string } = {}) {
  const authed = !!token();
  const params = useParams();
  const id = fileId ?? params.id;
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [forceTranscode, setForceTranscode] = useState(false);
  const [externalMenu, setExternalMenu] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [pdfZoom, setPdfZoom] = useState(100);
  // Phones can't scroll a PDF inside an iframe, so they get pages drawn with PDF.js.
  const isPhone = typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;
  const file = useQuery({ queryKey: ["file", id], queryFn: () => api<FileRow>(`/api/files/${id}`), enabled: Boolean(id) && authed });
  const stream = useQuery({
    queryKey: ["stream-token", id],
    queryFn: () => api<{ streamToken: string; expiresIn: number }>(`/api/stream-token/${id}`, { method: "POST" }),
    enabled: Boolean(id) && authed,
    // A new token changes the video's address and restarts it, so keep one for the whole film (tokens last 6h).
    staleTime: 5 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const playback = useQuery({
    queryKey: ["playback", id],
    queryFn: () => api<Playback>(`/api/playback/${id}`),
    enabled: Boolean(id) && authed && previewKind(file.data ?? { name: "" }) === "video",
    // Always ask for the saved place on opening, never while watching.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const subtitleTokens = useQueries({
    queries: (playback.data?.subtitles ?? []).map((subtitle) => ({
      queryKey: ["subtitle-token", subtitle.id],
      queryFn: () => api<{ subtitleToken: string; expiresIn: number }>(`/api/subtitle-token/${subtitle.id}`, { method: "POST" }),
      staleTime: 45 * 60 * 1000
    }))
  });
  const savePosition = useMutation({
    mutationFn: (positionSeconds: number) => api(`/api/playback/${id}`, { method: "PUT", body: JSON.stringify({ positionSeconds }) })
  });
  const src = stream.data ? `${API_URL}/api/stream/${id}?st=${encodeURIComponent(stream.data.streamToken)}` : undefined;
  const kind = previewKind(file.data ?? { name: "" });
  const meta = file.data;
  const shouldTranscode = Boolean(meta && kind === "video" && (forceTranscode || needsTranscode(meta)));
  const hlsUrl = stream.data && shouldTranscode ? `${API_URL}/api/hls/${id}/index.m3u8?st=${encodeURIComponent(stream.data.streamToken)}` : undefined;
  const tracks = useMemo(() => {
    return (playback.data?.subtitles ?? []).map((subtitle, index) => {
      const subtitleToken = subtitleTokens[index]?.data?.subtitleToken;
      return subtitleToken ? { ...subtitle, src: `${API_URL}/api/subtitle/${subtitle.id}?tt=${encodeURIComponent(subtitleToken)}` } : null;
    }).filter(Boolean) as { id: string; name: string; src: string }[];
  }, [playback.data?.subtitles, subtitleTokens]);

  useEffect(() => {
    if (kind !== "text" || !src) return;
    let active = true;
    fetch(src).then((res) => res.text()).then((body) => {
      if (active) setText(body.slice(0, 500_000));
    }).catch(() => {
      if (active) setText("Could not load text preview.");
    });
    return () => { active = false; };
  }, [kind, src]);

  useEffect(() => {
    const video = mediaRef.current;
    const position = playback.data?.positionSeconds ?? 0;
    if (!video || !position || kind !== "video") return;
    const apply = () => {
      // Only from the start, so it can't drag back someone already watching; a finished film starts over.
      const finished = Number.isFinite(video.duration) && position > video.duration - 15;
      if (position > 5 && video.currentTime < 5 && !finished) video.currentTime = position;
    };
    // The saved place can arrive after the video's metadata.
    if (video.readyState >= 1) { apply(); return; }
    video.addEventListener("loadedmetadata", apply, { once: true });
    return () => video.removeEventListener("loadedmetadata", apply);
  }, [kind, playback.data?.positionSeconds, src, hlsUrl]);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video || !id || kind !== "video") return;
    const timer = window.setInterval(() => {
      if (!video.paused && video.currentTime > 0) savePosition.mutate(video.currentTime);
    }, 10000);
    const onPause = () => {
      if (video.currentTime > 0) savePosition.mutate(video.currentTime);
    };
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onPause);
    return () => {
      window.clearInterval(timer);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onPause);
    };
  }, [id, kind, savePosition]);

  useEffect(() => {
    setForceTranscode(false);
    setVideoReady(false);
  }, [id]);

  // Play transcoded (unsupported-codec) video via HLS — reliable in the browser,
  // unlike a live fragmented-MP4 stream. Safari plays HLS natively; others use hls.js.
  useEffect(() => {
    const video = mediaRef.current;
    if (!video || !shouldTranscode || !hlsUrl) return;
    // Prefer hls.js wherever it works: some Chromium builds answer "maybe" for native HLS and then fail.
    // Native HLS is only the fallback (iPhone Safari, which has no MediaSource for hls.js).
    if (!Hls.isSupported()) {
      if (video.canPlayType("application/vnd.apple.mpegurl")) video.src = hlsUrl;
      return;
    }
    const hls = new Hls({ enableWorker: true, maxBufferLength: 30 });
    hls.loadSource(hlsUrl);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      }
    });
    return () => hls.destroy();
  }, [shouldTranscode, hlsUrl]);

  async function download() {
    const { downloadToken } = await api<{ downloadToken: string }>(`/api/download-token/${id}`, { method: "POST" });
    window.location.href = `${API_URL}/api/download/${id}?dt=${encodeURIComponent(downloadToken)}`;
  }

  async function enterFullscreen() {
    const target = viewerRef.current;
    if (!target) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (target.requestFullscreen) await target.requestFullscreen();
    // iPhones can only make the video itself fullscreen.
    else (mediaRef.current as (HTMLMediaElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
  }

  if (!authed) return <Navigate to="/login" replace />;

  return (
    <div className="viewer-window text-slate-100">
      <header className="viewer-header finder-titlebar sticky top-0 z-20 border-b border-line bg-[color:var(--app-bg)]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <WindowControls />
          <Link to="/files" className="viewer-back btn-ghost px-3">
            <ArrowLeft className="h-4 w-4" /> Files
          </Link>
          <div className="viewer-meta min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{meta?.name ?? "Opening file"}</p>
            <p className="text-xs text-slate-400">{meta ? `${kind.toUpperCase()} · ${formatBytes(meta.size)}` : "Preparing secure preview"}</p>
          </div>
          <div className="viewer-actions flex shrink-0 items-center gap-2">
            {(kind === "video" || kind === "audio") && src ? <button onClick={() => setExternalMenu(true)} className="btn-ghost" title="Open in another player"><ExternalLink className="h-4 w-4" /><span className="hidden sm:inline">Open with</span></button> : null}
            <button onClick={() => void enterFullscreen()} className="btn-ghost" title="View fullscreen"><Expand className="h-4 w-4" /><span className="hidden sm:inline">Fullscreen</span></button>
            <button onClick={() => window.open(location.href, `awosanmo-${id}`, "popup,width=1200,height=820")} className="viewer-new-window btn-ghost" title="Keep this viewer open in a separate window"><Maximize2 className="h-4 w-4" /><span className="hidden sm:inline">New window</span></button>
            <button onClick={() => void download()} className="btn-primary">
              <Download className="h-4 w-4" /> <span>Download</span>
            </button>
          </div>
        </div>
      </header>
      <section className="viewer-stage">
        <div ref={viewerRef} className="viewer-surface glass overflow-hidden">
          {!src || !meta ? <Empty icon={FileText} title="Preparing preview" detail="Creating a short-lived private media link." /> : null}
          {src && meta && kind === "video" ? (
            <div className="relative h-full bg-black">
              <video
                key={shouldTranscode ? "transcode" : "native"}
                ref={mediaRef}
                className="h-full w-full bg-black object-contain"
                controls
                preload="metadata"
                playsInline
                src={shouldTranscode ? undefined : src}
                onLoadStart={() => setVideoReady(false)}
                onPlaying={() => setVideoReady(true)}
                onCanPlay={() => setVideoReady(true)}
                // iPhones load no frames until play is tapped, so canplay may never come first.
                onLoadedMetadata={() => setVideoReady(true)}
                onError={() => {
                  if (!shouldTranscode) setForceTranscode(true);
                }}
                onPlay={(e) => {
                  // Safety net: metadata can load while frames are undecodable
                  // (no error fires). If play produces nothing, fall back to HLS.
                  if (shouldTranscode) return;
                  const video = e.currentTarget;
                  window.setTimeout(() => {
                    if (!video.isConnected) return;
                    if (video.currentTime < 0.3 && video.readyState < 3) setForceTranscode(true);
                  }, 7000);
                }}
              >
                {tracks.map((track, index) => <track key={track.id} kind="subtitles" label={track.name} src={track.src} default={index === 0} />)}
              </video>
              {/* Loading overlay while the (possibly transcoded) stream warms up. */}
              {!videoReady ? (
                <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/60 backdrop-blur-sm">
                  <div className="flex flex-col items-center gap-3 text-center">
                    <Loader2 className="h-8 w-8 animate-spin text-accent2" />
                    <p className="text-sm font-medium text-white">Preparing video…</p>
                    <p className="max-w-xs text-xs text-slate-400">Optimizing this file for smooth playback in your browser.</p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {src && meta && kind === "audio" ? <Empty icon={Music} title={meta.name} detail="Audio preview"><audio className="mt-6 w-full max-w-2xl" controls src={src} /></Empty> : null}
          {src && meta && kind === "image" ? (
            <div className="viewer-image-stage grid h-full min-h-0 min-w-0 place-items-center overflow-hidden bg-black/20 p-2 md:p-4">
              <img src={src} alt={meta.name} className="viewer-image h-full w-full min-h-0 min-w-0 object-contain shadow-2xl shadow-black/30" />
            </div>
          ) : null}
          {src && meta && kind === "pdf" ? <div className="flex h-full flex-col"><ReaderZoom value={pdfZoom} onChange={setPdfZoom} />{isPhone ? <Suspense fallback={<p className="pdf-pages-msg">Opening PDF…</p>}><PdfPages src={src} zoom={pdfZoom} /></Suspense> : <iframe title={meta.name} src={`${src}#zoom=${pdfZoom}`} className="min-h-0 flex-1 w-full border-0 bg-white" />}</div> : null}
          {src && meta && kind === "text" ? <pre className="max-h-[78vh] overflow-auto whitespace-pre-wrap p-6 font-mono text-sm leading-6 text-slate-100">{text ?? "Loading text preview..."}</pre> : null}
          {src && meta && kind === "epub" ? (
            <EpubReader src={src} title={meta.name} />
          ) : null}
          {src && meta && kind === "file" ? <Empty icon={FileText} title="Preview unavailable" detail="This file type can be downloaded from your library." /> : null}
        </div>
      </section>
      {externalMenu && src ? <OpenStreamWithModal src={src} title={meta?.name ?? "Awosanmo stream"} onClose={() => setExternalMenu(false)} /> : null}
    </div>
  );
}

function EpubReader({ src, title }: { src: string; title: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bookRef = useRef<any>(null);
  const renditionRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [fontSize, setFontSize] = useState(100);

  useEffect(() => {
    let disposed = false;
    setReady(false);
    setError("");
    async function open() {
      try {
        const { default: epub } = await import("epubjs");
        if (!hostRef.current || disposed) return;
        hostRef.current.replaceChildren();
        const book = epub(src, { openAs: "epub" });
        const rendition = book.renderTo(hostRef.current, {
          width: "100%",
          height: "100%",
          flow: "paginated",
          spread: "auto",
          manager: "default"
        });
        bookRef.current = book;
        renditionRef.current = rendition;
        await rendition.display();
        if (!disposed) setReady(true);
      } catch (e) {
        if (!disposed) setError((e as Error).message || "Could not open EPUB.");
      }
    }
    void open();
    return () => {
      disposed = true;
      renditionRef.current?.destroy?.();
      bookRef.current?.destroy?.();
      renditionRef.current = null;
      bookRef.current = null;
    };
  }, [src]);

  function prev() {
    renditionRef.current?.prev?.();
  }

  function next() {
    renditionRef.current?.next?.();
  }
  useEffect(() => { renditionRef.current?.themes?.fontSize?.(`${fontSize}%`); }, [fontSize, ready]);

  return (
    <div className="flex h-full flex-col bg-[color:var(--app-panel)]">
      <div className="flex items-center justify-between border-b border-line bg-white/[0.04] px-4 py-3">
        <p className="truncate text-sm font-semibold text-slate-200">{title}</p>
        <div className="flex gap-2">
          <ReaderZoom value={fontSize} onChange={setFontSize} />
          <button onClick={prev} className="btn-ghost min-h-10">Previous</button>
          <button onClick={next} className="btn-primary min-h-10">Next</button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {!ready && !error ? <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">Opening EPUB...</div> : null}
        {error ? <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-slate-400">{error}</div> : null}
        <div ref={hostRef} className="h-full w-full bg-white px-4 py-5 text-slate-950 md:px-10" />
      </div>
    </div>
  );
}

function ReaderZoom({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return <div className="reader-zoom" aria-label="Reading zoom"><button onClick={() => onChange(Math.max(60, value - 10))} aria-label="Zoom out"><Minus /></button><span>{value}%</span><button onClick={() => onChange(Math.min(200, value + 10))} aria-label="Zoom in"><Plus /></button></div>;
}

function Empty({ icon: Icon, title, detail, children }: { icon: typeof Video | typeof ImageIcon | typeof Music | typeof FileText; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <div className="grid min-h-[72vh] place-items-center p-6 text-center">
      <div>
        <Icon className="mx-auto h-10 w-10 text-slate-400" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-400">{detail}</p>
        {children}
      </div>
    </div>
  );
}

// Browsers only decode a narrow set of codecs. Whitelist those; transcode the rest.
const BROWSER_VIDEO = new Set(["h264", "avc", "avc1", "vp8", "vp9", "av1"]);
const BROWSER_AUDIO = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);

function needsTranscode(file: FileRow) {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (["mkv", "avi", "flv", "wmv", "mpeg", "mpg", "ts", "m2ts", "vob"].includes(ext ?? "")) return true;
  const video = file.codec_video?.toLowerCase();
  const audio = file.codec_audio?.toLowerCase();
  // If the probe identified a codec the browser can't decode (e.g. HEVC video,
  // AC3/EAC3/DTS audio — common in large MP4 rips), go through the transcoder.
  if (video && !BROWSER_VIDEO.has(video)) return true;
  if (audio && !BROWSER_AUDIO.has(audio)) return true;
  return false;
}
