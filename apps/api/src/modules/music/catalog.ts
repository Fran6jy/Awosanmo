import { scoreFile, tokenize } from "../files/fuzzySearch.js";

// Karaoke, covers and tribute versions sink below the real song unless asked for.
const KNOCKOFF = /karaoke|instrumental|tribute|originally performed|made famous|in the style of|cover version|backing track|\(cover\)|8-bit|lullaby/i;
const KNOCKOFF_WORDS = new Set(["karaoke", "instrumental", "tribute", "cover", "covers", "lullaby", "remix"]);
import type { TrackMetadata } from "./types.js";

type DeezerTrack = { title?: string; artist?: { name?: string }; album?: { title?: string; cover_medium?: string; cover_xl?: string; cover_big?: string }; duration?: number; isrc?: string; link?: string; track_position?: number; disk_number?: number; release_date?: string };
type ItunesTrack = { trackName?: string; artistName?: string; collectionName?: string; releaseDate?: string; trackNumber?: number; discNumber?: number; trackTimeMillis?: number; artworkUrl100?: string; trackViewUrl?: string };
async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Awosanmo/0.1 (music metadata search)" } });
  if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
  return response.json();
}
async function deezer(query: string): Promise<TrackMetadata[]> {
  const body = await json(`https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=25`) as { data?: DeezerTrack[] };
  return (body.data ?? []).filter(t => t.title && t.artist?.name).map(t => ({
    title: t.title!, artists: [t.artist!.name!], album: t.album?.title ?? "Unknown album", albumArtist: t.artist!.name!,
    releaseDate: t.release_date, trackNumber: t.track_position, discNumber: t.disk_number,
    durationMs: t.duration === undefined ? undefined : t.duration * 1000, isrc: t.isrc,
    coverArtUrl: t.album?.cover_medium ?? t.album?.cover_big, sourceUrl: t.link
  }));
}
async function itunes(query: string): Promise<TrackMetadata[]> {
  const body = await json(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=25`) as { results?: ItunesTrack[] };
  return (body.results ?? []).filter(t => t.trackName && t.artistName).map(t => ({
    title: t.trackName!, artists: [t.artistName!], album: t.collectionName ?? "Unknown album", albumArtist: t.artistName!,
    releaseDate: t.releaseDate, trackNumber: t.trackNumber, discNumber: t.discNumber,
    durationMs: t.trackTimeMillis, coverArtUrl: t.artworkUrl100?.replace("100x100bb", "600x600bb"), sourceUrl: t.trackViewUrl
  }));
}
const key = (t: TrackMetadata) => `${tokenize(t.title).join(" ")}|${tokenize(t.artists[0] ?? "").join(" ")}`;

/**
 * Asks Deezer and Apple's catalog at the same time, merges them (Deezer first, duplicates
 * dropped), then ranks with the same forgiving scorer as Files: words in any order, typos
 * tolerated. Tracks the catalogs returned that don't match every typed word still follow,
 * since the catalogs correct spellings we can't.
 */
export async function searchCatalog(query: string, source: "all" | "deezer" = "all"): Promise<TrackMetadata[]> {
  // "Artist - Title" works as well as "title artist".
  const cleaned = query.replace(/\s+[-–—]\s+/g, " ").trim();
  const [a, b] = await Promise.allSettled([deezer(cleaned), source === "deezer" ? Promise.resolve([] as TrackMetadata[]) : itunes(cleaned)]);
  const merged: TrackMetadata[] = [];
  const seen = new Set<string>();
  const lists = [a, b].map(r => r.status === "fulfilled" ? r.value : []);
  for (let i = 0; i < Math.max(...lists.map(l => l.length)); i++) {
    for (const list of lists) {
      const t = list[i];
      if (t) { const k = key(t); if (!seen.has(k)) { seen.add(k); merged.push(t); } }
    }
  }
  const words = tokenize(cleaned);
  const wantsKnockoff = words.some(w => KNOCKOFF_WORDS.has(w));
  const scored = merged.map((t, index) => {
    // Any track matching every word is a hit; among hits the catalogs' own popularity order
    // decides, so a misspelled cover can't beat the real song just by sharing the typo.
    const name = `${t.title} ${t.artists.join(" ")}`;
    // Title + artist matching every word beats needing the album to match.
    const tier = scoreFile(words, { name }) > 0 ? 30 : scoreFile(words, { name, path: t.album }) > 0 ? 20 : 0;
    let score = tier ? tier - Math.min(index, 40) * 0.12 : 0;
    if (score > 0) {
      // Fewer title words the query didn't ask for = closer to the real song.
      const extra = tokenize(t.title).filter(w => !words.some(q => w.startsWith(q) || q.startsWith(w))).length;
      score -= Math.min(extra, 8) * 0.6;
      if (!wantsKnockoff && KNOCKOFF.test(`${t.title} ${t.album} ${t.artists.join(" ")}`)) score -= 15;
    }
    return { t, index, score };
  });
  const hits = scored.filter(r => r.score > 0).sort((x, y) => y.score - x.score || x.index - y.index);
  const rest = scored.filter(r => r.score <= 0).sort((x, y) => Number(x.score < -1) - Number(y.score < -1) || x.index - y.index);
  return [...hits, ...rest].slice(0, 40).map(r => r.t);
}
