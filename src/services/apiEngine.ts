import type {
  CategoryKey,
  EpisodeServer,
  GenreItem,
  MovieDetail,
  MovieSummary,
  PaginatedMovies,
  ProviderConfig,
  ProviderHealth,
} from '../types/movie'
import { getCustomProviders } from './storage'

export const BUILTIN_PROVIDERS: ProviderConfig[] = [
  {
    id: 'kkphim',
    name: 'KKPhim',
    baseUrl: 'https://phimapi.com',
    type: 'kkphim',
    description: 'Nguồn chính — hỗ trợ HLS .m3u8 trực tiếp siêu mượt, cập nhật nhanh',
    supportsHls: true,
  },
  {
    id: 'nguonc',
    name: 'NguonC',
    baseUrl: 'https://phim.nguonc.com',
    type: 'nguonc',
    description: 'Nguồn dự phòng — kho 34.000+ phim, tự động chuyển khi cần',
    supportsHls: false,
  },
]

export const DEFAULT_GENRES: GenreItem[] = [
  { name: 'Hành Động', slug: 'hanh-dong' },
  { name: 'Tình Cảm', slug: 'tinh-cam' },
  { name: 'Hài Hước', slug: 'hai-huoc' },
  { name: 'Cổ Trang', slug: 'co-trang' },
  { name: 'Tâm Lý', slug: 'tam-ly' },
  { name: 'Hình Sự', slug: 'hinh-su' },
  { name: 'Kinh Dị', slug: 'kinh-di' },
  { name: 'Viễn Tưởng', slug: 'vien-tuong' },
  { name: 'Phiêu Lưu', slug: 'phieu-luu' },
  { name: 'Bí Ẩn', slug: 'bi-an' },
  { name: 'Khoa Học', slug: 'khoa-hoc' },
  { name: 'Chiến Tranh', slug: 'chien-tranh' },
]

export function getAllProviders(): ProviderConfig[] {
  return [...BUILTIN_PROVIDERS, ...getCustomProviders()]
}

export function getProviderById(id: string): ProviderConfig {
  return getAllProviders().find((p) => p.id === id) ?? BUILTIN_PROVIDERS[0]
}

// --- In-memory TTL cache + in-flight request deduplication ---
interface CacheEntry<T> {
  value: T
  expiresAt: number
}

const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHE_ENTRIES = 160
const memoryCache = new Map<string, CacheEntry<unknown>>()
const inFlight = new Map<string, Promise<unknown>>()

async function cachedFetch<T>(key: string, fetcher: () => Promise<T>, ttl = CACHE_TTL_MS): Promise<T> {
  const now = Date.now()
  const hit = memoryCache.get(key)
  if (hit && hit.expiresAt > now) {
    return hit.value as T
  }

  const pending = inFlight.get(key)
  if (pending) {
    return pending as Promise<T>
  }

  const promise = fetcher()
    .then((value) => {
      if (memoryCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = memoryCache.keys().next().value
        if (oldestKey) memoryCache.delete(oldestKey)
      }
      memoryCache.set(key, { value, expiresAt: Date.now() + ttl })
      return value
    })
    .finally(() => {
      inFlight.delete(key)
    })

  inFlight.set(key, promise)
  return promise
}

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return (await res.json()) as T
  } finally {
    window.clearTimeout(timer)
  }
}

function normalizeImageUrl(url: string | undefined, cdnDomain = 'https://phimimg.com'): string {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  const cleanCdn = cdnDomain.replace(/\/+$/, '')
  const cleanPath = url.replace(/^\/+/, '')
  return `${cleanCdn}/${cleanPath}`
}

function stripHtml(html: string | undefined): string {
  if (!html) return ''
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

// --- Health Check & Auto-Discovery ---
export async function probeProvider(provider: ProviderConfig): Promise<ProviderHealth> {
  const start = performance.now()
  const probeUrl =
    provider.type === 'kkphim'
      ? `${provider.baseUrl.replace(/\/+$/, '')}/danh-sach/phim-moi-cap-nhat-v3?page=1`
      : `${provider.baseUrl.replace(/\/+$/, '')}/api/films/phim-moi-cap-nhat?page=1`

  try {
    const data = await fetchJson<Record<string, unknown>>(probeUrl, 5500)
    const ok =
      Boolean(data) &&
      (data.status === true || data.status === 'success' || Array.isArray(data.items))
    if (!ok) {
      throw new Error('Phản hồi API không hợp lệ')
    }
    return {
      id: provider.id,
      status: 'online',
      latencyMs: Math.max(1, Math.round(performance.now() - start)),
      lastChecked: Date.now(),
    }
  } catch (err) {
    return {
      id: provider.id,
      status: 'offline',
      latencyMs: null,
      lastChecked: Date.now(),
      error: err instanceof Error ? err.message : 'Không thể kết nối',
    }
  }
}

export async function probeAllProviders(providers = getAllProviders()): Promise<ProviderHealth[]> {
  return Promise.all(providers.map((p) => probeProvider(p)))
}

export function pickFastestProvider(
  providers: ProviderConfig[],
  healthMap: Record<string, ProviderHealth>,
): ProviderConfig {
  const online = providers.filter((p) => healthMap[p.id]?.status === 'online')
  if (online.length === 0) return providers[0] ?? BUILTIN_PROVIDERS[0]

  return [...online].sort((a, b) => {
    const latA = healthMap[a.id]?.latencyMs ?? 9999
    const latB = healthMap[b.id]?.latencyMs ?? 9999
    // Prefer HLS-capable provider when latency difference is under 450ms
    const scoreA = latA - (a.supportsHls ? 450 : 0)
    const scoreB = latB - (b.supportsHls ? 450 : 0)
    return scoreA - scoreB
  })[0]
}

// --- KKPhim Adapters ---
interface KkRawMovie {
  slug: string
  name: string
  origin_name?: string
  poster_url?: string
  thumb_url?: string
  year?: number | string
  quality?: string
  lang?: string
  episode_current?: string
  time?: string
  content?: string
  type?: string
  status?: string
  director?: string[]
  actor?: string[]
  category?: Array<{ name: string; slug: string }>
  country?: Array<{ name: string; slug: string }>
  tmdb?: { id?: string | number | null; type?: string | null; season?: number | null; vote_average?: number }
  imdb?: { id?: string | null }
}

function mapKkMovie(item: KkRawMovie, providerId: string, cdnDomain = 'https://phimimg.com'): MovieSummary {
  const poster = normalizeImageUrl(item.poster_url || item.thumb_url, cdnDomain)
  const thumb = normalizeImageUrl(item.thumb_url || item.poster_url, cdnDomain)
  const tmdbId = item.tmdb?.id ? String(item.tmdb.id).trim() : undefined
  const tmdbType = item.tmdb?.type === 'tv' ? 'tv' : item.tmdb?.type === 'movie' ? 'movie' : undefined
  const imdbId = item.imdb?.id ? String(item.imdb.id).trim() : undefined
  return {
    slug: item.slug,
    name: item.name,
    originName: item.origin_name ?? '',
    posterUrl: poster,
    thumbUrl: thumb,
    year: item.year ? String(item.year) : '',
    quality: item.quality ?? 'HD',
    lang: item.lang ?? 'Vietsub',
    episodeCurrent: item.episode_current ?? '',
    time: item.time ?? '',
    providerId,
    tmdbScore: item.tmdb?.vote_average && item.tmdb.vote_average > 0 ? item.tmdb.vote_average : undefined,
    tmdbId: tmdbId || undefined,
    tmdbType,
    tmdbSeason: item.tmdb?.season ?? undefined,
    imdbId: imdbId || undefined,
    categories: item.category?.map((c) => ({ name: c.name, slug: c.slug })),
  }
}

async function fetchKkList(
  provider: ProviderConfig,
  category: CategoryKey,
  page: number,
  genreSlug?: string,
): Promise<PaginatedMovies> {
  const base = provider.baseUrl.replace(/\/+$/, '')

  if (genreSlug) {
    const url = `${base}/v1/api/the-loai/${encodeURIComponent(genreSlug)}?page=${page}&limit=24`
    const res = await fetchJson<{
      data?: {
        APP_DOMAIN_CDN_IMAGE?: string
        items?: KkRawMovie[]
        params?: { pagination?: { totalPages?: number; totalItems?: number; currentPage?: number } }
      }
    }>(url)
    const cdn = res.data?.APP_DOMAIN_CDN_IMAGE ?? 'https://phimimg.com'
    const items = (res.data?.items ?? []).map((m) => mapKkMovie(m, provider.id, cdn))
    const pag = res.data?.params?.pagination
    return {
      items,
      page: pag?.currentPage ?? page,
      totalPages: pag?.totalPages ?? Math.max(page, 1),
      totalItems: pag?.totalItems ?? items.length,
      providerId: provider.id,
    }
  }

  if (category === 'moi-cap-nhat') {
    const url = `${base}/danh-sach/phim-moi-cap-nhat-v3?page=${page}`
    const res = await fetchJson<{
      items?: KkRawMovie[]
      pagination?: { totalPages?: number; totalItems?: number; currentPage?: number }
    }>(url)
    const items = (res.items ?? []).map((m) => mapKkMovie(m, provider.id))
    return {
      items,
      page: res.pagination?.currentPage ?? page,
      totalPages: res.pagination?.totalPages ?? 50,
      totalItems: res.pagination?.totalItems ?? items.length,
      providerId: provider.id,
    }
  }

  const url = `${base}/v1/api/danh-sach/${category}?page=${page}&limit=24`
  const res = await fetchJson<{
    data?: {
      APP_DOMAIN_CDN_IMAGE?: string
      items?: KkRawMovie[]
      params?: { pagination?: { totalPages?: number; totalItems?: number; currentPage?: number } }
    }
  }>(url)
  const cdn = res.data?.APP_DOMAIN_CDN_IMAGE ?? 'https://phimimg.com'
  const items = (res.data?.items ?? []).map((m) => mapKkMovie(m, provider.id, cdn))
  const pag = res.data?.params?.pagination
  return {
    items,
    page: pag?.currentPage ?? page,
    totalPages: pag?.totalPages ?? Math.max(page, 1),
    totalItems: pag?.totalItems ?? items.length,
    providerId: provider.id,
  }
}

async function searchKk(provider: ProviderConfig, keyword: string, page: number): Promise<PaginatedMovies> {
  const base = provider.baseUrl.replace(/\/+$/, '')
  const url = `${base}/v1/api/tim-kiem?keyword=${encodeURIComponent(keyword)}&page=${page}&limit=24`
  const res = await fetchJson<{
    data?: {
      APP_DOMAIN_CDN_IMAGE?: string
      items?: KkRawMovie[]
      params?: { pagination?: { totalPages?: number; totalItems?: number; currentPage?: number } }
    }
  }>(url)
  const cdn = res.data?.APP_DOMAIN_CDN_IMAGE ?? 'https://phimimg.com'
  const items = (res.data?.items ?? []).map((m) => mapKkMovie(m, provider.id, cdn))
  const pag = res.data?.params?.pagination
  return {
    items,
    page: pag?.currentPage ?? page,
    totalPages: pag?.totalPages ?? 1,
    totalItems: pag?.totalItems ?? items.length,
    providerId: provider.id,
  }
}

async function fetchKkDetail(provider: ProviderConfig, slug: string): Promise<MovieDetail> {
  const base = provider.baseUrl.replace(/\/+$/, '')
  const url = `${base}/phim/${encodeURIComponent(slug)}`
  const res = await fetchJson<{
    status?: boolean
    movie?: KkRawMovie
    episodes?: Array<{
      server_name: string
      server_data: Array<{
        name: string
        slug: string
        link_embed?: string
        link_m3u8?: string
      }>
    }>
  }>(url)

  if (!res.movie) {
    throw new Error('Không tìm thấy thông tin phim')
  }

  const baseMovie = mapKkMovie(res.movie, provider.id)
  const episodes: EpisodeServer[] = (res.episodes ?? [])
    .map((srv) => ({
      serverName: srv.server_name || 'Server #1',
      items: (srv.server_data ?? [])
        .filter((ep) => ep.link_m3u8 || ep.link_embed)
        .map((ep) => ({
          name: ep.name || 'Full',
          slug: ep.slug || 'full',
          m3u8Url: ep.link_m3u8 || undefined,
          embedUrl: ep.link_embed || undefined,
        })),
    }))
    .filter((srv) => srv.items.length > 0)

  return {
    ...baseMovie,
    content: stripHtml(res.movie.content),
    type: res.movie.type ?? 'single',
    status: res.movie.status ?? '',
    director: (res.movie.director ?? []).filter((d) => d && d !== 'Đang cập nhật'),
    actors: (res.movie.actor ?? []).filter((a) => a && a !== 'Đang cập nhật'),
    countries: (res.movie.country ?? []).map((c) => ({ name: c.name, slug: c.slug })),
    categories: (res.movie.category ?? []).map((c) => ({ name: c.name, slug: c.slug })),
    episodes,
  }
}

// --- NguonC Adapters ---
interface NguonCRawMovie {
  slug: string
  name: string
  original_name?: string
  poster_url?: string
  poster_url_webp?: string
  thumb_url?: string
  thumb_url_webp?: string
  year?: number | string
  quality?: string
  language?: string
  current_episode?: string
  time?: string
  description?: string
  director?: string
  casts?: string
  tmdb?: { id?: string | number | null; type?: string | null; season?: number | null }
  imdb?: { id?: string | null }
  category?: Record<string, { group?: { name?: string }; list?: Array<{ name: string; slug?: string }> }>
  episodes?: Array<{
    server_name: string
    items: Array<{
      name: string
      slug: string
      embed?: string
      m3u8?: string
    }>
  }>
}

function mapNguonCMovie(item: NguonCRawMovie, providerId: string): MovieSummary {
  const poster = item.thumb_url_webp || item.thumb_url || item.poster_url_webp || item.poster_url || ''
  const thumb = item.poster_url_webp || item.poster_url || item.thumb_url_webp || item.thumb_url || ''
  const tmdbId = item.tmdb?.id ? String(item.tmdb.id).trim() : undefined
  const tmdbType = item.tmdb?.type === 'tv' ? 'tv' : item.tmdb?.type === 'movie' ? 'movie' : undefined
  const imdbId = item.imdb?.id ? String(item.imdb.id).trim() : undefined
  return {
    slug: item.slug,
    name: item.name,
    originName: item.original_name ?? '',
    posterUrl: poster,
    thumbUrl: thumb,
    year: item.year ? String(item.year) : '',
    quality: item.quality ?? 'HD',
    lang: item.language ?? 'Vietsub',
    episodeCurrent: item.current_episode ?? '',
    time: item.time ?? '',
    providerId,
    tmdbId: tmdbId || undefined,
    tmdbType,
    tmdbSeason: item.tmdb?.season ?? undefined,
    imdbId: imdbId || undefined,
  }
}

async function fetchNguonCList(
  provider: ProviderConfig,
  category: CategoryKey,
  page: number,
  genreSlug?: string,
): Promise<PaginatedMovies> {
  const base = provider.baseUrl.replace(/\/+$/, '')
  let url = `${base}/api/films/phim-moi-cap-nhat?page=${page}`

  if (genreSlug) {
    url = `${base}/api/films/the-loai/${encodeURIComponent(genreSlug)}?page=${page}`
  } else if (category !== 'moi-cap-nhat') {
    const mapSlug: Record<Exclude<CategoryKey, 'moi-cap-nhat'>, string> = {
      'phim-le': 'phim-le',
      'phim-bo': 'phim-bo',
      'hoat-hinh': 'hoat-hinh',
      'tv-shows': 'tv-shows',
    }
    url = `${base}/api/films/danh-sach/${mapSlug[category]}?page=${page}`
  }

  const res = await fetchJson<{
    items?: NguonCRawMovie[]
    paginate?: { current_page?: number; total_page?: number; total_items?: number }
  }>(url)

  const items = (res.items ?? []).map((m) => mapNguonCMovie(m, provider.id))
  return {
    items,
    page: res.paginate?.current_page ?? page,
    totalPages: res.paginate?.total_page ?? 1,
    totalItems: res.paginate?.total_items ?? items.length,
    providerId: provider.id,
  }
}

async function searchNguonC(provider: ProviderConfig, keyword: string, page: number): Promise<PaginatedMovies> {
  const base = provider.baseUrl.replace(/\/+$/, '')
  const url = `${base}/api/films/search?keyword=${encodeURIComponent(keyword)}&page=${page}`
  const res = await fetchJson<{
    items?: NguonCRawMovie[]
    paginate?: { current_page?: number; total_page?: number; total_items?: number }
  }>(url)
  const items = (res.items ?? []).map((m) => mapNguonCMovie(m, provider.id))
  return {
    items,
    page: res.paginate?.current_page ?? page,
    totalPages: res.paginate?.total_page ?? 1,
    totalItems: res.paginate?.total_items ?? items.length,
    providerId: provider.id,
  }
}

async function fetchNguonCDetail(provider: ProviderConfig, slug: string): Promise<MovieDetail> {
  const base = provider.baseUrl.replace(/\/+$/, '')
  const url = `${base}/api/film/${encodeURIComponent(slug)}`
  const res = await fetchJson<{ movie?: NguonCRawMovie }>(url)
  if (!res.movie) {
    throw new Error('Không tìm thấy thông tin phim')
  }

  const m = res.movie
  const baseMovie = mapNguonCMovie(m, provider.id)

  const categories: GenreItem[] = []
  const countries: GenreItem[] = []
  if (m.category && typeof m.category === 'object') {
    for (const group of Object.values(m.category)) {
      const groupName = (group.group?.name ?? '').toLowerCase()
      const list = group.list ?? []
      if (groupName.includes('thể loại')) {
        list.forEach((g) => categories.push({ name: g.name, slug: g.slug ?? g.name.toLowerCase() }))
      } else if (groupName.includes('quốc gia')) {
        list.forEach((g) => countries.push({ name: g.name, slug: g.slug ?? g.name.toLowerCase() }))
      }
    }
  }

  const episodes: EpisodeServer[] = (m.episodes ?? [])
    .map((srv) => ({
      serverName: srv.server_name || 'Server #1',
      items: (srv.items ?? [])
        .filter((ep) => ep.m3u8 || ep.embed)
        .map((ep) => ({
          name: ep.name || 'Full',
          slug: ep.slug || 'full',
          m3u8Url: ep.m3u8 || undefined,
          embedUrl: ep.embed || undefined,
        })),
    }))
    .filter((srv) => srv.items.length > 0)

  return {
    ...baseMovie,
    content: stripHtml(m.description),
    type: episodes.some((s) => s.items.length > 1) ? 'series' : 'single',
    status: m.current_episode ?? '',
    director: m.director ? m.director.split(',').map((s) => s.trim()).filter(Boolean) : [],
    actors: m.casts ? m.casts.split(',').map((s) => s.trim()).filter(Boolean) : [],
    countries,
    categories,
    episodes,
  }
}

// --- Public Unified API ---
export async function fetchMovieList(
  provider: ProviderConfig,
  category: CategoryKey,
  page = 1,
  genreSlug?: string,
): Promise<PaginatedMovies> {
  const key = `list:${provider.id}:${category}:${genreSlug ?? ''}:${page}`
  return cachedFetch(key, () =>
    provider.type === 'kkphim'
      ? fetchKkList(provider, category, page, genreSlug)
      : fetchNguonCList(provider, category, page, genreSlug),
  )
}

export async function searchMovies(
  provider: ProviderConfig,
  keyword: string,
  page = 1,
): Promise<PaginatedMovies> {
  const clean = keyword.trim()
  if (!clean) {
    return { items: [], page: 1, totalPages: 1, totalItems: 0, providerId: provider.id }
  }
  const key = `search:${provider.id}:${clean.toLowerCase()}:${page}`
  return cachedFetch(key, () =>
    provider.type === 'kkphim'
      ? searchKk(provider, clean, page)
      : searchNguonC(provider, clean, page),
  )
}

export async function searchAcrossProviders(
  keyword: string,
  providers = getAllProviders(),
): Promise<MovieSummary[]> {
  const clean = keyword.trim()
  if (!clean) return []

  const results = await Promise.allSettled(
    providers.map((p) => searchMovies(p, clean, 1)),
  )

  const merged: MovieSummary[] = []
  for (const res of results) {
    if (res.status === 'fulfilled') {
      merged.push(...res.value.items)
    }
  }
  return merged
}

export async function fetchMovieDetail(
  provider: ProviderConfig,
  slug: string,
): Promise<MovieDetail> {
  const key = `detail:${provider.id}:${slug}`
  return cachedFetch(key, () =>
    provider.type === 'kkphim'
      ? fetchKkDetail(provider, slug)
      : fetchNguonCDetail(provider, slug),
  )
}

export function prefetchMovieDetail(provider: ProviderConfig, slug: string): void {
  fetchMovieDetail(provider, slug).catch(() => {
    // Silent prefetch failure
  })
}

export async function fetchGenres(provider: ProviderConfig): Promise<GenreItem[]> {
  if (provider.type !== 'kkphim') return DEFAULT_GENRES
  const key = `genres:${provider.id}`
  return cachedFetch(
    key,
    async () => {
      try {
        const res = await fetchJson<{ data?: { items?: GenreItem[] } }>(
          `${provider.baseUrl.replace(/\/+$/, '')}/the-loai`,
          5000,
        )
        const items = res.data?.items
        if (Array.isArray(items) && items.length > 0) return items
        return DEFAULT_GENRES
      } catch {
        return DEFAULT_GENRES
      }
    },
    30 * 60 * 1000,
  )
}
