import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpDown, CheckSquare, ChevronDown, ChevronRight, LayoutGrid, List as ListIcon, ClipboardPaste, Copy, Download, Eye, FileArchive, FileText, Film, Filter, Folder, FolderOpen, FolderPlus, FolderInput, FolderUp, Home, Image as ImageIcon, Link2, Music, Pencil, Scissors, Search, Trash2, Upload, X } from "lucide-react";
import { Shell, WindowControls } from "../components/Shell";
import { API_URL, addByUrl, api, authenticatedFetch, token, uploadFile, uploadTorrentFile, downloadZip } from "../lib/api";
import { pushToast } from "../components/Toast";
import { requestTorrentFileSelection } from "../components/TorrentFilePicker";
import { ContextMenu, type MenuItem } from "../components/ContextMenu";
import { formatBytes, formatDuration } from "../lib/format";
import { canPreview, previewKind } from "../lib/fileTypes";

type FileRow = {
  id: string; name: string; path: string; size: number; media_kind: string; streamable: number; thumbnail_path?: string | null; folder_name?: string | null;
  duration?: number | null; width?: number | null; height?: number | null; codec_video?: string | null; probe_status?: string; created_at?: string;
};
type FolderRow = { id: string; name: string; parent_id: string | null; created_at?: string };
type SortKey = "name" | "date" | "size" | "kind";
const isDesktop = () => window.matchMedia("(min-width: 1024px)").matches;
const formatDate = (iso?: string) => { if (!iso) return "--"; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "--" : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }); };
type FolderList = { folders: FolderRow[]; breadcrumb: FolderRow[] };
type UrlDownload = { id: string; name: string; status: string; downloaded: number; size: number; error?: string | null };

export function FilesPage() {
  const authed = !!token();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [mobileUrlOpen, setMobileUrlOpen] = useState(false);
  const [folderId, setFolderId] = useState(() => new URLSearchParams(window.location.search).get("folderId") || "root");
  // Files stays open in its window, so follow later "Show in Files" links too, not just the first one.
  const { search: locationSearch } = useLocation();
  useEffect(() => { const next = new URLSearchParams(locationSearch).get("folderId"); if (next) setFolderId(next); }, [locationSearch]);
  const [renaming, setRenaming] = useState<FileRow | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // iOS-style Select mode on phones: checkboxes and the selection bar only appear after tapping Select.
  const [selectMode, setSelectMode] = useState(false);
  useEffect(() => { document.body.classList.toggle("files-selecting", selectMode); return () => document.body.classList.remove("files-selecting"); }, [selectMode]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [moveIds, setMoveIds] = useState<string[] | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [externalDrop, setExternalDrop] = useState(false);
  const [clipboard, setClipboard] = useState<{ mode: "cut" | "copy"; kind: "files"; ids: string[] } | { mode: "cut" | "copy"; kind: "folder"; id: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ ids: string[]; label: string } | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [dragging, setDragging] = useState(0);
  const dragIds = useRef<string[]>([]);
  const longPressTimer = useRef<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const nav = useNavigate();
  const searching = query.trim().length > 0;
  // Finder-style browsing on desktop: sortable columns, list or icon view, click to select, double-click to open.
  const [sort, setSortState] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  // Picking a sort while searching overrides best-match order until the search changes.
  const [sortTouched, setSortTouched] = useState(false);
  const setSort: typeof setSortState = (v) => { setSortTouched(true); setSortState(v); };
  useEffect(() => { setSortTouched(false); }, [query]);
  const [view, setView] = useState<"list" | "grid">(() => (localStorage.getItem("awosanmo-files-view") === "grid" ? "grid" : "list"));
  useEffect(() => { localStorage.setItem("awosanmo-files-view", view); }, [view]);
  const [uploadMenu, setUploadMenu] = useState(false);
  const [filterMenu, setFilterMenu] = useState(false);
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set());
  const [moveFolderIds, setMoveFolderIds] = useState<string[] | null>(null);
  const folderAnchor = useRef<string | null>(null);
  const dragFolderIds = useRef<string[]>([]);
  const lastClicked = useRef<string | null>(null);
  const rootFolders = useQuery({ queryKey: ["folders", "root"], queryFn: () => api<FolderList>("/api/folders?parent=root"), enabled: authed });
  const storage = useQuery({ queryKey: ["storage"], queryFn: () => api<{ available: number }>("/api/storage"), enabled: authed, refetchInterval: 30000 });

  function bindFolderInput(node: HTMLInputElement | null) {
    folderInput.current = node;
    if (!node) return;
    const directoryInput = node as HTMLInputElement & { webkitdirectory: boolean; directory: boolean };
    directoryInput.webkitdirectory = true;
    directoryInput.directory = true;
    node.setAttribute("webkitdirectory", "");
    node.setAttribute("directory", "");
  }

  const files = useQuery({
    queryKey: ["files", query, folderId],
    queryFn: () => api<FileRow[]>(`/api/files?${searching ? `q=${encodeURIComponent(query)}` : `folderId=${folderId}`}`),
    refetchInterval: 5000,
    enabled: authed,
  });
  const folders = useQuery({
    queryKey: ["folders", folderId],
    queryFn: () => api<FolderList>(`/api/folders?parent=${folderId}`),
    enabled: authed && !searching,
  });
  const urlDownloads = useQuery({
    queryKey: ["url-downloads"],
    queryFn: () => api<UrlDownload[]>("/api/uploads/url"),
    // Every second only while something is downloading.
    refetchInterval: (query) => query.state.data?.some((d) => d.status !== "completed" && d.status !== "error") ? 1000 : 15000,
    enabled: authed,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["files"] });
    qc.invalidateQueries({ queryKey: ["folders"] });
  };

  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api<FileRow>(`/api/files/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    onSuccess: () => { setRenaming(null); invalidate(); },
    onError: (e: Error) => pushToast({ type: "error", title: "Rename failed", body: e.message.slice(0, 140) }),
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/files/${id}`, { method: "DELETE" }), onSuccess: invalidate });
  const bulkDelete = useMutation({
    mutationFn: (ids: string[]) => api<{ deleted: number }>("/api/files/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) }),
    onSuccess: (res) => { setSelected(new Set()); invalidate(); pushToast({ type: "success", title: `Deleted ${res.deleted} file${res.deleted === 1 ? "" : "s"}` }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Delete failed", body: e.message.slice(0, 140) }),
  });
  const createFolder = useMutation({
    mutationFn: (name: string) => api<FolderRow>("/api/folders", { method: "POST", body: JSON.stringify({ name, parentId: folderId === "root" ? null : folderId }) }),
    onSuccess: () => { invalidate(); pushToast({ type: "success", title: "Folder created" }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not create folder", body: e.message.slice(0, 140) }),
  });
  const renameFolderM = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api(`/api/folders/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    onSuccess: () => { invalidate(); pushToast({ type: "success", title: "Folder renamed" }); },
  });
  const deleteFolder = useMutation({
    mutationFn: (id: string) => api(`/api/folders/${id}`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); pushToast({ type: "info", title: "Folder removed", body: "Its files returned to the library root." }); },
  });
  const move = useMutation({
    mutationFn: ({ ids, target }: { ids: string[]; target: string | null }) => api<{ moved: number }>("/api/files/move", { method: "POST", body: JSON.stringify({ ids, folderId: target }) }),
    onSuccess: (res) => { setSelected(new Set()); setMoveIds(null); invalidate(); pushToast({ type: "success", title: `Moved ${res.moved} file${res.moved === 1 ? "" : "s"}` }); },
  });
  const moveFolderM = useMutation({
    mutationFn: ({ id, target }: { id: string; target: string | null }) => api(`/api/folders/${id}/move`, { method: "POST", body: JSON.stringify({ parentId: target }) }),
    onSuccess: () => { setMoveFolderId(null); invalidate(); pushToast({ type: "success", title: "Folder moved" }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not move folder", body: e.message.slice(0, 140) }),
  });
  const moveFoldersM = useMutation({
    mutationFn: ({ ids, target }: { ids: string[]; target: string | null }) =>
      api<{ moved: number }>("/api/folders/move", { method: "POST", body: JSON.stringify({ ids, parentId: target }) }),
    onSuccess: ({ moved }) => {
      setSelectedFolders(new Set());
      setMoveFolderIds(null);
      invalidate();
      pushToast({ type: "success", title: `Moved ${moved} folder${moved === 1 ? "" : "s"}` });
    },
    onError: (error: Error) => pushToast({ type: "error", title: "Could not move folders", body: error.message }),
  });
  const copy = useMutation({
    mutationFn: ({ ids, target }: { ids: string[]; target: string | null }) => api<{ copied: number }>("/api/files/copy", { method: "POST", body: JSON.stringify({ ids, folderId: target }) }),
    onSuccess: (res) => { setClipboard(null); setSelected(new Set()); invalidate(); pushToast({ type: "success", title: `Copied ${res.copied} file${res.copied === 1 ? "" : "s"}` }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Copy failed", body: e.message.slice(0, 140) }),
  });
  const copyFolderM = useMutation({
    mutationFn: ({ id, target }: { id: string; target: string | null }) => api(`/api/folders/${id}/copy`, { method: "POST", body: JSON.stringify({ parentId: target }) }),
    onSuccess: () => { setClipboard(null); invalidate(); pushToast({ type: "success", title: "Folder copied" }); },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not copy folder", body: e.message.slice(0, 140) }),
  });
  function pasteClipboard() {
    if (!clipboard) return;
    const target = folderId === "root" ? null : folderId;
    if (clipboard.kind === "files") {
      if (clipboard.mode === "cut") move.mutate({ ids: clipboard.ids, target });
      else copy.mutate({ ids: clipboard.ids, target });
    } else if (clipboard.mode === "cut") {
      moveFolderM.mutate({ id: clipboard.id, target });
      setClipboard(null);
    } else copyFolderM.mutate({ id: clipboard.id, target });
  }

  async function copyDownloadLink(id: string) {
    try {
      const { downloadToken, expiresIn } = await api<{ downloadToken: string; expiresIn: number }>(`/api/download-token/${id}`, { method: "POST" });
      const url = `${location.origin}${API_URL}/api/download/${id}?dt=${encodeURIComponent(downloadToken)}`;
      // Take the lifetime from the server rather than hard-coding it, so the
      // wording cannot drift out of step with the token that was just issued.
      const hours = Math.round((expiresIn ?? 3600) / 3600);
      const validFor = hours >= 1 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.max(1, Math.round((expiresIn ?? 3600) / 60))} minutes`;
      try {
        await navigator.clipboard.writeText(url);
        pushToast({ type: "success", title: "Download link copied", body: `Valid for ${validFor}.` });
      } catch {
        // Clipboard needs a secure context (HTTPS); fall back to a prompt.
        window.prompt(`Copy this download link (valid ${validFor}):`, url);
      }
    } catch (e) {
      pushToast({ type: "error", title: "Could not create link", body: (e as Error).message.slice(0, 120) });
    }
  }

  // Right-click on empty space: Finder-style background menu instead of the browser's own.
  function openBackgroundMenu(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest(".files-file-row, .files-folder-row, input, textarea")) return;
    e.preventDefault();
    const items: MenuItem[] = [
      { label: "New Folder", icon: FolderPlus, disabled: searching, onClick: () => { const n = prompt("New folder name"); if (n?.trim()) createFolder.mutate(n.trim()); } },
      { label: "Upload Files…", icon: Upload, onClick: () => fileInput.current?.click() },
      { label: "Upload Folder…", icon: FolderUp, disabled: searching, onClick: () => folderInput.current?.click() },
    ];
    if (clipboard) items.push({ label: "Paste", icon: ClipboardPaste, onClick: pasteClipboard });
    items.push("divider",
      { label: view === "grid" ? "View as List" : "View as Icons", icon: view === "grid" ? ListIcon : LayoutGrid, onClick: () => setView(view === "grid" ? "list" : "grid") },
      { label: `Sort by Name${sort.key === "name" ? " ✓" : ""}`, icon: ArrowUpDown, onClick: () => setSort({ key: "name", dir: 1 }) },
      { label: `Sort by Date Added${sort.key === "date" ? " ✓" : ""}`, icon: ArrowUpDown, onClick: () => setSort({ key: "date", dir: -1 }) },
      { label: `Sort by Size${sort.key === "size" ? " ✓" : ""}`, icon: ArrowUpDown, onClick: () => setSort({ key: "size", dir: -1 }) },
    );
    if (rows.length) items.push("divider", { label: "Select All", icon: CheckSquare, onClick: () => setSelected(new Set(rows.map((f) => f.id))) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  }

  function openFileMenu(e: React.MouseEvent, file: FileRow) {
    e.preventDefault();
    const items: MenuItem[] = [];
    if (canPreview(file)) items.push({ label: "Open", icon: Eye, onClick: () => nav(`/view/${file.id}`) });
    items.push(
      { label: "Download", icon: Download, onClick: () => void downloadOne(file.id) },
      { label: "Copy download link", icon: Link2, onClick: () => void copyDownloadLink(file.id) },
      { label: "Cut", icon: Scissors, onClick: () => setClipboard({ mode: "cut", kind: "files", ids: [file.id] }) },
      { label: "Copy", icon: Copy, onClick: () => setClipboard({ mode: "copy", kind: "files", ids: [file.id] }) },
      "divider",
      { label: "Rename", icon: Pencil, onClick: () => setRenaming(file) },
      { label: "Move to folder…", icon: FolderInput, onClick: () => setMoveIds([file.id]) },
      "divider",
      { label: "Delete", icon: Trash2, danger: true, onClick: () => setConfirmDel({ ids: [file.id], label: file.name }) },
    );
    setMenu({ x: e.clientX, y: e.clientY, items });
  }

  function openFolderMenu(e: React.MouseEvent, folder: FolderRow) {
    e.preventDefault();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: "Open", icon: FolderOpen, onClick: () => openFolder(folder.id) },
        { label: "Download as ZIP", icon: FileArchive, onClick: () => {
          void downloadZip({ folderId: folder.id }).catch((error: Error) =>
            pushToast({ type: "error", title: "ZIP failed", body: error.message.slice(0, 120) }));
        } },
        { label: "Cut", icon: Scissors, onClick: () => setClipboard({ mode: "cut", kind: "folder", id: folder.id }) },
        { label: "Copy", icon: Copy, onClick: () => setClipboard({ mode: "copy", kind: "folder", id: folder.id }) },
        "divider",
        { label: "Rename", icon: Pencil, onClick: () => { const n = prompt("Rename folder", folder.name); if (n?.trim()) renameFolderM.mutate({ id: folder.id, name: n.trim() }); } },
        { label: "Move to folder…", icon: FolderInput, onClick: () => {
          if (selectedFolders.has(folder.id) && selectedFolders.size > 1) setMoveFolderIds([...selectedFolders]);
          else setMoveFolderId(folder.id);
        } },
        "divider",
        { label: "Delete", icon: Trash2, danger: true, onClick: () => { if (confirm(`Delete folder "${folder.name}"? Its files return to the library root.`)) deleteFolder.mutate(folder.id); } },
      ],
    });
  }

  function beginLongPress(e: React.PointerEvent, open: () => void) {
    if (e.pointerType !== "touch") return;
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(open, 520);
  }
  function cancelLongPress() {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only when Files is the focused window and you're not typing somewhere.
      if (!window.location.pathname.startsWith("/files")) return;
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true]");
      if (typing) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected.size && !renaming) {
        e.preventDefault();
        setConfirmDel({ ids: Array.from(selected), label: `${selected.size} file${selected.size === 1 ? "" : "s"}` });
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && clipboard) {
        e.preventDefault();
        pasteClipboard();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clipboard, renaming, selected]);

  async function downloadOne(id: string) {
    const { downloadToken } = await api<{ downloadToken: string; expiresIn: number }>(`/api/download-token/${id}`, { method: "POST" });
    window.location.href = `${API_URL}/api/download/${id}?dt=${encodeURIComponent(downloadToken)}`;
  }

  async function onUpload(list: FileList | null, preserveFolders = false) {
    if (!list?.length) return;
    const pending = Array.from(list);
    let failed = 0;
    for (const [index, file] of pending.entries()) {
      const isTorrent = !preserveFolders && file.name.toLowerCase().endsWith(".torrent");
      try {
        setUploadPct(Math.round((index / pending.length) * 100));
        if (isTorrent) { const result = await uploadTorrentFile(file); requestTorrentFileSelection(result.id); pushToast({ type: "success", title: "Torrent added", body: "Choose which files you want." }); qc.invalidateQueries({ queryKey: ["torrents"] }); }
        else { await uploadFile(file, (f) => setUploadPct(Math.round(((index + f) / pending.length) * 100)), { relativePath: preserveFolders ? file.webkitRelativePath : undefined, parentFolderId: folderId === "root" ? null : folderId }); }
        invalidate();
      } catch (e) {
        failed += 1;
        pushToast({ type: "error", title: "Upload failed", body: (e as Error).message.slice(0, 140) });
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
      setRemoteUrl("");
      pushToast({ type: "success", title: "Download started", body: "Awosanmo is saving the file in the background." });
      qc.invalidateQueries({ queryKey: ["url-downloads"] });
      qc.invalidateQueries({ queryKey: ["files"] });
      qc.invalidateQueries({ queryKey: ["storage"] });
    },
    onError: (e: Error) => pushToast({ type: "error", title: "Could not add URL", body: e.message.slice(0, 140) })
  });

  const rows = useMemo(() => {
    const list = (files.data ?? []).filter((file) => filter === "all" || previewKind(file) === filter);
    // While searching, keep the server's best-match-first order unless a column was clicked.
    if (searching && !sortTouched) return list;
    const byName = (a: FileRow, b: FileRow) => a.name.localeCompare(b.name, undefined, { numeric: true });
    if (sort.key === "name") return [...list].sort((a, b) => byName(a, b) * sort.dir);
    const value = (f: FileRow) => sort.key === "size" ? f.size : sort.key === "date" ? f.created_at ?? "" : sort.key === "kind" ? previewKind(f) : f.name.toLowerCase();
    return [...list].sort((a, b) => { const x = value(a), y = value(b); return (x < y ? -1 : x > y ? 1 : byName(a, b)) * sort.dir; });
  }, [files.data, filter, sort, searching, sortTouched]);
  const subfolders = useMemo(() => {
    const list = folders.data?.folders ?? [];
    const byDate = sort.key === "date";
    return [...list].sort((a, b) => (byDate ? (a.created_at ?? "").localeCompare(b.created_at ?? "") : a.name.localeCompare(b.name, undefined, { numeric: true })) * (byDate || sort.key === "name" ? sort.dir : 1));
  }, [folders.data, sort]);
  function sortBy(key: SortKey) { setSort((cur) => ({ key, dir: cur.key === key ? (cur.dir === 1 ? -1 : 1) : 1 })); }
  // Desktop: click selects, ⌘/Ctrl-click adds, Shift-click selects a range. Phones keep tap-to-open / Select mode.
  function clickFile(e: React.MouseEvent, file: FileRow) {
    if ((e.target as HTMLElement).closest("a,button,input")) return;
    if (!isDesktop()) { if (selectMode) toggle(file.id); return; }
    setSelectedFolders(new Set());
    if (e.metaKey || e.ctrlKey) toggle(file.id);
    else if (e.shiftKey && lastClicked.current) {
      const ids = rows.map((r) => r.id); const a = ids.indexOf(lastClicked.current), b = ids.indexOf(file.id);
      if (a >= 0 && b >= 0) setSelected(new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)));
    } else setSelected(new Set([file.id]));
    lastClicked.current = file.id;
  }
  function openFile(file: FileRow) { if (canPreview(file)) nav(`/view/${file.id}`); else void downloadOne(file.id); }
  function openFolder(id: string) { setSelectedFolders(new Set()); setSelected(new Set()); setFolderId(id); }
  const breadcrumb = folders.data?.breadcrumb ?? [];
  const allSelected = rows.length > 0 && selected.size === rows.length;
  const activeUrlDownloads = (urlDownloads.data ?? []).filter((download) => download.status !== "completed");

  function toggle(id: string) {
    setSelectedFolders(new Set());
    setSelected((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  }

  function selectFolder(e: React.MouseEvent, id: string) {
    setSelected(new Set());
    if (e.shiftKey && folderAnchor.current && isDesktop()) {
      const ids = subfolders.map(folder => folder.id);
      const a = ids.indexOf(folderAnchor.current);
      const b = ids.indexOf(id);
      setSelectedFolders(new Set(a < 0 ? [id] : ids.slice(Math.min(a, b), Math.max(a, b) + 1)));
    } else if (selectMode || e.metaKey || e.ctrlKey) {
      setSelectedFolders(previous => {
        const next = new Set(previous);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      setSelectedFolders(new Set([id]));
    }
    folderAnchor.current = id;
  }

  function onFolderDragStart(e: React.DragEvent, id: string) {
    const ids = selectedFolders.has(id) ? [...selectedFolders] : [id];
    dragFolderIds.current = ids;
    dragIds.current = [];
    startMoveDrag(e, ids, "folder");
  }

  // Drag a file (or the whole selection if the dragged file is selected) onto a folder.
  function onFileDragStart(e: React.DragEvent, file: FileRow) {
    const ids = selected.has(file.id) && selected.size > 0 ? Array.from(selected) : [file.id];
    dragIds.current = ids;
    dragFolderIds.current = [];
    startMoveDrag(e, ids, "file");
  }

  function startMoveDrag(e: React.DragEvent, ids: string[], kind: "file" | "folder") {
    setDragging(ids.length);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", ids.join(","));
    // Custom drag ghost so the user clearly sees what they're moving.
    const ghost = document.createElement("div");
    ghost.textContent = `Move ${ids.length} ${kind}${ids.length === 1 ? "" : "s"}`;
    Object.assign(ghost.style, {
      position: "fixed", top: "-1000px", left: "-1000px", padding: "8px 14px", borderRadius: "10px",
      background: "#2563EB", color: "#fff", fontSize: "13px", fontWeight: "700", fontFamily: "inherit",
      boxShadow: "0 10px 30px rgba(0,0,0,.5)", pointerEvents: "none", zIndex: "9999",
    });
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 14, 14);
    setTimeout(() => ghost.remove(), 0);
  }
  function onFileDragEnd() {
    setDragging(0);
    setDropFolder(null);
    dragIds.current = [];
    dragFolderIds.current = [];
  }
  // Allow the drop and show the "move" cursor (not the red not-allowed icon).
  function allowFolderDrop(e: React.DragEvent, target: string) {
    if ((!dragIds.current.length && !dragFolderIds.current.length) || dragFolderIds.current.includes(target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setDropFolder(target);
  }
  function onFolderDrop(e: React.DragEvent, target: string | null) {
    const foldersToMove = dragFolderIds.current;
    const filesToMove = dragIds.current;
    if (!foldersToMove.length && !filesToMove.length) return;
    e.preventDefault();
    e.stopPropagation();
    onFileDragEnd();
    if (foldersToMove.length) {
      if (target === null || !foldersToMove.includes(target)) moveFoldersM.mutate({ ids: foldersToMove, target });
    } else {
      move.mutate({ ids: filesToMove, target });
    }
  }
  // Run a delete after confirmation (single file via remove, multiple via bulk).
  function runConfirmedDelete() {
    if (!confirmDel) return;
    if (confirmDel.ids.length === 1) remove.mutate(confirmDel.ids[0]!);
    else bulkDelete.mutate(confirmDel.ids);
    setConfirmDel(null);
  }

  if (!authed) return <Navigate to="/login" replace />;

  return (
    <Shell>
      <section className="finder-window files-toolbar overflow-hidden glass">
        <div className="finder-titlebar">
          <WindowControls />
          <strong>{searching ? "Search" : breadcrumb.at(-1)?.name ?? "Files"}</strong>
          <span />
        </div>
        <div className="finder-toolbar">
          <div className="finder-nav">
            <button type="button" title="Back" aria-label="Back to the enclosing folder" disabled={folderId === "root"} onClick={() => openFolder(breadcrumb.at(-2)?.id ?? "root")}><ArrowLeft /></button>
            <button type="button" title={view === "grid" ? "Show as list" : "Show as icons"} aria-label={view === "grid" ? "Show as list" : "Show as icons"} className="files-view-toggle" onClick={() => setView(view === "grid" ? "list" : "grid")}>{view === "grid" ? <ListIcon /> : <LayoutGrid />}</button>
          </div>
          <nav className="finder-path" aria-label="Current folder">
            <button onClick={() => openFolder("root")}><Home /> Library</button>
            {!searching && breadcrumb.map((f) => <span key={f.id}><ChevronRight /><button onClick={() => openFolder(f.id)}>{f.name}</button></span>)}
          </nav>
          <div className="files-desktop-tools" role="toolbar" aria-label="File actions">
            <div className="files-upload-menu">
              <button type="button" className="files-tool" aria-haspopup="menu" aria-expanded={filterMenu} title="Show only one type of file" aria-label="Show only one type of file" onClick={() => { setUploadMenu(false); setFilterMenu((o) => !o); }}><Filter />{filter !== "all" ? <span className="files-tool-badge" /> : null}</button>
              {filterMenu ? (
                <div className="files-upload-pop is-left" role="menu" onMouseLeave={() => setFilterMenu(false)}>
                  {([["all", "All types"], ["video", "Videos"], ["audio", "Audio"], ["image", "Images"], ["pdf", "PDF"], ["epub", "EPUB"], ["text", "Text"]] as const).map(([value, label], i) => (
                    <button key={value} type="button" role="menuitemradio" aria-checked={filter === value} className={i === 1 ? "has-sep" : ""} onClick={() => { setFilter(value); setFilterMenu(false); }}>
                      <span className="files-check">{filter === value ? "✓" : ""}</span>{label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button type="button" className="files-tool" title="New folder" aria-label="New folder" disabled={searching} onClick={() => { const n = prompt("New folder name"); if (n?.trim()) createFolder.mutate(n.trim()); }}><FolderPlus /></button>
            {clipboard ? <button type="button" className="files-tool" title="Paste here" aria-label="Paste here" onClick={pasteClipboard}><ClipboardPaste /></button> : null}
            <div className="files-upload-menu">
              <button type="button" className="files-tool is-primary" aria-haspopup="menu" aria-expanded={uploadMenu} disabled={uploadPct !== null} title="Upload" onClick={() => { setFilterMenu(false); setUploadMenu((o) => !o); }}><Upload /><span>{uploadPct === null ? "Upload" : `${uploadPct}%`}</span><ChevronDown /></button>
              {uploadMenu ? (
                <div className="files-upload-pop" role="menu" onMouseLeave={() => setUploadMenu(false)}>
                  <button type="button" role="menuitem" onClick={() => { setUploadMenu(false); fileInput.current?.click(); }}><Upload /> Files…</button>
                  <button type="button" role="menuitem" disabled={searching} onClick={() => { setUploadMenu(false); folderInput.current?.click(); }}><FolderUp /> Folder…</button>
                </div>
              ) : null}
            </div>
          </div>
          <label className="finder-search"><Search /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all files" aria-label="Search files" /></label>
        </div>
        <div className="finder-actionbar">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <h1 className="files-heading text-2xl font-bold tracking-tight">{breadcrumb.at(-1)?.name ?? "All files"}</h1>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="finder-filter" title="Filter files"><Filter className="h-4 w-4" /><select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter files by type"><option value="all">All types</option><option value="video">Videos</option><option value="audio">Audio</option><option value="image">Images</option><option value="pdf">PDF</option><option value="epub">EPUB</option><option value="text">Text</option></select></label>
            <button type="button" onClick={() => { if (selectMode) { setSelected(new Set()); setSelectedFolders(new Set()); } setSelectMode((on) => !on); }} className="ios-select-btn" aria-pressed={selectMode}>{selectMode ? "Done" : "Select"}</button>
            <button type="button" onClick={() => setMobileUrlOpen((open) => !open)} className="mobile-url-trigger mobile-tool" title="Add from URL" aria-label="Add from URL"><Link2 className="h-4 w-4" /></button>
            <form onSubmit={(e) => { e.preventDefault(); const url = remoteUrl.trim(); if (url) addUrl.mutate(url); }} className={`finder-url-form flex gap-2 sm:w-80 ${mobileUrlOpen ? "is-open" : ""}`}>
              <label className="relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={remoteUrl} onChange={(e) => setRemoteUrl(e.target.value)} placeholder="Add URL" className="min-h-12 w-full rounded-xl border border-line bg-white/[0.04] pl-10 pr-3 text-white outline-none focus:ring-2 focus:ring-stream" />
              </label>
              <button disabled={addUrl.isPending || !remoteUrl.trim()} className="grid h-12 w-12 place-items-center rounded-xl border border-line bg-white/[0.04] text-slate-200 transition hover:bg-white/10 disabled:opacity-50" aria-label="Add URL"><Link2 className="h-4 w-4" /></button>
            </form>
            <button type="button" onClick={() => { const n = prompt("New folder name"); if (n?.trim()) createFolder.mutate(n.trim()); }} disabled={searching} title="New folder" aria-label="New folder" className="mobile-tool flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-white/[0.04] px-4 font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40">
              <FolderPlus className="h-4 w-4" /> <span>New folder</span>
            </button>
            <button type="button" onClick={() => fileInput.current?.click()} disabled={uploadPct !== null} title="Upload files" aria-label="Upload files" className="mobile-tool flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-5 font-bold text-white transition hover:bg-accent2 disabled:opacity-50">
              <Upload className="h-4 w-4" /><span>{uploadPct === null ? "Upload" : `${uploadPct}%`}</span>
            </button>
            <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => onUpload(e.target.files)} />
            <button type="button" onClick={() => folderInput.current?.click()} disabled={uploadPct !== null || searching} title="Upload folder" aria-label="Upload folder" className="mobile-tool flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-white/[0.04] px-4 font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40">
              <FolderUp className="h-4 w-4" /> <span>Upload folder</span>
            </button>
            <input ref={bindFolderInput} type="file" multiple className="hidden" onChange={(e) => onUpload(e.target.files, true)} />
            {clipboard ? <button type="button" onClick={pasteClipboard} className="clipboard-paste flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-white/[0.04] px-4 font-semibold text-slate-200"><ClipboardPaste className="h-4 w-4" /> Paste here</button> : null}
          </div>
        </div>
        {uploadPct !== null && <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-stream transition-all" style={{ width: `${uploadPct}%` }} /></div>}

        </div>
      </section>

      {activeUrlDownloads.length > 0 && (
        <section className="finder-selection space-y-3 px-4 py-3 glass" aria-label="URL downloads">
          {activeUrlDownloads.map((download) => {
            const pct = download.size > 0 ? Math.min(100, (download.downloaded / download.size) * 100) : 0;
            return <div key={download.id}>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-semibold">{download.name}</span>
                <span className={download.status === "error" || download.status === "interrupted" ? "shrink-0 text-rose-400" : "shrink-0 text-stream"}>
                  {download.size > 0 ? `${pct.toFixed(1)}%` : formatBytes(download.downloaded)}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-stream transition-all" style={{ width: `${pct}%` }} /></div>
              {download.error ? <p className="mt-1 truncate text-xs text-rose-400">{download.error}</p> : null}
            </div>;
          })}
        </section>
      )}

      {/* Bulk action bar */}
      {rows.length > 0 && (
        <section className={`finder-selection flex flex-wrap items-center gap-3 px-4 py-3 glass ${selected.size || selectedFolders.size ? "" : "files-selection-idle"}`}>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={allSelected} onChange={() => { setSelectedFolders(new Set()); setSelected(allSelected ? new Set() : new Set(rows.map((f) => f.id))); }} className="h-4 w-4 accent-emerald-400" />
            {selected.size > 0 ? `${selected.size} selected` : "Select all"}
          </label>
          {selectedFolders.size > 0 && <button onClick={() => setMoveFolderIds([...selectedFolders])} className="flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:bg-white/10">
            <FolderInput className="h-4 w-4" /> Move {selectedFolders.size} folder{selectedFolders.size === 1 ? "" : "s"}
          </button>}
          {selected.size > 0 && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => downloadZip(Array.from(selected)).catch((e) => pushToast({ type: "error", title: "ZIP failed", body: (e as Error).message.slice(0, 120) }))} className="flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:bg-white/10"><FileArchive className="h-4 w-4" /> Download ZIP</button>
              <button onClick={() => setMoveIds(Array.from(selected))} className="flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:bg-white/10"><FolderInput className="h-4 w-4" /> Move</button>
              <button onClick={() => { setClipboard({ mode: "cut", kind: "files", ids: Array.from(selected) }); setSelected(new Set()); }} className="files-bar-extra flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:bg-white/10"><Scissors className="h-4 w-4" /> Cut</button>
              <button onClick={() => { setClipboard({ mode: "copy", kind: "files", ids: Array.from(selected) }); setSelected(new Set()); }} className="files-bar-extra flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:bg-white/10"><Copy className="h-4 w-4" /> Copy</button>
              <button
                type="button"
                onClick={() => setConfirmDel({ ids: Array.from(selected), label: `${selected.size} selected file${selected.size === 1 ? "" : "s"}` })}
                disabled={bulkDelete.isPending || remove.isPending}
                className="flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm text-slate-400 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
              <button onClick={() => setSelected(new Set())} className="files-bar-extra flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-slate-400 transition hover:bg-white/10"><X className="h-4 w-4" /> Clear</button>
            </div>
          )}
        </section>
      )}

      <section
        className={`finder-content relative overflow-hidden glass ${externalDrop ? "ring-2 ring-inset ring-stream" : ""}`}
        onDragEnter={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setExternalDrop(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setExternalDrop(false); }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setExternalDrop(true); } else if (dragging > 0) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
        onDrop={(e) => { e.preventDefault(); setExternalDrop(false); if (e.dataTransfer.files.length) void onUpload(e.dataTransfer.files); else if (dragging > 0) onFileDragEnd(); }}
      >
        {externalDrop ? <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-sky-500/15 backdrop-blur-sm"><div className="rounded-xl bg-white/90 px-5 py-3 font-semibold text-slate-900 shadow-xl">Drop files to upload</div></div> : null}
        <div className="files-body">
        <aside className="files-sidebar" aria-label="Favourites">
          <p>Favourites</p>
          <button type="button" className={folderId === "root" && !searching ? "is-current" : ""} onClick={() => { setQuery(""); openFolder("root"); }} onDragOver={(e) => allowFolderDrop(e, "root")} onDrop={(e) => onFolderDrop(e, null)}><Home /> Library</button>
          {(rootFolders.data?.folders ?? []).map((f) => (
            <button type="button" key={f.id} className={`${breadcrumb[0]?.id === f.id && !searching ? "is-current" : ""} ${dropFolder === f.id ? "is-drop" : ""}`} onClick={() => { setQuery(""); openFolder(f.id); }}
              onDragOver={(e) => allowFolderDrop(e, f.id)} onDragLeave={() => setDropFolder((cur) => (cur === f.id ? null : cur))} onDrop={(e) => onFolderDrop(e, f.id)}>
              <FolderIcon name={f.name} /> <span>{f.name}</span>
            </button>
          ))}
        </aside>
        <div className="files-main" onContextMenu={openBackgroundMenu} onClick={(e) => { if (isDesktop() && e.target === e.currentTarget) { setSelected(new Set()); setSelectedFolders(new Set()); } }}>
        <div className="files-columns" role="row">
          {([["name", "Name"], ["date", "Date Added"], ["size", "Size"], ["kind", "Kind"]] as [SortKey, string][]).map(([key, label]) => (
            <button type="button" key={key} onClick={() => sortBy(key)} className={`files-h-${key} ${sort.key === key ? "is-sorted" : ""}`} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
              {label}{sort.key === key ? <span aria-hidden="true">{sort.dir === 1 ? "⌃" : "⌄"}</span> : null}
            </button>
          ))}
          <span />
        </div>
        <div className={`files-list divide-y divide-white/[0.06] ${view === "grid" ? "is-grid" : ""}`} onClick={(e) => { if (isDesktop() && e.target === e.currentTarget) { setSelected(new Set()); setSelectedFolders(new Set()); } }}>
          {/* Subfolders */}
          {!searching && subfolders.map((f) => (
            <article
              key={f.id}
              draggable
              onDragStart={(e) => onFolderDragStart(e, f.id)}
              onDragEnd={onFileDragEnd}
              onContextMenu={(e) => openFolderMenu(e, f)}
              onPointerDown={(e) => beginLongPress(e, () => openFolderMenu({ preventDefault() {}, clientX: e.clientX, clientY: e.clientY } as React.MouseEvent, f))}
              onPointerUp={cancelLongPress}
              onPointerCancel={cancelLongPress}
              onPointerMove={cancelLongPress}
              onDragOver={(e) => allowFolderDrop(e, f.id)}
              onDragLeave={() => setDropFolder((cur) => (cur === f.id ? null : cur))}
              onDrop={(e) => onFolderDrop(e, f.id)}
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest("input,button") && (isDesktop() || selectMode)) selectFolder(e, f.id);
              }}
              onDoubleClick={(e) => { if (isDesktop() && !(e.target as HTMLElement).closest("input")) openFolder(f.id); }}
              className={`files-folder-row grid min-w-0 grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition ${selectedFolders.has(f.id) ? "is-selected" : ""} ${dropFolder === f.id ? "bg-accent/25 ring-2 ring-inset ring-accent" : dragging ? "bg-accent/[0.07] ring-1 ring-inset ring-accent/30" : "hover:bg-white/5"}`}
            >
              <input type="checkbox" checked={selectedFolders.has(f.id)} onChange={(e) => {
                const checked = e.currentTarget.checked;
                setSelected(new Set());
                setSelectedFolders(previous => {
                  const next = new Set(previous);
                  if (checked) next.add(f.id);
                  else next.delete(f.id);
                  return next;
                });
                folderAnchor.current = f.id;
              }} className="folder-select-checkbox h-4 w-4 accent-emerald-400" aria-label={`Select folder ${f.name}`} />
              <button onClick={(e) => { if (isDesktop() || selectMode) selectFolder(e, f.id); else openFolder(f.id); }} className="flex min-w-0 items-center gap-3 text-left">
                <FolderIcon name={f.name} />
                <span className="truncate font-semibold text-white">{f.name}{dropFolder === f.id ? <span className="ml-2 text-xs font-medium text-accent2">Drop to move here</span> : null}</span>
              </button>
              <span className="files-col files-date">{formatDate(f.created_at)}</span>
              <span className="files-col">--</span>
              <span className="files-col files-kind">Folder</span>
              <span className="files-col files-acts" />
            </article>
          ))}
          {/* Files */}
          {rows.map((file) => (
            <article key={file.id} draggable onDragStart={(e) => onFileDragStart(e, file)} onDragEnd={onFileDragEnd} onContextMenu={(e) => openFileMenu(e, file)} onPointerDown={(e) => beginLongPress(e, () => openFileMenu({ preventDefault() {}, clientX: e.clientX, clientY: e.clientY } as React.MouseEvent, file))} onPointerUp={cancelLongPress} onPointerCancel={cancelLongPress} onPointerMove={cancelLongPress} onClick={(e) => clickFile(e, file)} onDoubleClick={(e) => { if (isDesktop() && !(e.target as HTMLElement).closest("a,button,input")) openFile(file); }} className={`files-file-row flex min-w-0 cursor-grab items-center gap-3 px-3 py-3 transition active:cursor-grabbing sm:px-4 ${selected.has(file.id) ? "is-selected bg-accent/10" : "hover:bg-white/5"}`}>
              <input type="checkbox" checked={selected.has(file.id)} onChange={() => toggle(file.id)} className="h-4 w-4 shrink-0 self-center accent-emerald-400" aria-label={`Select ${file.name}`} />
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <FileThumb file={file} />
                <div className="min-w-0">
                  {canPreview(file) ? <Link to={`/view/${file.id}`} className="files-name-link block truncate font-semibold text-white transition hover:text-stream">{file.name}</Link> : null}
                  <p className={`files-name truncate font-semibold text-white ${canPreview(file) ? "has-link" : ""}`} title={file.name}>{file.name}</p>
                  <p className="files-subline mt-1 truncate text-xs text-slate-400">{[formatBytes(file.size), fileDetail(file, searching)].filter(Boolean).join(" · ")}</p>
                  {searching ? <p className="files-where truncate">in {file.folder_name ?? "Library"}</p> : null}
                </div>
              </div>
              <span className="files-col files-date">{formatDate(file.created_at)}</span>
              <span className="files-col">{formatBytes(file.size)}</span>
              <span className="files-col files-kind capitalize">{previewKind(file)}</span>
              <div className="file-actions flex shrink-0 gap-1 md:justify-end">
                {canPreview(file) ? <Link to={`/view/${file.id}`} className="hidden h-10 w-10 place-items-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-stream sm:grid" aria-label="Open"><Eye className="h-4 w-4" /></Link> : null}
                <button onClick={() => void downloadOne(file.id)} className="grid h-10 w-10 place-items-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-stream" aria-label="Download"><Download className="h-4 w-4" /></button>
                <button onClick={() => setRenaming(file)} className="hidden h-10 w-10 place-items-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-stream sm:grid" aria-label="Rename"><Pencil className="h-4 w-4" /></button>
              </div>
            </article>
          ))}
          {!rows.length && !subfolders.length ? <div className="p-10 text-center text-slate-400">{searching ? "No files match your search." : "This folder is empty. Upload files or a .torrent, or create a folder."}</div> : null}
        </div>
        <footer className="files-statusbar">
          {(searching ? 0 : subfolders.length) + rows.length} item{(searching ? 0 : subfolders.length) + rows.length === 1 ? "" : "s"}{selected.size + selectedFolders.size ? `, ${selected.size + selectedFolders.size} selected` : ""}{storage.data ? ` · ${formatBytes(storage.data.available)} available` : ""}
        </footer>
        </div>
        </div>
      </section>

      {/* Drag hint banner */}
      {dragging > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4">
          <div className="panel flex items-center gap-2 px-4 py-2.5 text-sm">
            <FolderInput className="h-4 w-4 text-accent2" />
            <span className="font-medium text-white">Drop on a folder or a sidebar folder to move {dragging === 1 ? "this item" : `${dragging} items`}</span>
          </div>
        </div>
      ) : null}

      {/* Right-click context menu */}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}

      {/* Move modal */}
      {moveIds ? <MovePicker onClose={() => setMoveIds(null)} onPick={(target) => move.mutate({ ids: moveIds, target })} /> : null}
      {moveFolderIds ? <MovePicker excludedIds={moveFolderIds} onClose={() => setMoveFolderIds(null)} onPick={(target) => moveFoldersM.mutate({ ids: moveFolderIds, target })} /> : null}
      {moveFolderId ? <MovePicker excludedIds={[moveFolderId]} onClose={() => setMoveFolderId(null)} onPick={(target) => moveFolderM.mutate({ id: moveFolderId, target })} /> : null}

      {/* Delete confirmation */}
      {confirmDel ? (
        <div className="scrim grid place-items-center px-4" onClick={() => setConfirmDel(null)}>
          <div onClick={(e) => e.stopPropagation()} className="panel w-full max-w-md p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-300"><Trash2 className="h-5 w-5" /></span>
              <h2 className="text-lg font-bold text-white">Delete {confirmDel.ids.length === 1 ? "file" : `${confirmDel.ids.length} files`}?</h2>
            </div>
            <p className="mt-3 text-sm text-slate-400">
              <span className="break-words font-medium text-slate-200 [overflow-wrap:anywhere]">{confirmDel.label}</span> will be permanently removed from your storage. This can’t be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setConfirmDel(null)} className="btn-ghost min-h-11">Cancel</button>
              <button onClick={runConfirmedDelete} className="btn-danger min-h-11">Delete</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Rename modal */}
      {renaming ? (
        <form onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); rename.mutate({ id: renaming.id, name: String(form.get("name") ?? "") }); }} className="scrim grid place-items-center px-4">
          <div className="panel w-full max-w-md p-6">
            <h2 className="text-lg font-bold text-white">Rename file</h2>
            <input name="name" defaultValue={renaming.name} autoFocus className="field mt-4" />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRenaming(null)} className="btn-ghost min-h-11">Cancel</button>
              <button className="btn-primary min-h-11 px-5">Save</button>
            </div>
          </div>
        </form>
      ) : null}
    </Shell>
  );
}

function fileDetail(file: FileRow, searching = false) {
  // Keep this user-facing: resolution and duration only. No codec/transcode jargon.
  // Search spans every folder, so there the folder the file lives in is shown too.
  const folder = searching ? (file.folder_name ?? "Library") : undefined;
  return [file.width && file.height ? `${file.width}x${file.height}` : null, formatDuration(file.duration), folder ? `in ${folder}` : null]
    .filter(Boolean)
    .join(" · ");
}

function FileGlyph({ file }: { file: FileRow }) {
  const kind = previewKind(file);
  const base = "grid h-10 w-10 shrink-0 place-items-center rounded-xl";
  if (kind === "video") return <span className={`${base} bg-emerald-500/15 text-emerald-300`}><Film className="h-5 w-5" /></span>;
  if (kind === "audio") return <span className={`${base} bg-violet/20 text-blue-600`}><Music className="h-5 w-5" /></span>;
  if (kind === "image") return <span className={`${base} bg-sky-400/15 text-sky-300`}><ImageIcon className="h-5 w-5" /></span>;
  if (kind === "pdf" || kind === "epub" || kind === "text") return <span className={`${base} bg-rose-400/15 text-rose-300`}><FileText className="h-5 w-5" /></span>;
  return <span className={`${base} bg-white/10 text-slate-300`}><FileArchive className="h-5 w-5" /></span>;
}

function FileThumb({ file }: { file: FileRow }) {
  const [failed, setFailed] = useState(false);
  const isFlac = /\.flac$/i.test(file.name);
  const [cover, setCover] = useState<string | null>(null);
  const canThumb = !failed && !isFlac && (file.thumbnail_path || previewKind(file) === "image");
  const thumb = useQuery({
    queryKey: ["thumb-token", file.id],
    queryFn: () => api<{ streamToken: string }>(`/api/stream-token/${file.id}`, { method: "POST" }),
    enabled: Boolean(canThumb),
    staleTime: 45 * 60 * 1000
  });
  // FLACs in the music library carry album art: use the same cover endpoint the Music app uses.
  useEffect(() => {
    if (!isFlac) return;
    let active = true; let url: string | null = null;
    void authenticatedFetch(`/api/music/library/${file.id}/cover`).then(async response => {
      if (!response.ok || !active) return;
      url = URL.createObjectURL(await response.blob()); setCover(url);
    }).catch(() => undefined);
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file.id, isFlac]);
  const src = cover ?? (!failed && thumb.data?.streamToken ? `${API_URL}/api/thumbnail/${file.id}?st=${encodeURIComponent(thumb.data.streamToken)}` : null);
  if (src) {
    return (
      <span className="file-thumb h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white/10">
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => { setFailed(true); setCover(null); }} />
      </span>
    );
  }
  return <FileGlyph file={file} />;
}

function MovePicker({ onClose, onPick, excludedIds = [] }: { onClose: () => void; onPick: (target: string | null) => void; excludedIds?: string[] }) {
  const [parent, setParent] = useState("root");
  const listing = useQuery({ queryKey: ["folders", "picker", parent], queryFn: () => api<FolderList>(`/api/folders?parent=${parent}`) });
  const trail = listing.data?.breadcrumb ?? [];
  return (
    <div className="scrim grid place-items-center px-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="panel w-full max-w-md p-5">
        <h2 className="text-lg font-bold text-white">Move to folder</h2>
        <nav className="mt-3 flex items-center gap-1 overflow-x-auto text-sm text-slate-400"><button onClick={() => setParent("root")} className="px-2 py-1">Library</button>{trail.map((f) => <span key={f.id} className="flex items-center"><ChevronRight className="h-4 w-4" /><button onClick={() => setParent(f.id)} className="px-2 py-1">{f.name}</button></span>)}</nav>
        <div className="mt-3 max-h-72 space-y-1 overflow-auto border-y border-line py-2">
          {(listing.data?.folders ?? []).filter((f) => !excludedIds.includes(f.id)).map((f) => (
            <button key={f.id} onDoubleClick={() => setParent(f.id)} onClick={() => setParent(f.id)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-slate-200 transition hover:bg-white/10"><Folder className="h-4 w-4 text-blue-600" /> <span className="flex-1">{f.name}</span><ChevronRight className="h-4 w-4" /></button>
          ))}
          {!listing.data?.folders.length ? <p className="px-3 py-4 text-center text-sm text-slate-400">No subfolders here.</p> : null}
        </div>
        <div className="mt-4 flex justify-end gap-2"><button onClick={onClose} className="btn-ghost">Cancel</button><button onClick={() => onPick(parent === "root" ? null : parent)} className="btn-primary">Move here</button></div>
      </div>
    </div>
  );
}

const FOLDER_TINTS: Record<string, string> = { music: "folder-music", pictures: "folder-pictures", photos: "folder-pictures", downloads: "folder-downloads", movies: "folder-movies", videos: "folder-movies", documents: "folder-documents", "personal documents": "folder-documents" };
function FolderIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 40 32" className={`folder-icon ${FOLDER_TINTS[name.toLowerCase()] ?? ""}`} aria-hidden="true">
      <path className="folder-back" d="M3 6a3 3 0 0 1 3-3h9l3 3.5h16a3 3 0 0 1 3 3V27a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" />
      <path className="folder-front" d="M3 11.5a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3V27a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" />
    </svg>
  );
}
