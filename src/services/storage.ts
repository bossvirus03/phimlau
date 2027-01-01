import type { FavoriteMovie, MovieSummary, ProviderConfig, WatchProgress } from '../types/movie'

const HISTORY_KEY = 'phimlau:history:v1'
const FAVORITES_KEY = 'phimlau:favorites:v1'
const CUSTOM_PROVIDERS_KEY = 'phimlau:custom-providers:v1'
const PREFERRED_PROVIDER_KEY = 'phimlau:preferred-provider:v1'
const DISABLED_EMBEDS_KEY = 'phimlau:disabled-embeds:v1'
const MAX_HISTORY = 36

function safeGetItem(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function getWatchHistory(): WatchProgress[] {
  const list = safeJsonParse<WatchProgress[]>(safeGetItem(HISTORY_KEY), [])
  return list.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getMovieProgress(slug: string, providerId?: string): WatchProgress | undefined {
  const list = getWatchHistory()
  if (providerId) {
    return list.find((item) => item.slug === slug && item.providerId === providerId)
      ?? list.find((item) => item.slug === slug)
  }
  return list.find((item) => item.slug === slug)
}

export function saveWatchProgress(entry: WatchProgress): void {
  const list = getWatchHistory().filter(
    (item) => !(item.slug === entry.slug && item.providerId === entry.providerId),
  )
  const next = [entry, ...list].slice(0, MAX_HISTORY)
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
  } catch {
    // Ignore quota errors
  }
}

export function removeWatchProgress(slug: string, providerId: string): WatchProgress[] {
  const next = getWatchHistory().filter(
    (item) => !(item.slug === slug && item.providerId === providerId),
  )
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
  } catch {
    // Ignore
  }
  return next
}

export function clearWatchHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY)
  } catch {
    // Ignore
  }
}

export function getCustomProviders(): ProviderConfig[] {
  return safeJsonParse<ProviderConfig[]>(safeGetItem(CUSTOM_PROVIDERS_KEY), [])
}

export function saveCustomProviders(providers: ProviderConfig[]): void {
  try {
    localStorage.setItem(CUSTOM_PROVIDERS_KEY, JSON.stringify(providers))
  } catch {
    // Ignore
  }
}

export function getPreferredProviderId(): string | null {
  return safeGetItem(PREFERRED_PROVIDER_KEY)
}

export function savePreferredProviderId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(PREFERRED_PROVIDER_KEY, id)
    } else {
      localStorage.removeItem(PREFERRED_PROVIDER_KEY)
    }
  } catch {
    // Ignore
  }
}

export function getDisabledEmbedIds(): string[] {
  return safeJsonParse<string[]>(safeGetItem(DISABLED_EMBEDS_KEY), [])
}

export function saveDisabledEmbedIds(ids: string[]): void {
  try {
    localStorage.setItem(DISABLED_EMBEDS_KEY, JSON.stringify(ids))
  } catch {
    // Ignore
  }
}

const ZERO_AD_ONLY_KEY = 'omnimovive:zero-ad-only:v1'

export function getZeroAdOnly(): boolean {
  const saved = safeGetItem(ZERO_AD_ONLY_KEY)
  if (saved !== null) return saved === 'true'
  // Default ON across all devices so 100% of visible servers are zero-popup / zero-app-redirect
  return true
}

export function saveZeroAdOnly(enabled: boolean): void {
  try {
    localStorage.setItem(ZERO_AD_ONLY_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore
  }
}

export function getFavorites(): FavoriteMovie[] {
  const list = safeJsonParse<FavoriteMovie[]>(safeGetItem(FAVORITES_KEY), [])
  return list.sort((a, b) => b.addedAt - a.addedAt)
}

export function isFavoriteMovie(slug: string, providerId?: string): boolean {
  const list = getFavorites()
  return list.some((m) => m.slug === slug && (!providerId || m.providerId === providerId))
}

export function toggleFavoriteMovie(movie: MovieSummary): {
  favorites: FavoriteMovie[]
  saved: boolean
} {
  const list = getFavorites()
  const exists = list.some((m) => m.slug === movie.slug && m.providerId === movie.providerId)
  let next: FavoriteMovie[]
  if (exists) {
    next = list.filter((m) => !(m.slug === movie.slug && m.providerId === movie.providerId))
  } else {
    const entry: FavoriteMovie = {
      slug: movie.slug,
      providerId: movie.providerId,
      name: movie.name,
      originName: movie.originName,
      posterUrl: movie.posterUrl,
      thumbUrl: movie.thumbUrl,
      year: movie.year,
      quality: movie.quality,
      lang: movie.lang,
      episodeCurrent: movie.episodeCurrent,
      addedAt: Date.now(),
    }
    next = [entry, ...list]
  }
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next))
  } catch {
    // Ignore
  }
  return { favorites: next, saved: !exists }
}

/**
 * Parses Vietnamese runtime string like "108 phút" or "45 phút/tập" into seconds.
 */
export function parseDurationSeconds(timeStr?: string): number {
  if (!timeStr) return 5400
  const m = timeStr.match(/(\d+)/)
  if (!m) return 5400
  const mins = parseInt(m[1], 10)
  if (!Number.isFinite(mins) || mins <= 0) return 5400
  return mins * 60
}
