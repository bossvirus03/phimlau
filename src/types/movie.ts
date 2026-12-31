export type ProviderType = 'kkphim' | 'nguonc'

export interface ProviderConfig {
  id: string
  name: string
  baseUrl: string
  type: ProviderType
  description: string
  supportsHls: boolean
  isCustom?: boolean
}

export interface ProviderHealth {
  id: string
  status: 'checking' | 'online' | 'offline'
  latencyMs: number | null
  lastChecked: number
  error?: string
}

export interface GenreItem {
  name: string
  slug: string
}

export interface MoviePartRef {
  slug: string
  providerId: string
  label: string
  partNumber: number
  year?: string
}

export interface MovieSummary {
  slug: string
  name: string
  originName: string
  posterUrl: string
  thumbUrl: string
  year: string
  quality: string
  lang: string
  episodeCurrent: string
  time: string
  providerId: string
  tmdbScore?: number
  tmdbId?: string
  tmdbType?: 'movie' | 'tv'
  tmdbSeason?: number
  imdbId?: string
  categories?: GenreItem[]
  parts?: MoviePartRef[]
}

export interface EpisodeItem {
  name: string
  slug: string
  m3u8Url?: string
  embedUrl?: string
}

export interface EpisodeServer {
  serverName: string
  isExternal?: boolean
  items: EpisodeItem[]
}

export interface MovieDetail extends MovieSummary {
  content: string
  type: string
  status: string
  director: string[]
  actors: string[]
  countries: GenreItem[]
  categories: GenreItem[]
  episodes: EpisodeServer[]
}

export interface PaginatedMovies {
  items: MovieSummary[]
  page: number
  totalPages: number
  totalItems: number
  providerId: string
}

export type CategoryKey =
  | 'moi-cap-nhat'
  | 'phim-le'
  | 'phim-bo'
  | 'hoat-hinh'
  | 'tv-shows'

export interface WatchProgress {
  slug: string
  providerId: string
  name: string
  originName: string
  posterUrl: string
  thumbUrl: string
  episodeSlug: string
  episodeName: string
  serverIndex: number
  serverName?: string
  currentTime: number
  duration: number
  updatedAt: number
}

export interface FavoriteMovie {
  slug: string
  providerId: string
  name: string
  originName: string
  posterUrl: string
  thumbUrl: string
  year: string
  quality: string
  lang: string
  episodeCurrent: string
  addedAt: number
}
