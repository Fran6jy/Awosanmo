export interface TrackMetadata {
  title: string; artists: string[]; album: string; albumArtist: string;
  releaseDate?: string; trackNumber?: number; discNumber?: number;
  durationMs?: number; coverArtUrl?: string; isrc?: string;
  sourceUrl?: string;
}
