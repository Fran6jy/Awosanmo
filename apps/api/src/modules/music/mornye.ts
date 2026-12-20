import { config } from "../../config.js";

export function mornyeConfigured() { return Boolean(config.mornyeApiUrl && config.mornyeApiToken); }
export async function mornyeRequest(path: string, method = "GET", body?: unknown, timeoutMs = 20000): Promise<unknown> {
  if (!mornyeConfigured()) throw new Error("Mornye is not connected");
  const base = new URL(config.mornyeApiUrl);
  if (base.hostname !== "mornye" || base.protocol !== "http:") throw new Error("Invalid internal Mornye endpoint");
  const url = new URL(path, base);
  url.searchParams.set("token", config.mornyeApiToken);
  const response = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : `Mornye returned ${response.status}`);
  return result;
}
export function allowedMusicUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["open.spotify.com", "deezer.com", "www.deezer.com", "tidal.com", "listen.tidal.com", "play.qobuz.com", "music.youtube.com"].includes(url.hostname);
  } catch { return false; }
}
