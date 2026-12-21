export const verificationPause = /verification paused|turnstile|next try in/i;

type Attempt = {
  status: string;
  finished_at?: number | null;
  payload?: { items_detail?: { provider?: string | null; error?: string | null }[] };
};

export function availableProviders(youtube: boolean, allowLossy: boolean, sameLink: Attempt[], now = Date.now() / 1000) {
  const services = youtube ? [] : ["ext:qobuz-web", "ext:tidal-web", "ext:deezer"];
  if (allowLossy) services.push("ext:ytmusic-spotiflac");
  const paused = new Set<string>();
  for (const job of sameLink) {
    if (job.status !== "failed" || !job.finished_at || now - job.finished_at >= 900) continue;
    for (const item of job.payload?.items_detail ?? []) {
      if (!verificationPause.test(item.error ?? "")) continue;
      const name = item.provider?.toLowerCase().replace(/^ext:/, "");
      const service = services.find(s => s === "ext:" + name || s === "ext:" + name + "-web");
      // Keep the original cooldown if Mornye cannot identify the provider.
      if (!name || name === "none") return [];
      if (service) paused.add(service);
      if (youtube) paused.add("ext:ytmusic-spotiflac");
    }
  }
  return services.filter(service => !paused.has(service));
}
