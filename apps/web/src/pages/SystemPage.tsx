import { Navigate } from "react-router-dom";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Copy, HardDrive, Image, KeyRound, Radio, RotateCcw, Server, Smartphone, Upload } from "lucide-react";
import { Shell, useWallpaper, WindowControls } from "../components/Shell";
import { TwoFactorSettings } from "../components/TwoFactorSettings";
import { api, authenticatedFetch, logout, token } from "../lib/api";
import { formatBytes, formatEta } from "../lib/format";
import { pushToast } from "../components/Toast";

type CountRow = { status?: string; media_kind?: string; probe_status?: string; count: number; size?: number };
type RecentRow = { type: string; title: string; detail: string; timestamp: string };
type Status = {
  app: { uptime: number; node: string; env: string; dataDir: string; torrentPort: number };
  host: { platform: string; arch: string; cpus: number; loadavg: number[]; totalMemory: number; freeMemory: number };
  process: { rss: number; heapUsed: number; heapTotal: number; external: number };
  storage: { used: number; available: number; total: number; dataDir: string };
  quota: { used: number; quota: number; available: number; unlimited: boolean };
  security: { allowRegistration: boolean };
  torrents: CountRow[];
  files: CountRow[];
  probes: CountRow[];
  recent: RecentRow[];
};

export function SystemPage() {
  const authed = !!token();
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const status = useQuery({ queryKey: ["admin-status"], queryFn: () => api<Status>("/api/admin/status"), refetchInterval: 5000, enabled: authed });
  const changePassword = useMutation({
    mutationFn: () => api("/api/account/password", { method: "POST", body: JSON.stringify({ currentPassword, nextPassword }) }),
    onSuccess: () => {
      setCurrentPassword("");
      setNextPassword("");
      setPasswordMessage("Password changed. Other sessions were signed out.");
    },
    onError: (error: Error) => setPasswordMessage(error.message.slice(0, 160))
  });
  const data = status.data;
  const [section, setSection] = useState<Section>("appearance");
  // On phones the section list and the section pane are separate screens, as in iOS Settings.
  const [drilled, setDrilled] = useState(false);

  if (!authed) return <Navigate to="/login" replace />;

  const sections: { id: Section; label: string; icon: typeof Radio; tint: string }[] = [
    { id: "appearance", label: "Appearance", icon: Image, tint: "#0a84ff" },
    { id: "security", label: "Password & Security", icon: KeyRound, tint: "#8e8e93" },
    { id: "connections", label: "Connections", icon: Smartphone, tint: "#34c759" },
    { id: "storage", label: "Storage", icon: HardDrive, tint: "#ff9f0a" },
    { id: "about", label: "About this Server", icon: Server, tint: "#5e5ce6" },
  ];
  const current = sections.find((item) => item.id === section)!;
  const open = (id: Section) => { setSection(id); setDrilled(true); };

  return (
    <Shell>
      <section className="settings-window glass">
        <div className="finder-titlebar settings-titlebar">
          <WindowControls />
          <button type="button" className="ios-back" onClick={() => setDrilled(false)} hidden={!drilled}>‹ Settings</button>
          <strong className="text-sm"><span className="settings-title-desktop">{current.label}</span><span className="settings-title-mobile">{drilled ? current.label : "Settings"}</span></strong>
          <span />
        </div>
        <div className={`settings-layout ${drilled ? "is-drilled" : ""}`}>
          <nav className="settings-sidebar" aria-label="Settings sections">
            {sections.map(({ id, label, icon: Icon, tint }) => (
              <button key={id} type="button" onClick={() => open(id)} aria-current={section === id ? "page" : undefined} className={section === id ? "is-active" : ""}>
                <span className="settings-glyph" style={{ background: tint }}><Icon className="h-3.5 w-3.5" /></span><span className="flex-1">{label}</span><ChevronRight className="ios-chevron h-4 w-4" />
              </button>
            ))}
            <button type="button" className="ios-signout" onClick={() => void logout()}>Log Out</button>
          </nav>
          <div className="settings-pane">
            {section === "appearance" && <>
              <AppearanceSettings />
              <Group title="Theme"><Row label="Appearance" value={<AppearancePicker />} /></Group>
            </>}
            {section === "security" && <>
              <Group title="Change password">
                <form onSubmit={(e) => { e.preventDefault(); changePassword.mutate(); }} className="settings-form">
                  <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" className="field" autoComplete="current-password" />
                  <input type="password" value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} placeholder="New password" title="At least 8 characters" className="field" autoComplete="new-password" />
                  <button disabled={changePassword.isPending || currentPassword.length < 1 || nextPassword.length < 8} className="btn-primary min-h-10 px-5">{changePassword.isPending ? "Saving…" : "Change"}</button>
                </form>
                {passwordMessage ? <p className="settings-note">{passwordMessage}</p> : null}
              </Group>
              <div className="settings-embedded"><TwoFactorSettings /></div>
            </>}
            {section === "connections" && <>
              <div className="settings-embedded"><WebdavSettings /></div>
              <Group title="Developers"><a href="/api/docs" target="_blank" rel="noreferrer" className="settings-row settings-link"><span>API documentation</span><span className="settings-value">Opens Swagger ↗</span></a></Group>
            </>}
            {!data && (section === "storage" || section === "about") && <p className="settings-note">Loading server status…</p>}
            {data && section === "storage" && <>
              <div className="settings-usage">
                <div className="flex items-baseline justify-between"><strong>{formatBytes(data.storage.used)} used</strong><span className="settings-value">{formatBytes(data.storage.available)} free of {formatBytes(data.storage.total)}</span></div>
                <div className="settings-bar">{data.files.filter((row) => (row.size ?? 0) > 0).map((row) => <span key={row.media_kind} title={`${row.media_kind}: ${formatBytes(row.size ?? 0)}`} style={{ width: `${Math.max(0.5, ((row.size ?? 0) / Math.max(1, data.storage.total)) * 100)}%`, background: KIND_COLOURS[row.media_kind ?? ""] ?? "#8e8e93" }} />)}</div>
                <div className="settings-legend">{data.files.map((row) => <span key={row.media_kind}><i style={{ background: KIND_COLOURS[row.media_kind ?? ""] ?? "#8e8e93" }} />{label(row.media_kind ?? "file")}</span>)}</div>
              </div>
              <Group title="Library">{data.files.map((row) => <Row key={row.media_kind} label={label(row.media_kind ?? "file")} value={`${row.count} · ${formatBytes(row.size ?? 0)}`} />)}</Group>
              <Group title="Account"><Row label="Quota" value={data.quota.unlimited ? "Unlimited" : `${formatBytes(data.quota.used)} of ${formatBytes(data.quota.quota)}`} /></Group>
            </>}
            {data && section === "about" && <>
              <div className="settings-hero"><span className="settings-hero-icon"><Server className="h-7 w-7" /></span><div><strong>Awosanmo Server</strong><p className="settings-value">{data.host.platform} {data.host.arch} · Node {data.app.node} · {data.app.env}</p></div></div>
              <Group title="Health">
                <Row label="Uptime" value={formatEta(Math.round(data.app.uptime))} />
                <Row label="CPU load" value={`${data.host.loadavg[0].toFixed(2)} · ${data.host.cpus} CPU`} />
                <Row label="Memory" value={`${formatBytes(data.host.totalMemory - data.host.freeMemory)} used of ${formatBytes(data.host.totalMemory)}`} />
                <Row label="App memory" value={`${formatBytes(data.process.rss)} (${formatBytes(data.process.heapUsed)} heap)`} />
              </Group>
              <Group title="Activity">
                {data.torrents.map((row) => <Row key={`t-${row.status}`} label={`Torrents · ${label(row.status ?? "unknown")}`} value={String(row.count)} />)}
                {data.probes.map((row) => <Row key={`p-${row.probe_status}`} label={`Media checks · ${label(row.probe_status ?? "unknown")}`} value={String(row.count)} />)}
              </Group>
              <Group title="Configuration">
                <Row label="Data folder" value={data.app.dataDir} />
                <Row label="Torrent port" value={String(data.app.torrentPort)} />
                <Row label="New accounts" value={data.security.allowRegistration ? "Allowed" : "Disabled"} />
              </Group>
            </>}
          </div>
        </div>
      </section>
    </Shell>
  );
}

type Section = "appearance" | "security" | "connections" | "storage" | "about";
const KIND_COLOURS: Record<string, string> = { video: "#ff375f", audio: "#ff9f0a", image: "#30d158", application: "#0a84ff", text: "#bf5af2", file: "#8e8e93" };
const label = (value: string) => value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="settings-group"><h2>{title}</h2><div className="settings-card">{children}</div></section>;
}
function Row({ label: name, value }: { label: string; value: ReactNode }) {
  return <div className="settings-row"><span>{name}</span><span className="settings-value">{value}</span></div>;
}

type WebdavStatus = { enabled: boolean; username: string; createdAt: string | null; lastUsedAt: string | null; password?: string };

function WebdavSettings() {
  const status = useQuery({ queryKey: ["webdav-status"], queryFn: () => api<WebdavStatus>("/api/webdav") });
  const [issued, setIssued] = useState<WebdavStatus | null>(null);
  const [copied, setCopied] = useState("");
  const serverUrl = `${window.location.origin}/webdav/`;
  const enable = useMutation({
    mutationFn: () => api<WebdavStatus>("/api/webdav", { method: "POST" }),
    onSuccess: (value) => { setIssued(value); void status.refetch(); },
    onError: (error: Error) => pushToast({ type: "error", title: "WebDAV could not be enabled", body: error.message.slice(0, 140) }),
  });
  const disable = useMutation({
    mutationFn: () => api<void>("/api/webdav", { method: "DELETE" }),
    onSuccess: () => { setIssued(null); void status.refetch(); pushToast({ type: "success", title: "WebDAV access disabled" }); },
  });
  async function copy(label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label); window.setTimeout(() => setCopied(""), 1400);
  }
  const current = issued ?? status.data;
  return (
    <section className="rounded-2xl p-5 glass">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white">Documents by Readdle (WebDAV)</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">Connect through WebDAV to browse and manage the same Awosanmo library from Documents. It uses a separate password you can revoke at any time.</p>
        </div>
        <Smartphone className="h-5 w-5 shrink-0 text-slate-400" />
      </div>
      {status.isLoading ? <p className="mt-4 text-sm text-slate-400">Checking connection...</p> : current?.enabled ? (
        <div className="mt-4 space-y-3">
          <CredentialRow label="Server" value={serverUrl} copied={copied === "server"} onCopy={() => copy("server", serverUrl)} />
          <CredentialRow label="Username" value={current.username} copied={copied === "username"} onCopy={() => copy("username", current.username)} />
          {issued?.password ? <CredentialRow label="App password" value={issued.password} copied={copied === "password"} onCopy={() => copy("password", issued.password!)} /> : null}
          {issued?.password ? <p className="text-sm font-medium text-amber-300">Save this app password now. For security, it will not be shown again.</p> : <p className="text-sm text-slate-400">The app password is hidden. Rotate it if you need a new one.</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className="btn-primary min-h-11 px-4" onClick={() => enable.mutate()} disabled={enable.isPending}>{enable.isPending ? "Rotating..." : "Rotate password"}</button>
            <button type="button" className="btn-ghost min-h-11" onClick={() => disable.mutate()} disabled={disable.isPending}>{disable.isPending ? "Disabling..." : "Disable WebDAV"}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-primary mt-4 min-h-11 px-4" onClick={() => enable.mutate()} disabled={enable.isPending}>{enable.isPending ? "Enabling..." : "Enable WebDAV"}</button>
      )}
    </section>
  );
}

function CredentialRow({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return <div className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-black/10 px-3 py-2"><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-slate-400">{label}</p><p className="truncate font-mono text-sm text-white">{value}</p></div><button type="button" onClick={onCopy} className="btn-ghost h-10 w-10 shrink-0 p-0" aria-label={`Copy ${label}`}>{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</button></div>;
}

function AppearanceSettings() {
  const { wallpaper, refreshWallpaper } = useWallpaper();
  const [saving, setSaving] = useState(false);
  async function choose(file?: File) {
    if (!file) return;
    if (!(["image/jpeg", "image/png", "image/webp"].includes(file.type))) return pushToast({ type: "error", title: "Choose a JPG, PNG, or WebP image" });
    if (file.size > 20 * 1024 * 1024) return pushToast({ type: "error", title: "Wallpaper is too large", body: "Choose an image under 20 MB." });
    const form = new FormData();
    form.append("wallpaper", file);
    setSaving(true);
    try {
      const response = await authenticatedFetch("/api/account/wallpaper", { method: "PUT", body: form });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Upload failed");
      await refreshWallpaper();
      pushToast({ type: "success", title: "Wallpaper changed" });
    } catch (error: any) {
      pushToast({ type: "error", title: "Wallpaper could not be saved", body: error.message });
    } finally {
      setSaving(false);
    }
  }
  async function reset() {
    setSaving(true);
    try {
      const response = await authenticatedFetch("/api/account/wallpaper", { method: "DELETE" });
      if (!response.ok) throw new Error("Reset failed");
      await refreshWallpaper();
      pushToast({ type: "success", title: "Wallpaper reset" });
    } catch (error: any) {
      pushToast({ type: "error", title: "Wallpaper could not be reset", body: error.message });
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="appearance-settings glass">
      <div className="appearance-preview" style={wallpaper ? { backgroundImage: `url(${wallpaper})` } : undefined}><Image className="h-6 w-6" /></div>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold text-white">Desktop picture</h2>
        <p className="mt-1 text-sm text-slate-400">Synced to your account on every device. JPG, PNG, or WebP up to 20 MB.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className={`btn-primary inline-flex min-h-11 items-center gap-2 px-4 ${saving ? "pointer-events-none opacity-60" : "cursor-pointer"}`}><Upload className="h-4 w-4" /> {saving ? "Saving..." : "Choose image"}<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={saving} onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <button type="button" onClick={() => void reset()} disabled={saving || !wallpaper} className="btn-ghost min-h-11"><RotateCcw className="h-4 w-4" /> Reset</button>
      </div>
    </section>
  );
}

/** macOS-style Light / Dark segmented control. */
function AppearancePicker() {
  const [theme, setTheme] = useState<"light" | "dark">(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  function choose(next: "light" | "dark") {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    localStorage.setItem("awosanmo-macos-theme", next);
  }
  return (
    <div className="appearance-segmented" role="radiogroup" aria-label="Appearance">
      {(["light", "dark"] as const).map((mode) => (
        <button key={mode} type="button" role="radio" aria-checked={theme === mode} className={theme === mode ? "is-on" : ""} onClick={() => choose(mode)}>
          <span className={`appearance-swatch is-${mode}`} aria-hidden="true" />{mode === "light" ? "Light" : "Dark"}
        </button>
      ))}
    </div>
  );
}
