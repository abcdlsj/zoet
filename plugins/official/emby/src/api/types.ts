import type { ExternalSubtitle, TimelineMarker } from "@zoet/plugin-sdk";

export type EmbyItemType =
  | "Movie"
  | "Series"
  | "Season"
  | "Episode"
  | "BoxSet"
  | "Video"
  | "CollectionFolder"
  | string;

export type LibraryCollectionType =
  | "movies"
  | "tvshows"
  | "boxsets"
  | "homevideos"
  | "musicvideos"
  | "mixed"
  | string;

export interface ServerPublicInfo {
  id: string;
  name: string;
  version?: string;
  productName?: string;
}

export interface ServerProfile {
  id: string;
  name: string;
  serverUrl: string;
  userId: string;
  username: string;
  trustSelfSigned: boolean;
  serverVersion?: string;
  /** Opaque secret slot. Older profiles use their own id. */
  credentialId?: string;
  lastUsedAt: number;
}

export type PreferredPlayMethod = "direct" | "transcode";

export interface PluginPreferences {
  autoPlayNext: boolean;
  playMethod: PreferredPlayMethod;
  /** Maximum streaming bitrate in bps when transcoding (0 = server default). */
  transcodeMaxBitrate: number;
}

export interface ImageRef {
  url: string;
  blurHash?: string;
}

export interface MediaLibrary {
  id: string;
  name: string;
  collectionType: LibraryCollectionType;
  image?: ImageRef;
}

export interface MediaStreamInfo {
  type: "Video" | "Audio" | "Subtitle" | string;
  index: number;
  codec?: string;
  language?: string;
  title?: string;
  displayTitle?: string;
  isExternal: boolean;
  isDefault: boolean;
  deliveryUrl?: string;
  width?: number;
  height?: number;
  channels?: number;
  videoRange?: string;
}

export interface MediaSourceInfo {
  id: string;
  name: string;
  container?: string;
  protocol?: string;
  sizeBytes?: number;
  bitrate?: number;
  directStreamUrl?: string;
  transcodingUrl?: string;
  supportsDirectPlay?: boolean;
  supportsDirectStream?: boolean;
  mediaStreams: MediaStreamInfo[];
}

export interface PersonInfo {
  /** Older servers may only return a name. Never send a synthetic ID as PersonIds. */
  id?: string;
  name: string;
  role?: string;
  type: string;
  image?: ImageRef;
}

export interface GenreInfo {
  id: string;
  name: string;
}

export interface MediaItem {
  id: string;
  type: EmbyItemType;
  name: string;
  originalTitle?: string;
  overview: string;
  tagline?: string;
  productionYear?: number;
  premiereDate?: string;
  officialRating?: string;
  communityRating?: number;
  criticRating?: number;
  genres: string[];
  studios: string[];
  people: PersonInfo[];
  seriesId?: string;
  seriesName?: string;
  seasonId?: string;
  seasonName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  childCount?: number;
  durationSeconds: number;
  resumeSeconds: number;
  played: boolean;
  playedPercentage: number;
  isFavorite: boolean;
  unplayedItemCount?: number;
  poster?: ImageRef;
  landscape?: ImageRef;
  backdrop?: ImageRef;
  logo?: ImageRef;
  mediaSources: MediaSourceInfo[];
  externalSubtitles: ExternalSubtitle[];
  markers: TimelineMarker[];
}

export interface PagedResult<T> {
  items: T[];
  totalCount: number;
}

export type LibrarySortField =
  | "SortName"
  | "DateCreated"
  | "PremiereDate"
  | "CommunityRating"
  | "DatePlayed"
  | "Random";

export type SortOrder = "Ascending" | "Descending";

export type LibraryFilterMode = "all" | "unplayed" | "played" | "favorites";

export interface LibraryQuery {
  person?: Pick<PersonInfo, "id" | "name">;
  parentId?: string;
  collectionType?: LibraryCollectionType;
  includeItemTypes?: string[];
  searchTerm?: string;
  sortBy?: LibrarySortField;
  sortOrder?: SortOrder;
  filter?: LibraryFilterMode;
  genre?: string;
  minCommunityRating?: number;
  startIndex?: number;
  limit?: number;
}

export interface SearchQuery {
  term: string;
  parentId?: string;
  includeItemTypes?: string[];
  limit?: number;
  startIndex?: number;
}

export interface PlaybackInfoResult {
  playSessionId?: string;
  mediaSources: MediaSourceInfo[];
}

// ---------- Raw Emby / Jellyfin API DTOs ----------

export interface RawUserData {
  PlaybackPositionTicks?: number;
  Played?: boolean;
  IsFavorite?: boolean;
  UnplayedItemCount?: number;
  PlayedPercentage?: number;
}

export interface RawMediaStream {
  Type?: string;
  Index?: number;
  Codec?: string;
  Language?: string;
  Title?: string;
  DisplayTitle?: string;
  IsExternal?: boolean;
  IsDefault?: boolean;
  DeliveryUrl?: string;
  Width?: number;
  Height?: number;
  Channels?: number;
  VideoRange?: string;
  VideoRangeType?: string;
}

export interface RawMediaSource {
  Id?: string;
  Name?: string;
  Container?: string;
  Protocol?: string;
  Size?: number;
  Bitrate?: number;
  DirectStreamUrl?: string;
  TranscodingUrl?: string;
  SupportsDirectPlay?: boolean;
  SupportsDirectStream?: boolean;
  MediaStreams?: RawMediaStream[];
}

export interface RawChapter {
  Name?: string;
  StartPositionTicks?: number;
  MarkerType?: string;
}

export interface RawIntroSegment {
  Kind?: string;
  Label?: string;
  StartSeconds?: number;
  EndSeconds?: number;
}

export interface RawExternalSubtitle {
  Title?: string;
  Language?: string;
  Url?: string;
}

export interface RawPerson {
  Id?: string;
  Name?: string;
  Role?: string;
  Type?: string;
  PrimaryImageTag?: string;
}

export interface RawEmbyItem {
  Id: string;
  Name?: string;
  OriginalTitle?: string;
  Type?: string;
  CollectionType?: string;
  Overview?: string;
  Taglines?: string[];
  ProductionYear?: number;
  PremiereDate?: string;
  OfficialRating?: string;
  CommunityRating?: number;
  CriticRating?: number;
  Genres?: string[];
  Studios?: Array<{ Name?: string }>;
  People?: RawPerson[];
  SeriesId?: string;
  SeriesName?: string;
  SeriesPrimaryImageTag?: string;
  SeasonId?: string;
  SeasonName?: string;
  ParentId?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  ParentThumbItemId?: string;
  ParentThumbImageTag?: string;
  ParentBackdropItemId?: string;
  ParentBackdropImageTags?: string[];
  ParentLogoItemId?: string;
  ParentLogoImageTag?: string;
  ChildCount?: number;
  RunTimeTicks?: number;
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  ImageBlurHashes?: Record<string, Record<string, string>>;
  UserData?: RawUserData;
  MediaSources?: RawMediaSource[];
  Chapters?: RawChapter[];
  IntroSegments?: RawIntroSegment[];
  ExternalSubtitles?: RawExternalSubtitle[];
}
