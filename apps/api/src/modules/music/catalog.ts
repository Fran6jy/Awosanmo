import type { TrackMetadata } from "./types.js";

type DeezerTrack = { title?: string; artist?: { name?: string }; album?: { title?: string; cover_medium?: string; cover_xl?: string; cover_big?: string }; duration?: number; isrc?: string; link?: string; track_position?: number; disk_number?: number; release_date?: string };
type ItunesTrack = { trackName?: string; artistName?: string; collectionName?: string; releaseDate?: string; trackNumber?: number; discNumber?: number; trackTimeMillis?: number; artworkUrl100?: string; trackViewUrl?: string };
async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Awosanmo/0.1 (music metadata search)" } });
  if (!response.ok) throw new Error(`Catalog returned ${response.status}`);
  return response.json();
}
export async function searchCatalog(query: string): Promise<TrackMetadata[]> {
  try {
    const url = `https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=25`;
    const body = await json(url) as { data?: DeezerTrack[] };
    if (Array.isArray(body.data) && body.data.length) return body.data.filter(t => t.title && t.artist?.name).map(t => ({
      title: t.title!, artists: [t.artist!.name!], album: t.album?.title ?? "Unknown album", albumArtist: t.artist!.name!,
      releaseDate: t.release_date, trackNumber: t.track_position, discNumber: t.disk_number,
      durationMs: t.duration === undefined ? undefined : t.duration * 1000, isrc: t.isrc,
      coverArtUrl: t.album?.cover_medium ?? t.album?.cover_big, sourceUrl: t.link
    }));
  } catch { /* Fall back to Apple's public catalog. */ }
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=25`;
    const body = await json(url) as { results?: ItunesTrack[] };
    if (Array.isArray(body.results)) return body.results.filter(t => t.trackName && t.artistName).map(t => ({
      title: t.trackName!, artists: [t.artistName!], album: t.collectionName ?? "Unknown album", albumArtist: t.artistName!,
      releaseDate: t.releaseDate, trackNumber: t.trackNumber, discNumber: t.discNumber,
      durationMs: t.trackTimeMillis, coverArtUrl: t.artworkUrl100?.replace("100x100bb", "600x600bb"), sourceUrl: t.trackViewUrl
    }));
  } catch { /* Report no catalog results. */ }
  return [];
}
