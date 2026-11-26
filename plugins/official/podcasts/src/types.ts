export interface PodcastChapter {
  startSeconds: number;
  title: string;
  href?: string;
  img?: string;
}

export interface PodcastEpisode {
  /** Stable unique episode key within a show (guid or enclosure URL fallback). */
  id: string;
  feedUrl: string;
  title: string;
  audioUrl: string;
  audioType?: string;
  audioLengthBytes?: number;
  publishedAt: number; // Unix epoch ms (0 if missing)
  durationSeconds: number;
  summary: string;
  /** Sanitized HTML show notes ready for safe rendering. */
  showNotesHtml: string;
  artworkUrl?: string;
  link?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  explicit?: boolean;
  chapters: PodcastChapter[];
  /** Optional Podcasting 2.0 JSON chapters URL (`<podcast:chapters>`). */
  chaptersUrl?: string;
  /** Optional Podcasting 2.0 transcript URL (`<podcast:transcript>`). */
  transcriptUrl?: string;
}

export interface PodcastShow {
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  descriptionHtml: string;
  artworkUrl?: string;
  link?: string;
  language?: string;
  categories: string[];
  etag?: string;
  lastModified?: string;
  lastFetchedAt: number;
  subscribedAt: number;
}

export interface EpisodeProgress {
  positionSeconds: number;
  durationSeconds: number;
  played: boolean;
  updatedAt: number;
}

export interface QueueEntry {
  feedUrl: string;
  episodeId: string;
}

export interface PodcastSettings {
  playbackSpeed: number;
  skipBackSeconds: number;
  skipForwardSeconds: number;
}

export const DEFAULT_PODCAST_SETTINGS: PodcastSettings = {
  playbackSpeed: 1.0,
  skipBackSeconds: 15,
  skipForwardSeconds: 30,
};

export interface ItunesSearchResult {
  collectionId: number;
  title: string;
  author: string;
  feedUrl: string;
  artworkUrl: string;
  genre: string;
  episodeCount: number;
}

export interface OpmlEntry {
  feedUrl: string;
  title: string;
  htmlUrl?: string;
  category?: string;
}

export interface ParsedFeed {
  show: Omit<PodcastShow, "feedUrl" | "etag" | "lastModified" | "lastFetchedAt" | "subscribedAt">;
  episodes: PodcastEpisode[];
}

export type SleepTimerMode =
  | { kind: "off" }
  | { kind: "duration"; endsAt: number }
  | { kind: "endOfEpisode" };

export function makeEpisodeKey(feedUrl: string, episodeId: string): string {
  return `${feedUrl}::${episodeId}`;
}
