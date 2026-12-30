// In production the API serves the built frontend from the same origin, so an
// empty base makes requests relative (works behind nginx / any host). In dev the
// Vite server (:5173) and API (:4000) are separate origins, so fall back to the
// local API. Override explicitly with VITE_API_URL for a split deployment.
export const API_URL =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://localhost:4000" : "");

let accessToken: string | null = null;
localStorage.removeItem("awosanmo_token");
localStorage.removeItem("awosanmo_refresh");

export function token() { return accessToken; }

/** Persist a fresh access (and optional refresh) token pair. */
export function setTokens(t: { token: string }) { accessToken = t.token; }

/** Clear the session and bounce to login. Called when auth can't be recovered. */
function forceLogin() {
  accessToken = null;
  if (!location.pathname.startsWith("/login")) location.assign("/login");
}

// Single-flight refresh: concurrent 401s share one refresh request.
let refreshInFlight: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_URL}/api/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
    })
      .then(async (r) => {
        if (!r.ok) return false;
        setTokens(await r.json());
        return true;
      })
      .catch(() => false)
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

/** Restore the memory-only access token from the HttpOnly refresh cookie. */
export function restoreSession(): Promise<boolean> {
  return accessToken ? Promise.resolve(true) : refreshAccessToken();
}

export async function authenticatedFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
      ...init.headers
    }
  });
  const skipAuth = path.startsWith("/api/login") || path.startsWith("/api/refresh");
  // On 401, try a transparent token refresh once, then retry the request.
  if (res.status === 401 && !skipAuth) {
    if (!retried && (await refreshAccessToken())) return authenticatedFetch(path, init, true);
    forceLogin();
    throw new Error("Session expired");
  }
  return res;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authenticatedFetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) throw new Error(errorText(await res.text()));
  if (res.status === 204) return undefined as T;
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return undefined as T;
  return res.json() as Promise<T>;
}

/** Best-effort server-side logout (revokes the refresh token) + clear session. */
export async function logout() {
  try {
    await fetch(`${API_URL}/api/logout`, { method: "POST", credentials: "include" });
  } catch { /* ignore network errors on logout */ }
  forceLogin();
}

/**
 * Upload an arbitrary file with progress. Uses XHR so we get upload progress
 * events (fetch can't report them). Streams from the browser; the server writes
 * straight to disk.
 */
export function uploadFile(
  file: File,
  onProgress?: (fraction: number) => void,
  options?: { relativePath?: string; parentFolderId?: string | null },
): Promise<{ id: string; streamable: boolean; media_kind: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    if (options?.relativePath) form.append("relativePath", options.relativePath);
    if (options?.parentFolderId) form.append("parentFolderId", options.parentFolderId);
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/api/uploads`);
    xhr.withCredentials = true;
    const t = token();
    if (t) xhr.setRequestHeader("Authorization", `Bearer ${t}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status === 401 || xhr.status === 403) {
        forceLogin();
        reject(new Error("Session expired"));
      } else if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText));
      } else {
        reject(new Error(xhr.responseText || `Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(form);
  });
}

/** Request a zip of the given file ids and start the download via navigation. */
export async function downloadZip(selection: string[] | { folderId: string }): Promise<void> {
  const { zipToken } = await api<{ zipToken: string }>("/api/files/zip-token", {
    method: "POST",
    body: JSON.stringify(Array.isArray(selection) ? { ids: selection } : selection),
  });
  window.location.href = `${API_URL}/api/zip?token=${encodeURIComponent(zipToken)}`;
}

/** Prepare a stable ZIP before handing its link to a download manager. */
export async function prepareFolderZipLink(folderId: string): Promise<string> {
  const { zipToken } = await api<{ zipToken: string }>("/api/files/zip-token", {
    method: "POST",
    body: JSON.stringify({ folderId, resumable: true }),
  });
  const url = new URL(API_URL + "/api/zip?token=" + encodeURIComponent(zipToken), window.location.href);
  const status = new URL(url);
  status.searchParams.set("status", "1");
  for (;;) {
    const response = await fetch(status, { cache: "no-store" });
    if (response.status === 204) return url.href;
    if (response.status !== 202) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error ?? "Could not prepare ZIP");
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

/** Upload a .torrent file, which the server adds to the swarm. */
export async function uploadTorrentFile(file: File): Promise<{ id: string; selectionRequired?: boolean }> {
  const form = new FormData();
  form.append("torrent", file);
  const res = await fetch(`${API_URL}/api/torrents/upload`, {
    method: "POST",
    credentials: "include",
    headers: token() ? { Authorization: `Bearer ${token()}` } : {},
    body: form,
  });
  if (res.status === 401 || res.status === 403) {
    forceLogin();
    throw new Error("Session expired");
  }
  if (!res.ok) throw new Error(errorText(await res.text()));
  return res.json();
}

export async function addByUrl(url: string): Promise<{ accepted: boolean; id: string; name: string; size: number | null }> {
  return api("/api/uploads/url", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

/** The server sends {"error":"…"}; show people the sentence, not the JSON. */
function errorText(body: string) {
  try {
    const error = (JSON.parse(body) as { error?: unknown }).error;
    return typeof error === "string" ? error : body;
  } catch { return body; }
}
