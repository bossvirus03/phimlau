'use client'

import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Compass,
  Film,
  Flame,
  Layers,
  Play,
  Plus,
  Radio,
  Search,
  Sparkles,
  Star,
  Tv,
  Users,
  Wifi,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrandLogo } from './components/BrandLogo'
import { CursorSpotlight } from './components/CursorSpotlight'
import { LibraryDrawer } from './components/LibraryDrawer'
import { MovieCard } from './components/MovieCard'
import { SourceDrawer } from './components/SourceDrawer'
import { useScrollMotion } from './hooks/useScrollMotion'
import { searchMoviesByPerson, type PersonSearchResult } from './services/actorSearch'
import { updatePageMeta } from './services/seo'
import {
  DEFAULT_GENRES,
  BUILTIN_PROVIDERS,
  fetchGenres,
  fetchMovieList,
  getAllProviders,
  pickFastestProvider,
  prefetchMovieDetail,
  probeAllProviders,
  probeProvider,
  searchAcrossProviders,
  searchMovies,
} from './services/apiEngine'
import { EXTERNAL_EMBED_SOURCES } from './services/embedSources'
import { groupMovieList } from './services/seriesGrouper'
import {
  clearWatchHistory,
  getCustomProviders,
  getDisabledEmbedIds,
  getFavorites,
  getPreferredProviderId,
  getWatchHistory,
  getZeroAdOnly,
  isFavoriteMovie,
  removeWatchProgress,
  saveCustomProviders,
  saveDisabledEmbedIds,
  savePreferredProviderId,
  saveZeroAdOnly,
  toggleFavoriteMovie,
} from './services/storage'
import type {
  CategoryKey,
  FavoriteMovie,
  GenreItem,
  MovieSummary,
  ProviderConfig,
  ProviderHealth,
  ProviderType,
  WatchProgress,
} from './types/movie'

const WatchView = lazy(() => import('./components/WatchView'))

const CATEGORIES: Array<{ key: CategoryKey; label: string; icon: typeof Compass }> = [
  { key: 'moi-cap-nhat', label: 'Khám phá', icon: Compass },
  { key: 'phim-le', label: 'Phim lẻ', icon: Clapperboard },
  { key: 'phim-bo', label: 'Phim bộ', icon: Tv },
  { key: 'hoat-hinh', label: 'Hoạt hình', icon: Sparkles },
  { key: 'tv-shows', label: 'TV Shows', icon: Flame },
]

interface WatchRoute {
  providerId: string
  slug: string
}

const SLUG_PROVIDER_STORAGE_KEY = 'omnimovive:slug-provider:v1'

function rememberSlugProvider(slug: string, providerId: string): void {
  try {
    const raw = sessionStorage.getItem(SLUG_PROVIDER_STORAGE_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    map[slug] = providerId
    sessionStorage.setItem(SLUG_PROVIDER_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore
  }
}

function getRememberedSlugProvider(slug: string): string | null {
  try {
    const raw = sessionStorage.getItem(SLUG_PROVIDER_STORAGE_KEY)
    if (!raw) return null
    const map = JSON.parse(raw) as Record<string, string>
    return map[slug] ?? null
  } catch {
    return null
  }
}

function parseHash(fallbackProviderId = 'kkphim'): WatchRoute | null {
  if (typeof window === 'undefined') return null
  const hash = window.location.hash

  // Clean URL format without exposing provider: #/phim/<slug>
  const cleanMatch = hash.match(/^#\/phim\/(.+)$/)
  if (cleanMatch) {
    const slug = decodeURIComponent(cleanMatch[1])
    return {
      providerId: getRememberedSlugProvider(slug) || fallbackProviderId,
      slug,
    }
  }

  // Backward compatibility for legacy #/watch/<provider>/<slug> links -> silently rewrite to clean URL
  const legacyMatch = hash.match(/^#\/watch\/([^/]+)\/(.+)$/)
  if (legacyMatch) {
    const providerId = decodeURIComponent(legacyMatch[1])
    const slug = decodeURIComponent(legacyMatch[2])
    rememberSlugProvider(slug, providerId)
    window.history.replaceState(null, '', `#/phim/${encodeURIComponent(slug)}`)
    return { providerId, slug }
  }

  return null
}

export default function App() {
  const [providers, setProviders] = useState<ProviderConfig[]>(() => BUILTIN_PROVIDERS)
  const [activeProviderId, setActiveProviderId] = useState<string>(BUILTIN_PROVIDERS[0].id)
  const [healthMap, setHealthMap] = useState<Record<string, ProviderHealth>>({})
  const [isProbing, setIsProbing] = useState(false)
  const [sourceDrawerOpen, setSourceDrawerOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [disabledEmbedIds, setDisabledEmbedIds] = useState<string[]>([])
  const [zeroAdOnly, setZeroAdOnly] = useState<boolean>(false)
  const { scrolled, progressBarRef } = useScrollMotion()

  const [watchRoute, setWatchRoute] = useState<WatchRoute | null>(null)

  const [category, setCategory] = useState<CategoryKey>('moi-cap-nhat')
  const [selectedGenre, setSelectedGenre] = useState<string>('')
  const [genres, setGenres] = useState<GenreItem[]>(DEFAULT_GENRES)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [movies, setMovies] = useState<MovieSummary[]>([])
  const [trendingMovies, setTrendingMovies] = useState<MovieSummary[]>([])
  const [mustWatchMovies, setMustWatchMovies] = useState<MovieSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [heroIndex, setHeroIndex] = useState(0)

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchMode, setSearchMode] = useState<'title' | 'person'>('title')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [searchAllSources, setSearchAllSources] = useState(true)
  const [personResult, setPersonResult] = useState<PersonSearchResult | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [history, setHistory] = useState<WatchProgress[]>([])
  const [favorites, setFavorites] = useState<FavoriteMovie[]>([])

  const refreshLibrary = useCallback(() => {
    setHistory(getWatchHistory())
    setFavorites(getFavorites())
  }, [])

  // Hydrate client-only state (localStorage + URL hash) after mount to prevent SSR hydration mismatch
  useEffect(() => {
    const allProvs = getAllProviders()
    const prefId = getPreferredProviderId() || allProvs[0].id
    setProviders(allProvs)
    setActiveProviderId(prefId)
    setDisabledEmbedIds(getDisabledEmbedIds())
    setZeroAdOnly(getZeroAdOnly())
    setHistory(getWatchHistory())
    setFavorites(getFavorites())
    setWatchRoute(parseHash(prefId))
  }, [])

  // Install global popup & mobile app-redirect blocker on client mount
  useEffect(() => {
    const blockedSchemes =
      /^(intent|market|itms-apps|itms-appss|shopee|lazada|tiktok|snssdk|fb|tg|whatsapp|tel|sms):/i
    const nativeOpen = window.open.bind(window)
    window.open = ((url?: string | URL, target?: string, features?: string) => {
      const href = typeof url === 'string' ? url : url?.toString() ?? ''
      if (!href || href.startsWith(window.location.origin) || href.startsWith('#')) {
        return nativeOpen(url, target, features)
      }
      return null
    }) as typeof window.open

    const onClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest?.('a')
      if (!anchor) return
      const href = anchor.getAttribute('href') ?? ''
      if (blockedSchemes.test(href)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
    }
  }, [])

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === activeProviderId) ?? providers[0],
    [providers, activeProviderId],
  )

  useEffect(() => {
    const onHashChange = () => {
      setWatchRoute(parseHash(activeProvider.id))
      refreshLibrary()
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [activeProvider.id, refreshLibrary])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
        window.setTimeout(() => searchInputRef.current?.focus(), 30)
        return
      }
      if (!inInput && e.key === '/') {
        e.preventDefault()
        setSearchOpen(true)
        window.setTimeout(() => searchInputRef.current?.focus(), 30)
        return
      }
      if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [searchOpen])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
      setPage(1)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const runHealthProbe = useCallback(
    async (autoPick = false, listOverride?: ProviderConfig[]) => {
      const list = listOverride ?? providers
      setIsProbing(true)
      try {
        const results = await probeAllProviders(list)
        const nextMap: Record<string, ProviderHealth> = {}
        results.forEach((h) => {
          nextMap[h.id] = h
        })
        setHealthMap(nextMap)

        if (autoPick) {
          const fastest = pickFastestProvider(list, nextMap)
          setActiveProviderId(fastest.id)
        }
      } finally {
        setIsProbing(false)
      }
    },
    [providers],
  )

  useEffect(() => {
    const hasPreferred = Boolean(getPreferredProviderId())
    runHealthProbe(!hasPreferred)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    fetchGenres(activeProvider).then(setGenres).catch(() => setGenres(DEFAULT_GENRES))
  }, [activeProvider])

  // Load curated real Trending (2025-2026) & Top-Rated "Đáng xem hôm nay" from Next.js backend
  useEffect(() => {
    let cancelled = false
    fetch('/api/curated')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { trending?: MovieSummary[]; mustWatch?: MovieSummary[] } | null) => {
        if (cancelled || !data) return
        if (Array.isArray(data.trending) && data.trending.length > 0) {
          setTrendingMovies(data.trending)
        }
        if (Array.isArray(data.mustWatch) && data.mustWatch.length > 0) {
          setMustWatchMovies(data.mustWatch)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (watchRoute) return
    let cancelled = false
    setLoading(true)
    setError(null)
    if (!debouncedQuery || searchMode !== 'person') {
      setPersonResult(null)
    }

    const load = async () => {
      try {
        if (debouncedQuery) {
          if (searchMode === 'person') {
            const res = await searchMoviesByPerson(debouncedQuery, providers)
            if (!cancelled) {
              setPersonResult(res)
              setMovies(groupMovieList(res.movies))
              setTotalPages(1)
            }
            return
          }

          if (searchAllSources) {
            const merged = await searchAcrossProviders(debouncedQuery, providers)
            if (!cancelled) {
              setMovies(groupMovieList(merged))
              setTotalPages(1)
            }
          } else {
            const res = await searchMovies(activeProvider, debouncedQuery, page)
            if (!cancelled) {
              setMovies(groupMovieList(res.items))
              setTotalPages(Math.max(1, res.totalPages))
            }
          }
          return
        }

        try {
          const res = await fetchMovieList(
            activeProvider,
            category,
            page,
            selectedGenre || undefined,
          )
          if (!cancelled) {
            setMovies(groupMovieList(res.items))
            setTotalPages(Math.max(1, res.totalPages))
            setHeroIndex(0)
          }
        } catch (primaryErr) {
          const fallback = providers.find(
            (p) => p.id !== activeProvider.id && healthMap[p.id]?.status !== 'offline',
          )
          if (!fallback) throw primaryErr
          const res = await fetchMovieList(fallback, category, page, selectedGenre || undefined)
          if (!cancelled) {
            setActiveProviderId(fallback.id)
            setMovies(groupMovieList(res.items))
            setTotalPages(Math.max(1, res.totalPages))
            setHeroIndex(0)
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không thể tải danh sách phim')
          setMovies([])
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [
    watchRoute,
    activeProvider,
    providers,
    category,
    selectedGenre,
    page,
    debouncedQuery,
    searchMode,
    searchAllSources,
    healthMap,
  ])

  const showHero =
    !watchRoute && !debouncedQuery && !selectedGenre && category === 'moi-cap-nhat' && page === 1
  const heroPool = trendingMovies.length >= 3 ? trendingMovies : movies
  const heroMovies = useMemo(() => (showHero ? heroPool.slice(0, 5) : []), [showHero, heroPool])
  const featuredMovie = heroMovies[heroIndex] ?? heroMovies[0]

  useEffect(() => {
    if (heroMovies.length <= 1) return
    const timer = window.setInterval(() => {
      setHeroIndex((i) => (i + 1) % heroMovies.length)
    }, 9000)
    return () => window.clearInterval(timer)
  }, [heroMovies.length])

  const openMovie = useCallback((movie: MovieSummary) => {
    setSearchOpen(false)
    rememberSlugProvider(movie.slug, movie.providerId)
    window.location.hash = `#/phim/${encodeURIComponent(movie.slug)}`
    setWatchRoute({ providerId: movie.providerId, slug: movie.slug })
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])

  const openWatchByIds = useCallback((providerId: string, slug: string) => {
    setSearchOpen(false)
    rememberSlugProvider(slug, providerId)
    window.location.hash = `#/phim/${encodeURIComponent(slug)}`
    setWatchRoute({ providerId, slug })
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])

  const goHome = useCallback(() => {
    window.location.hash = '#/'
    setWatchRoute(null)
    refreshLibrary()
  }, [refreshLibrary])

  const handleSearchPerson = useCallback(
    (personName: string) => {
      setSearchMode('person')
      setSearchInput(personName)
      setDebouncedQuery(personName)
      setSelectedGenre('')
      setPage(1)
      goHome()
      window.scrollTo({ top: 0, behavior: 'smooth' })
    },
    [goHome],
  )

  const handleSelectProvider = (id: string) => {
    setActiveProviderId(id)
    savePreferredProviderId(id)
    setPage(1)
  }

  const handleAutoSelectFastest = async () => {
    savePreferredProviderId(null)
    await runHealthProbe(true)
  }

  const handleAddCustomProvider = async (name: string, baseUrl: string, type: ProviderType) => {
    const newProvider: ProviderConfig = {
      id: `custom-${Date.now()}`,
      name,
      baseUrl,
      type,
      description: 'Nguồn API tùy chỉnh do bạn thêm',
      supportsHls: type === 'kkphim',
      isCustom: true,
    }
    const nextCustom = [...getCustomProviders(), newProvider]
    saveCustomProviders(nextCustom)
    const nextAll = getAllProviders()
    setProviders(nextAll)
    const health = await probeProvider(newProvider)
    setHealthMap((prev) => ({ ...prev, [newProvider.id]: health }))
    if (health.status === 'online') {
      handleSelectProvider(newProvider.id)
    }
  }

  const handleRemoveCustomProvider = (id: string) => {
    const nextCustom = getCustomProviders().filter((p) => p.id !== id)
    saveCustomProviders(nextCustom)
    const nextAll = getAllProviders()
    setProviders(nextAll)
    if (activeProviderId === id) {
      handleSelectProvider(nextAll[0].id)
    }
  }

  const handleToggleEmbedSource = (id: string) => {
    setDisabledEmbedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      saveDisabledEmbedIds(next)
      return next
    })
  }

  const handleToggleZeroAdOnly = () => {
    setZeroAdOnly((prev) => {
      const next = !prev
      saveZeroAdOnly(next)
      return next
    })
  }

  // Keep document title & OG meta tags synchronized with current browse/search view
  useEffect(() => {
    if (watchRoute) return
    if (debouncedQuery) {
      updatePageMeta({
        title:
          searchMode === 'person'
            ? `Phim của ${personResult?.personName || debouncedQuery}`
            : `Tìm kiếm: ${debouncedQuery}`,
      })
      return
    }
    if (selectedGenre) {
      const gName = genres.find((g) => g.slug === selectedGenre)?.name ?? selectedGenre
      updatePageMeta({ title: `Thể loại ${gName}` })
      return
    }
    if (category !== 'moi-cap-nhat') {
      const catLabel = CATEGORIES.find((c) => c.key === category)?.label
      updatePageMeta({ title: catLabel })
      return
    }
    updatePageMeta({})
  }, [watchRoute, debouncedQuery, searchMode, personResult?.personName, selectedGenre, genres, category])

  const activeHealth = healthMap[activeProvider.id]
  const totalActiveSources =
    providers.length + (EXTERNAL_EMBED_SOURCES.length - disabledEmbedIds.length)
  const libraryCount = history.length + favorites.length

  return (
    <div className="emerald-aurora min-h-screen overflow-x-clip text-zinc-100">
      {/* Silky 120fps Animated Moving Gradient Backdrop (pure radial-gradient + GPU translate3d, zero seam/blur lag) */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div className="aurora-wave-a absolute -inset-[40%]" />
        <div className="aurora-wave-b absolute -inset-[40%]" />
        <div className="aurora-wave-c absolute -inset-[40%]" />
      </div>

      {/* Silky Desktop Cursor Spotlight */}
      <CursorSpotlight />

      {/* Top 60fps Emerald Scroll Progress Bar (Direct DOM ref — 0 React re-renders!) */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px] bg-transparent">
        <div
          ref={progressBarRef}
          className="h-full origin-left bg-gradient-to-r from-emerald-500 via-emerald-300 to-teal-300 shadow-[0_0_12px_rgba(52,211,153,0.85)]"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      {/* Minimal Airy Top Utility Bar (stable geometry — zero square-border flash on scroll) */}
      <header className="fixed inset-x-0 top-0 z-40 sm:px-6 sm:pt-3">
        <div
          className={`mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 border-b px-4 transition-[background-color,border-color,box-shadow] duration-300 sm:h-15 sm:rounded-2xl sm:border sm:px-6 ${
            scrolled || watchRoute || !showHero
              ? 'border-emerald-400/15 bg-[#090d13]/92 shadow-[0_12px_36px_rgba(0,0,0,0.68)] backdrop-blur-md'
              : 'border-transparent bg-transparent shadow-none'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setSearchInput('')
              setDebouncedQuery('')
              setSearchMode('title')
              setSelectedGenre('')
              setCategory('moi-cap-nhat')
              setPage(1)
              goHome()
            }}
            aria-label="Omni Movive Trang chủ"
            className="shrink-0 focus:outline-none"
          >
            <BrandLogo />
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setSearchOpen(true)
                window.setTimeout(() => searchInputRef.current?.focus(), 30)
              }}
              className="group inline-flex h-9 items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-4 text-xs font-semibold text-zinc-200 backdrop-blur-xl transition-all duration-300 hover:border-emerald-400/45 hover:bg-white/12 hover:text-white active:scale-95"
            >
              <Search className="h-3.5 w-3.5 text-emerald-400 transition-transform duration-300 group-hover:scale-110" />
              <span className="max-w-[140px] truncate sm:max-w-[200px]">
                {debouncedQuery || 'Tìm phim, diễn viên...'}
              </span>
              <kbd className="hidden rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-zinc-400 sm:inline">
                /
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setSourceDrawerOpen(true)}
              className="hidden h-9 items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/[0.08] px-3.5 text-xs font-extrabold text-emerald-200 backdrop-blur-xl transition-all duration-300 hover:border-emerald-400/50 hover:bg-emerald-400/16 active:scale-95 sm:inline-flex"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  activeHealth?.status === 'online'
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.95)]'
                    : activeHealth?.status === 'offline'
                      ? 'bg-rose-500'
                      : 'bg-emerald-300 animate-pulse'
                }`}
              />
              <span>{totalActiveSources} nguồn</span>
            </button>
          </div>
        </div>
      </header>

      {/* DESKTOP FLOATING LEFT VERTICAL GLASS NAVIGATION RAIL */}
      <aside
        aria-label="Điều hướng chính"
        className="fixed top-1/2 left-4 z-40 hidden -translate-y-1/2 flex-col items-center gap-2 rounded-3xl border border-emerald-400/18 bg-[#090d13]/92 p-2 shadow-[0_18px_48px_rgba(0,0,0,0.78)] backdrop-blur-md lg:flex"
      >
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon
          const active = !watchRoute && !debouncedQuery && !selectedGenre && category === cat.key
          return (
            <button
              key={`rail-${cat.key}`}
              type="button"
              onClick={() => {
                setCategory(cat.key)
                setSelectedGenre('')
                setSearchInput('')
                setDebouncedQuery('')
                setSearchMode('title')
                setPage(1)
                if (watchRoute) goHome()
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
              className={`group relative flex h-11 w-11 items-center justify-center rounded-2xl transition-all duration-300 active:scale-90 ${
                active
                  ? 'bg-gradient-to-br from-emerald-400 to-teal-300 text-[#06140f] shadow-[0_8px_24px_rgba(52,211,153,0.45)]'
                  : 'text-zinc-400 hover:bg-white/[0.08] hover:text-emerald-300'
              }`}
              title={cat.label}
            >
              <Icon className="h-[18px] w-[18px] transition-transform duration-300 group-hover:scale-110" />
              <span className="pointer-events-none absolute left-14 origin-left scale-90 whitespace-nowrap rounded-xl border border-emerald-400/20 bg-[#0c1118]/95 px-3 py-1.5 text-xs font-extrabold text-white opacity-0 shadow-xl backdrop-blur-xl transition-all duration-200 group-hover:scale-100 group-hover:opacity-100">
                {cat.label}
              </span>
            </button>
          )
        })}

        <div className="my-1 h-px w-6 bg-white/10" />

        <button
          type="button"
          onClick={() => {
            refreshLibrary()
            setLibraryOpen(true)
          }}
          className={`group relative flex h-11 w-11 items-center justify-center rounded-2xl transition-all duration-300 active:scale-90 ${
            libraryOpen
              ? 'bg-emerald-400/20 text-emerald-300 ring-1 ring-emerald-400/40'
              : 'text-zinc-400 hover:bg-white/[0.08] hover:text-emerald-300'
          }`}
          title="Tủ phim"
        >
          <Bookmark className="h-[18px] w-[18px] transition-transform duration-300 group-hover:scale-110" />
          {libraryCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 text-[9px] font-black text-[#06140f]">
              {libraryCount}
            </span>
          )}
          <span className="pointer-events-none absolute left-14 origin-left scale-90 whitespace-nowrap rounded-xl border border-emerald-400/20 bg-[#0c1118]/95 px-3 py-1.5 text-xs font-extrabold text-white opacity-0 shadow-xl backdrop-blur-xl transition-all duration-200 group-hover:scale-100 group-hover:opacity-100">
            Tủ phim ({libraryCount})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSourceDrawerOpen(true)}
          className={`group relative flex h-11 w-11 items-center justify-center rounded-2xl transition-all duration-300 active:scale-90 ${
            sourceDrawerOpen
              ? 'bg-emerald-400/20 text-emerald-300 ring-1 ring-emerald-400/40'
              : 'text-zinc-400 hover:bg-white/[0.08] hover:text-emerald-300'
          }`}
          title="Nguồn phát"
        >
          <Radio className="h-[18px] w-[18px] transition-transform duration-300 group-hover:scale-110" />
          <span className="pointer-events-none absolute left-14 origin-left scale-90 whitespace-nowrap rounded-xl border border-emerald-400/20 bg-[#0c1118]/95 px-3 py-1.5 text-xs font-extrabold text-white opacity-0 shadow-xl backdrop-blur-xl transition-all duration-200 group-hover:scale-100 group-hover:opacity-100">
            {totalActiveSources} nguồn phát
          </span>
        </button>
      </aside>

      {/* Main Router */}
      {watchRoute ? (
        <Suspense
          fallback={
            <div className="screen-transition mx-auto max-w-[1260px] space-y-6 px-4 pt-20 sm:px-8">
              <div className="aspect-video w-full rounded-xl skeleton-shimmer" />
            </div>
          }
        >
          <WatchView
            key={`${watchRoute.providerId}-${watchRoute.slug}`}
            providerId={watchRoute.providerId}
            slug={watchRoute.slug}
            disabledEmbedIds={disabledEmbedIds}
            zeroAdOnly={zeroAdOnly}
            onBack={goHome}
            onSwitchMovie={openWatchByIds}
            onSelectGenre={(genreSlug) => {
              setSelectedGenre(genreSlug)
              setSearchInput('')
              setDebouncedQuery('')
              setPage(1)
              goHome()
            }}
            onSearchPerson={handleSearchPerson}
            onOpenAdShield={() => setSourceDrawerOpen(true)}
            onLibraryChanged={refreshLibrary}
          />
        </Suspense>
      ) : (
        <div key="home" className="screen-transition">
          {/* HERO BANNER: Crisp 16:9 zero-zoom banner on mobile · Full-screen 100vh parallax hero on desktop */}
          {showHero && (
            <>
              {/* Mobile Hero (< 640px): Editorial Split-Poster Cinema Stage (Zero-Zoom 16:9!) */}
              <section className="relative w-full overflow-hidden px-3 pt-16 sm:hidden">
                {featuredMovie ? (
                  <div className="relative overflow-hidden rounded-[28px] border border-emerald-400/20 bg-[#0b0f16]/95 shadow-[0_26px_64px_rgba(0,0,0,0.88)]">
                    {/* Crisp 16:9 landscape banner — 0% zoom distortion */}
                    <div className="relative aspect-video w-full overflow-hidden bg-[#0e1116]">
                      <img
                        key={`${featuredMovie.slug}-mobile`}
                        src={featuredMovie.thumbUrl || featuredMovie.posterUrl}
                        alt={featuredMovie.name}
                        referrerPolicy="no-referrer"
                        className="hero-fade h-full w-full object-cover object-center"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0b0f16] via-[#0b0f16]/60 to-transparent" />
                      <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] font-black tracking-wider text-emerald-300 uppercase ring-1 ring-emerald-400/35 backdrop-blur-md">
                        #0{heroIndex + 1} Nổi bật
                      </span>
                      {featuredMovie.quality && (
                        <span className="absolute top-3 right-3 rounded-full bg-black/65 px-2.5 py-0.5 text-[10.5px] font-extrabold text-white ring-1 ring-white/15 backdrop-blur-md">
                          {featuredMovie.quality}
                        </span>
                      )}
                    </div>

                    {/* Editorial Overlapping Poster + Info */}
                    <div key={featuredMovie.slug} className="relative z-10 -mt-10 space-y-3.5 px-4 pb-4">
                      <div className="flex items-end gap-3.5">
                        <div className="hero-card-float h-24 w-17 shrink-0 overflow-hidden rounded-2xl bg-[#131922] ring-2 ring-emerald-400/50 shadow-[0_12px_28px_rgba(0,0,0,0.8)]">
                          <img
                            src={featuredMovie.posterUrl}
                            alt={featuredMovie.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1 pb-0.5">
                          <div className="hero-stagger-1 mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                            {featuredMovie.tmdbScore && (
                              <span className="inline-flex items-center gap-0.5 rounded-lg bg-gradient-to-r from-emerald-400 to-teal-300 px-1.5 py-0.5 font-extrabold text-[#06140f]">
                                <Star className="h-2.5 w-2.5 fill-[#06140f]" />
                                {featuredMovie.tmdbScore.toFixed(1)}
                              </span>
                            )}
                            {featuredMovie.year && <span className="text-zinc-300">{featuredMovie.year}</span>}
                            {featuredMovie.episodeCurrent && (
                              <span className="text-emerald-300">· {featuredMovie.episodeCurrent}</span>
                            )}
                          </div>
                          <h1 className="hero-stagger-2 line-clamp-2 text-xl font-black leading-tight tracking-tight text-white">
                            {featuredMovie.name}
                          </h1>
                          {featuredMovie.originName && (
                            <p className="truncate text-[11.5px] font-semibold text-zinc-400">
                              {featuredMovie.originName}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="hero-stagger-3 flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => openMovie(featuredMovie)}
                          className="btn-kinetic inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-400 via-emerald-300 to-teal-300 px-5 text-sm font-black text-[#06140f] shadow-[0_10px_28px_rgba(52,211,153,0.4)] transition-transform active:scale-[0.96]"
                        >
                          <Play className="h-4 w-4 fill-[#06140f]" />
                          Xem Ngay
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const { favorites: next } = toggleFavoriteMovie(featuredMovie)
                            setFavorites(next)
                          }}
                          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.07] px-4 text-xs font-bold text-white transition active:scale-[0.96]"
                        >
                          {isFavoriteMovie(featuredMovie.slug, featuredMovie.providerId) ? (
                            <>
                              <BookmarkCheck className="h-4 w-4 text-emerald-400" />
                              Đã lưu
                            </>
                          ) : (
                            <>
                              <Plus className="h-4 w-4" />
                              Lưu
                            </>
                          )}
                        </button>
                      </div>

                      {heroMovies.length > 1 && (
                        <div className="grid grid-cols-5 gap-1.5 pt-0.5">
                          {heroMovies.map((hm, idx) => (
                            <button
                              key={hm.slug}
                              type="button"
                              onClick={() => setHeroIndex(idx)}
                              aria-label={hm.name}
                              className="group relative h-1.5 overflow-hidden rounded-full bg-white/15"
                            >
                              {idx === heroIndex && (
                                <span
                                  key={`mbar-${heroIndex}`}
                                  className="hero-progress-bar absolute inset-0 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300"
                                />
                              )}
                              {idx < heroIndex && (
                                <span className="absolute inset-0 rounded-full bg-emerald-400/45" />
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="skeleton-shimmer aspect-video w-full rounded-[28px]" />
                )}
              </section>

              {/* Desktop / Tablet Full-Screen 100vh Asymmetric Editorial Stage (>= 640px) */}
              <section className="relative hidden h-screen min-h-[650px] w-full overflow-hidden sm:block">
                {featuredMovie ? (
                  <>
                    <img
                      key={`${featuredMovie.slug}-desktop`}
                      src={featuredMovie.thumbUrl || featuredMovie.posterUrl}
                      alt={featuredMovie.name}
                      referrerPolicy="no-referrer"
                      className="hero-fade h-full w-full object-cover object-center saturate-[1.18] contrast-[1.06]"
                    />

                    {/* Vivid Cinema Vignette — lets artwork shine brightly while keeping text razor-sharp */}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#06090f] via-[#06090f]/35 to-[#06090f]/15" />
                    <div className="absolute inset-0 bg-gradient-to-r from-[#06090f]/92 via-[#06090f]/42 to-transparent" />
                    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_78%_48%,rgba(16,185,129,0.22),transparent_68%)]" />

                    <div className="absolute inset-0 mx-auto flex max-w-[1440px] flex-col justify-between px-8 pt-20 pb-8 lg:pr-12 lg:pl-24">
                      <div className="my-auto flex items-center justify-between gap-10">
                      {/* Left Editorial Showcase */}
                      <div key={featuredMovie.slug} className="max-w-2xl space-y-5">
                        <div className="hero-stagger-1 flex flex-wrap items-center gap-2.5 text-xs font-extrabold">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-400/15 px-3.5 py-1 text-[11px] tracking-wider text-emerald-300 uppercase backdrop-blur-md">
                            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,1)]" />
                            Top #{heroIndex + 1} Thịnh hành
                          </span>
                          {featuredMovie.tmdbScore && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-3 py-1 font-black text-[#181104] shadow-[0_6px_22px_rgba(251,191,36,0.45)]">
                              <Star className="h-3.5 w-3.5 fill-[#181104]" />
                              {featuredMovie.tmdbScore.toFixed(1)} TMDB
                            </span>
                          )}
                          {featuredMovie.quality && (
                            <span className="rounded-full border border-white/20 bg-black/45 px-3 py-1 text-white backdrop-blur-md">
                              {featuredMovie.quality}
                            </span>
                          )}
                          {featuredMovie.year && (
                            <span className="rounded-full bg-white/10 px-2.5 py-1 text-zinc-100 backdrop-blur-md">
                              {featuredMovie.year}
                            </span>
                          )}
                          {featuredMovie.episodeCurrent && (
                            <span className="text-emerald-300">· {featuredMovie.episodeCurrent}</span>
                          )}
                        </div>

                        <div className="hero-stagger-2 space-y-2">
                          <h1 className="text-5xl font-black leading-[1.03] tracking-tight text-white drop-shadow-[0_10px_36px_rgba(0,0,0,0.88)] lg:text-6xl xl:text-[68px]">
                            {featuredMovie.name}
                          </h1>
                          {featuredMovie.originName && (
                            <p className="text-lg font-extrabold text-emerald-gradient">
                              {featuredMovie.originName}
                            </p>
                          )}
                        </div>

                        {featuredMovie.categories && featuredMovie.categories.length > 0 && (
                          <div className="hero-stagger-3 flex flex-wrap items-center gap-2">
                            {featuredMovie.categories.slice(0, 4).map((c) => (
                              <button
                                key={c.slug}
                                type="button"
                                onClick={() => {
                                  setSelectedGenre(c.slug)
                                  setPage(1)
                                }}
                                className="rounded-full border border-white/15 bg-black/35 px-4 py-1.5 text-xs font-bold text-zinc-100 backdrop-blur-md transition-all duration-300 hover:-translate-y-0.5 hover:border-emerald-400 hover:bg-emerald-400 hover:text-[#06140f]"
                              >
                                {c.name}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="hero-stagger-4 flex flex-wrap items-center gap-3.5 pt-2">
                          <button
                            type="button"
                            onClick={() => openMovie(featuredMovie)}
                            onMouseEnter={() =>
                              prefetchMovieDetail(activeProvider, featuredMovie.slug)
                            }
                            className="btn-kinetic inline-flex h-13 items-center gap-2.5 rounded-full bg-gradient-to-r from-lime-300 via-emerald-400 to-cyan-300 px-9 text-[15px] font-black text-[#04140e] shadow-[0_16px_46px_rgba(52,211,153,0.55)] transition-all duration-300 hover:scale-[1.04] hover:shadow-[0_20px_56px_rgba(52,211,153,0.75)] active:scale-95"
                          >
                            <Play className="h-4 w-4 fill-[#04140e]" />
                            Xem Ngay
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const { favorites: next } = toggleFavoriteMovie(featuredMovie)
                              setFavorites(next)
                            }}
                            className="inline-flex h-13 items-center gap-2 rounded-full border border-white/20 bg-black/45 px-6 text-sm font-extrabold text-white backdrop-blur-md transition-all duration-300 hover:-translate-y-0.5 hover:border-emerald-400/60 hover:bg-white/15 active:scale-95"
                          >
                            {isFavoriteMovie(featuredMovie.slug, featuredMovie.providerId) ? (
                              <>
                                <BookmarkCheck className="h-4 w-4 text-emerald-400" />
                                Đã lưu
                              </>
                            ) : (
                              <>
                                <Plus className="h-4 w-4" />
                                Lưu vào tủ
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Right Sculptural Double-Layered Floating Poster Showcase */}
                      <div className="relative hidden shrink-0 lg:block">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-3 rotate-4 rounded-[34px] border border-emerald-400/25 bg-gradient-to-br from-emerald-400/20 via-cyan-400/10 to-transparent"
                        />
                        <button
                          type="button"
                          onClick={() => openMovie(featuredMovie)}
                          className="hero-card-float card-sheen group relative h-[360px] w-[244px] overflow-hidden rounded-[28px] border-2 border-emerald-300/45 bg-[#0e141c] shadow-[0_30px_80px_rgba(0,0,0,0.9),0_0_50px_rgba(16,185,129,0.28)] focus:outline-none xl:h-[400px] xl:w-[270px]"
                        >
                          <img
                            key={`stage-poster-${featuredMovie.slug}`}
                            src={featuredMovie.posterUrl}
                            alt={featuredMovie.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover saturate-[1.1] transition-transform duration-500 group-hover:scale-105"
                          />
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-250 group-hover:opacity-100">
                            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-r from-lime-300 to-emerald-400 text-[#04140e] shadow-[0_0_32px_rgba(52,211,153,0.85)]">
                              <Play className="h-6 w-6 translate-x-0.5 fill-[#04140e]" />
                            </span>
                          </div>
                          <div className="absolute right-3.5 bottom-3.5 left-3.5 flex items-center justify-between text-xs font-extrabold text-white">
                            <span className="rounded-full bg-black/70 px-2.5 py-1 backdrop-blur-md">
                              {featuredMovie.lang || 'Vietsub'}
                            </span>
                            <span className="rounded-full bg-gradient-to-r from-lime-300 to-emerald-400 px-2.5 py-1 text-[#04140e]">
                              HD/4K
                            </span>
                          </div>
                        </button>
                      </div>
                      </div>

                      {/* Bottom Wide Interactive Hero Film-Strip Switcher */}
                      {heroMovies.length > 1 && (
                        <div className="grid grid-cols-5 gap-3 pt-4">
                          {heroMovies.map((hm, idx) => {
                            const active = idx === heroIndex
                            return (
                              <button
                                key={hm.slug}
                                type="button"
                                onClick={() => setHeroIndex(idx)}
                                className={`group relative flex items-center gap-3 overflow-hidden rounded-2xl border p-2 text-left transition-all duration-300 ${
                                  active
                                    ? 'border-emerald-400/70 bg-[#0f1722]/92 shadow-[0_12px_32px_rgba(16,185,129,0.28)]'
                                    : 'border-white/10 bg-black/45 opacity-70 backdrop-blur-md hover:border-white/25 hover:opacity-100'
                                }`}
                              >
                                <img
                                  src={hm.posterUrl}
                                  alt={hm.name}
                                  referrerPolicy="no-referrer"
                                  className="h-12 w-9 shrink-0 rounded-lg object-cover"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] font-black text-emerald-400">
                                    #0{idx + 1}
                                  </p>
                                  <p className="line-clamp-1 text-xs font-extrabold text-white">
                                    {hm.name}
                                  </p>
                                </div>
                                {active && (
                                  <span
                                    key={`hstrip-${heroIndex}`}
                                    className="hero-progress-bar absolute inset-x-0 bottom-0 h-[3px] bg-gradient-to-r from-lime-300 via-emerald-400 to-cyan-300"
                                  />
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="skeleton-shimmer h-full w-full" />
                )}
              </section>
            </>
          )}

          {/* Main Content below full-screen Hero (with desktop left-rail clearance) */}
          <main
            className={`relative z-10 mx-auto max-w-[1440px] space-y-14 px-4 pb-24 sm:px-8 lg:pr-10 lg:pl-24 ${
              showHero ? 'pt-10' : 'pt-24'
            }`}
          >
            {/* Mobile Categories */}
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto lg:hidden">
              {CATEGORIES.map((cat) => {
                const active = !debouncedQuery && !selectedGenre && category === cat.key
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => {
                      setCategory(cat.key)
                      setSelectedGenre('')
                      setSearchInput('')
                      setDebouncedQuery('')
                      setSearchMode('title')
                      setPage(1)
                    }}
                    className={`shrink-0 rounded-full px-4 py-2 text-xs font-extrabold transition active:scale-95 ${
                      active
                        ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#06140f] shadow-[0_6px_18px_rgba(52,211,153,0.35)]'
                        : 'border border-white/[0.08] bg-white/[0.05] text-zinc-300'
                    }`}
                  >
                    {cat.label}
                  </button>
                )
              })}
            </div>

            {/* TOP 10 THỊNH HÀNH — Real 2025-2026 Popular Releases with Clean Unclipped #1–#10 Ranks */}
            {showHero && trendingMovies.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <h2 className="inline-flex items-center gap-2.5 text-lg font-black tracking-tight text-white sm:text-xl">
                      <span className="h-5 w-1 rounded-full bg-gradient-to-b from-emerald-300 to-teal-500 shadow-[0_0_12px_rgba(52,211,153,0.85)]" />
                      <Flame className="h-4 w-4 text-emerald-400" />
                      Top 10 Thịnh Hành
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      Xếp hạng phim mới 2025–2026 có lượt đánh giá & độ quan tâm cao nhất
                    </p>
                  </div>
                  <span className="hidden text-[11px] font-bold tracking-wider text-emerald-400/80 uppercase sm:inline">
                    Vuốt ngang →
                  </span>
                </div>

                <div className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto pt-1 pb-3">
                  {trendingMovies.slice(0, 10).map((m, idx) => {
                    const rank = idx + 1
                    const isTop3 = rank <= 3
                    return (
                      <button
                        key={`rank-${m.providerId}-${m.slug}`}
                        type="button"
                        onClick={() => openMovie(m)}
                        onMouseEnter={() => prefetchMovieDetail(activeProvider, m.slug)}
                        className="group relative flex w-40 shrink-0 snap-start flex-col text-left focus:outline-none sm:w-44"
                      >
                        <div className="card-sheen relative aspect-[2/3] w-full overflow-hidden rounded-[22px] bg-[#11161c] ring-1 ring-white/10 shadow-[0_14px_34px_rgba(0,0,0,0.85)] transition-all duration-300 group-hover:-translate-y-2 group-hover:shadow-[0_22px_44px_rgba(16,185,129,0.3)] group-hover:ring-emerald-400/70">
                          <img
                            src={m.posterUrl}
                            alt={m.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition duration-500 group-hover:scale-106"
                          />
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#05070a]/85 via-transparent to-transparent" />

                          {/* Crisp Unclipped Rank Pill (#1 Gold, #2-3 Emerald-Cyan, #4-10 Glass) */}
                          <span
                            className={`absolute top-2.5 left-2.5 z-10 inline-flex h-7 min-w-8 items-center justify-center rounded-xl px-2 text-xs font-black tracking-tight shadow-lg ${
                              rank === 1
                                ? 'bg-gradient-to-br from-amber-300 via-amber-400 to-orange-400 text-[#1c1103] shadow-[0_6px_20px_rgba(251,191,36,0.55)]'
                                : isTop3
                                  ? 'bg-gradient-to-br from-lime-300 via-emerald-400 to-cyan-300 text-[#04140e] shadow-[0_6px_18px_rgba(52,211,153,0.5)]'
                                  : 'border border-white/18 bg-black/78 text-white backdrop-blur-md'
                            }`}
                          >
                            #{rank}
                          </span>

                          {m.tmdbScore && (
                            <span className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-0.5 rounded-xl bg-black/78 px-2 py-1 text-[10.5px] font-black text-amber-300 ring-1 ring-amber-400/40">
                              <Star className="h-2.5 w-2.5 fill-amber-300" />
                              {m.tmdbScore.toFixed(1)}
                            </span>
                          )}

                          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex items-center justify-between text-[10px] font-bold text-zinc-200">
                            <span className="rounded-lg bg-black/70 px-2 py-0.5">{m.year}</span>
                            <span className="rounded-lg bg-emerald-400/20 px-2 py-0.5 text-emerald-200">
                              {m.quality || 'HD'}
                            </span>
                          </div>
                        </div>

                        <p className="mt-2.5 line-clamp-1 px-0.5 text-[13.5px] font-extrabold text-zinc-100 transition-colors group-hover:text-emerald-300">
                          {m.name}
                        </p>
                        {m.originName && (
                          <p className="line-clamp-1 px-0.5 text-[11.5px] text-zinc-500">
                            {m.originName}
                          </p>
                        )}
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {/* ĐÁNG XEM HÔM NAY — Curated Highest-Rated Modern Films (Zero Random) */}
            {showHero && mustWatchMovies.length >= 3 && (
              <section className="space-y-4">
                <div>
                  <h2 className="inline-flex items-center gap-2.5 text-lg font-black tracking-tight text-white sm:text-xl">
                    <span className="h-5 w-1 rounded-full bg-gradient-to-b from-emerald-300 to-teal-500 shadow-[0_0_12px_rgba(52,211,153,0.85)]" />
                    <Sparkles className="h-4 w-4 text-emerald-400" />
                    Đáng xem hôm nay
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    Tuyển chọn phim điểm TMDB cao nhất (≥ 7.0★) được đánh giá xuất sắc
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.35fr_1fr]">
                  {/* Left: Editorial Featured Pick of the Day */}
                  {(() => {
                    const big = mustWatchMovies[0]
                    return (
                      <button
                        type="button"
                        onClick={() => openMovie(big)}
                        onMouseEnter={() => prefetchMovieDetail(activeProvider, big.slug)}
                        className="card-sheen cinema-surface group relative min-h-[260px] overflow-hidden rounded-[26px] border border-emerald-400/25 text-left transition-all duration-300 hover:border-emerald-400/70 hover:shadow-[0_26px_64px_rgba(16,185,129,0.3)] lg:min-h-[380px]"
                      >
                        <img
                          src={big.thumbUrl || big.posterUrl}
                          alt={big.name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover saturate-[1.14] transition duration-700 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#06090f] via-[#06090f]/35 to-transparent" />
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                          <span className="flex h-15 w-15 items-center justify-center rounded-full bg-gradient-to-r from-lime-300 via-emerald-400 to-cyan-300 text-[#04140e] shadow-[0_0_34px_rgba(52,211,153,0.85)]">
                            <Play className="h-6 w-6 translate-x-0.5 fill-[#04140e]" />
                          </span>
                        </div>
                        <div className="absolute right-6 bottom-6 left-6 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                            <span className="rounded-full bg-gradient-to-r from-lime-300 to-emerald-400 px-3 py-0.5 font-black text-[#04140e]">
                              Điểm cao nhất
                            </span>
                            {big.tmdbScore && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 px-2.5 py-0.5 font-black text-[#181104]">
                                <Star className="h-3 w-3 fill-[#181104]" />
                                {big.tmdbScore.toFixed(1)}
                              </span>
                            )}
                            {big.year && <span className="text-zinc-200">{big.year}</span>}
                            {big.quality && (
                              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-white">
                                {big.quality}
                              </span>
                            )}
                          </div>
                          <h3 className="line-clamp-2 text-2xl font-black text-white transition-colors group-hover:text-emerald-300 sm:text-3xl">
                            {big.name}
                          </h3>
                          {big.originName && (
                            <p className="line-clamp-1 text-sm font-semibold text-zinc-300/80">
                              {big.originName}
                            </p>
                          )}
                        </div>
                      </button>
                    )
                  })()}

                  {/* Right: 4 Glossy Obsidian Horizontal Curated Cards */}
                  <div className="flex flex-col justify-between gap-3">
                    {mustWatchMovies.slice(1, 5).map((bm, i) => (
                      <button
                        key={`pick-${bm.providerId}-${bm.slug}`}
                        type="button"
                        onClick={() => openMovie(bm)}
                        onMouseEnter={() => prefetchMovieDetail(activeProvider, bm.slug)}
                        className="cinema-surface group flex items-center gap-4 rounded-2xl border border-white/10 p-2.5 text-left transition-all duration-250 hover:-translate-y-0.5 hover:border-emerald-400/60 hover:shadow-[0_14px_34px_rgba(16,185,129,0.2)]"
                      >
                        <div className="relative h-22 w-16 shrink-0 overflow-hidden rounded-xl bg-[#151b24] ring-1 ring-white/15">
                          <img
                            src={bm.posterUrl}
                            alt={bm.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover saturate-[1.08] transition duration-500 group-hover:scale-108"
                          />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 text-[11px] font-extrabold">
                            {bm.tmdbScore && (
                              <span className="inline-flex items-center gap-0.5 rounded-lg bg-amber-400/18 px-2 py-0.5 font-black text-amber-300 ring-1 ring-amber-400/30">
                                <Star className="h-2.5 w-2.5 fill-amber-300" />
                                {bm.tmdbScore.toFixed(1)}
                              </span>
                            )}
                            {bm.year && <span className="text-zinc-300">{bm.year}</span>}
                            <span className="text-emerald-400/80">· #0{i + 2}</span>
                          </div>

                          <p className="line-clamp-1 text-sm font-extrabold text-white transition-colors group-hover:text-emerald-300">
                            {bm.name}
                          </p>
                          <p className="line-clamp-1 text-xs text-zinc-500">
                            {bm.originName || bm.lang || 'Vietsub'}
                          </p>
                        </div>

                        <span className="mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 transition group-hover:bg-emerald-400 group-hover:text-[#06140f]">
                          <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Continue Watching Shelf */}
            {showHero && history.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="inline-flex items-center gap-2.5 text-lg font-black tracking-tight text-white">
                    <span className="h-5 w-1 rounded-full bg-gradient-to-b from-emerald-300 to-teal-500 shadow-[0_0_10px_rgba(52,211,153,0.85)]" />
                    <Clock className="h-4 w-4 text-emerald-400" />
                    Tiếp tục xem
                  </h2>
                  <button
                    type="button"
                    onClick={() => setLibraryOpen(true)}
                    className="rounded-xl bg-white/[0.05] px-3 py-1 text-xs font-bold text-zinc-300 transition hover:bg-emerald-400/15 hover:text-emerald-300"
                  >
                    Xem tất cả →
                  </button>
                </div>

                <div className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2">
                  {history.slice(0, 10).map((item) => {
                    const pct =
                      item.duration > 0
                        ? Math.min(100, Math.max(2, Math.round((item.currentTime / item.duration) * 100)))
                        : 5
                    return (
                      <div
                        key={`${item.providerId}-${item.slug}`}
                        className="group relative w-64 shrink-0 snap-start"
                      >
                        <button
                          type="button"
                          onClick={() => openWatchByIds(item.providerId, item.slug)}
                          className="block w-full text-left active:scale-[0.98]"
                        >
                          <div className="card-sheen relative aspect-video w-full overflow-hidden rounded-2xl bg-[#11161a] ring-1 ring-white/[0.08] transition-all duration-300 group-hover:-translate-y-1.5 group-hover:shadow-[0_18px_38px_-10px_rgba(16,185,129,0.3)] group-hover:ring-emerald-400/60">
                            <img
                              src={item.thumbUrl || item.posterUrl}
                              alt={item.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition duration-500 group-hover:scale-108"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                              <span className="flex h-10 w-10 scale-75 items-center justify-center rounded-full bg-emerald-400 text-[#06140f] shadow-[0_0_24px_rgba(52,211,153,0.7)] transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-100">
                                <Play className="h-4 w-4 translate-x-0.5 fill-[#06140f]" />
                              </span>
                            </div>
                            <div className="absolute inset-x-3 bottom-2.5 h-1.5 overflow-hidden rounded-full bg-white/20 backdrop-blur-sm">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 shadow-[0_0_10px_rgba(52,211,153,0.9)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                          <div className="mt-2.5 px-0.5">
                            <p className="truncate text-xs font-extrabold text-zinc-100 transition-colors group-hover:text-emerald-300">
                              {item.name}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                              {item.episodeName}
                              {item.serverName ? ` · ${item.serverName}` : ''} · {pct}%
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHistory(removeWatchProgress(item.slug, item.providerId))}
                          title="Xóa"
                          className="absolute top-2 right-2 z-20 rounded-full bg-black/75 p-1 text-zinc-300 opacity-0 backdrop-blur-md transition hover:bg-rose-500 hover:text-white group-hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {/* Main Catalog Section */}
            <section className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="inline-flex items-center gap-2.5 text-xl font-black tracking-tight text-white sm:text-2xl">
                    <span className="h-6 w-1 rounded-full bg-gradient-to-b from-emerald-300 to-teal-500 shadow-[0_0_12px_rgba(52,211,153,0.85)]" />
                    {debouncedQuery
                      ? searchMode === 'person'
                        ? `Phim của ${personResult?.personName || debouncedQuery}`
                        : `Kết quả cho "${debouncedQuery}"`
                      : selectedGenre
                        ? genres.find((g) => g.slug === selectedGenre)?.name ?? selectedGenre
                        : category === 'moi-cap-nhat'
                          ? 'Mới cập nhật'
                          : CATEGORIES.find((c) => c.key === category)?.label}
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {debouncedQuery
                      ? searchMode === 'person'
                        ? `${personResult?.description ? `${personResult.description} · ` : ''}${movies.length} phim sẵn sàng phát`
                        : `${movies.length} phim phù hợp`
                      : `Trang ${page} / ${totalPages} · ${activeProvider.name}`}
                  </p>
                </div>

                {debouncedQuery && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl bg-white/[0.06] p-0.5">
                      <button
                        type="button"
                        onClick={() => setSearchMode('title')}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                          searchMode === 'title' ? 'bg-emerald-400 text-[#06140f]' : 'text-zinc-300'
                        }`}
                      >
                        <Film className="h-3.5 w-3.5" />
                        Tên phim
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchMode('person')}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                          searchMode === 'person' ? 'bg-emerald-400 text-[#06140f]' : 'text-zinc-300'
                        }`}
                      >
                        <Users className="h-3.5 w-3.5" />
                        Diễn viên / Đạo diễn
                      </button>
                    </div>

                    {searchMode === 'title' && (
                      <button
                        type="button"
                        onClick={() => setSearchAllSources((v) => !v)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                          searchAllSources
                            ? 'bg-white/15 text-white'
                            : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        {searchAllSources ? 'Tất cả nguồn' : activeProvider.name}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('')
                        setDebouncedQuery('')
                        setSearchMode('title')
                      }}
                      className="rounded-xl bg-white/[0.07] p-2 text-zinc-300 hover:bg-white/15 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Clean Genre Pills */}
              {!debouncedQuery && (
                <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGenre('')
                      setPage(1)
                    }}
                    className={`shrink-0 rounded-xl px-4 py-1.5 text-xs font-bold transition ${
                      !selectedGenre
                        ? 'bg-emerald-400 text-[#06140f]'
                        : 'bg-white/[0.05] text-zinc-300 hover:bg-white/12 hover:text-white'
                    }`}
                  >
                    Tất cả
                  </button>
                  {genres.slice(0, 16).map((g) => (
                    <button
                      key={g.slug}
                      type="button"
                      onClick={() => {
                        setSelectedGenre(g.slug === selectedGenre ? '' : g.slug)
                        setPage(1)
                      }}
                      className={`shrink-0 rounded-xl px-4 py-1.5 text-xs font-bold transition ${
                        selectedGenre === g.slug
                          ? 'bg-emerald-400 text-[#06140f]'
                          : 'bg-white/[0.05] text-zinc-300 hover:bg-white/12 hover:text-white'
                      }`}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Movie Poster Grid */}
              {loading ? (
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {Array.from({ length: 18 }).map((_, idx) => (
                    <div key={idx} className="space-y-2.5">
                      <div className="aspect-[2/3] w-full rounded-xl skeleton-shimmer" />
                      <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
                      <div className="h-3 w-1/2 rounded skeleton-shimmer" />
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="flex flex-col items-center justify-center gap-4 rounded-2xl bg-white/[0.03] px-4 py-20 text-center">
                  <Wifi className="h-7 w-7 text-emerald-400" />
                  <p className="text-sm text-zinc-300">{error}</p>
                  <button
                    type="button"
                    onClick={() => setSourceDrawerOpen(true)}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-5 py-2.5 text-xs font-extrabold text-[#06140f]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Đổi nguồn API phim
                  </button>
                </div>
              ) : movies.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.03] py-20 text-center text-sm text-zinc-400">
                  {searchMode === 'person'
                    ? `Không tìm thấy phim khả dụng của "${debouncedQuery}" trên kho nguồn hiện tại.`
                    : 'Không tìm thấy phim phù hợp.'}
                </div>
              ) : (
                <div
                  key={`${category}-${selectedGenre}-${page}-${debouncedQuery}`}
                  className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                >
                  {movies.map((movie, idx) => (
                    <MovieCard
                      key={`${movie.providerId}-${movie.slug}`}
                      movie={movie}
                      index={idx}
                      showProviderBadge={Boolean(debouncedQuery && searchMode === 'title' && searchAllSources)}
                      onSelect={openMovie}
                    />
                  ))}
                </div>
              )}

              {/* Pagination */}
              {!loading && movies.length > 0 && totalPages > 1 && (
                <div className="flex items-center justify-center gap-3 pt-6">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1))
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    className="inline-flex h-10 items-center gap-1 rounded-xl bg-white/[0.07] px-5 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Trước
                  </button>

                  <span className="px-3 text-xs font-bold tabular-nums text-zinc-500">
                    <span className="text-emerald-400">{page}</span> / {totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(totalPages, p + 1))
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    className="inline-flex h-10 items-center gap-1 rounded-xl bg-white/[0.07] px-5 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-30"
                  >
                    Sau
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </section>
          </main>
        </div>
      )}

      {/* Minimalist Cinema Footer (with clearance for left rail & mobile thumb dock) */}
      <footer className="border-t border-white/[0.06] bg-[#040609] pb-24 lg:pb-0">
        <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-6 px-4 py-10 sm:flex-row sm:items-center sm:px-8 lg:pr-10 lg:pl-24">
          <div className="space-y-2">
            <BrandLogo />
            <p className="max-w-md text-xs leading-relaxed text-zinc-500">
              Trình duyệt phim tối giản, tự động dò tìm & chuyển nhanh giữa {totalActiveSources}{' '}
              nguồn phát tốc độ cao. Mọi dữ liệu phim được tổng hợp trực tiếp từ API công khai.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-zinc-400">
            {CATEGORIES.map((cat) => (
              <button
                key={`ft-${cat.key}`}
                type="button"
                onClick={() => {
                  setCategory(cat.key)
                  setSelectedGenre('')
                  setSearchInput('')
                  setDebouncedQuery('')
                  setPage(1)
                  if (watchRoute) goHome()
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                className="transition hover:text-emerald-300"
              >
                {cat.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/15"
            >
              Lên đầu trang ↑
            </button>
          </div>
        </div>
      </footer>

      {/* FLOATING GLASSMORPHIC MOBILE THUMB DOCK */}
      <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.55rem+env(safe-area-inset-bottom))] lg:hidden">
        <div className="pointer-events-auto mx-auto grid h-15 max-w-md grid-cols-4 items-center rounded-2xl border border-emerald-400/20 bg-[#0b0f16]/94 px-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.85)] backdrop-blur-md">
          <button
            type="button"
            onClick={() => {
              setSearchInput('')
              setDebouncedQuery('')
              setSearchMode('title')
              setSelectedGenre('')
              setCategory('moi-cap-nhat')
              setPage(1)
              goHome()
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-extrabold transition-all duration-300 active:scale-90 ${
              !watchRoute && !debouncedQuery && !libraryOpen && !sourceDrawerOpen
                ? 'bg-emerald-400/15 text-emerald-300 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]'
                : 'text-zinc-400'
            }`}
          >
            <Compass
              className={`h-5 w-5 transition-transform duration-300 ${
                !watchRoute && !debouncedQuery && !libraryOpen && !sourceDrawerOpen
                  ? 'scale-110'
                  : ''
              }`}
            />
            <span>Khám phá</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen(true)
              window.setTimeout(() => searchInputRef.current?.focus(), 30)
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-extrabold transition-all duration-300 active:scale-90 ${
              searchOpen || debouncedQuery
                ? 'bg-emerald-400/15 text-emerald-300 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]'
                : 'text-zinc-400'
            }`}
          >
            <Search
              className={`h-5 w-5 transition-transform duration-300 ${
                searchOpen || debouncedQuery ? 'scale-110' : ''
              }`}
            />
            <span>Tìm kiếm</span>
          </button>

          <button
            type="button"
            onClick={() => {
              refreshLibrary()
              setLibraryOpen(true)
            }}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-extrabold transition-all duration-300 active:scale-90 ${
              libraryOpen
                ? 'bg-emerald-400/15 text-emerald-300 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]'
                : 'text-zinc-400'
            }`}
          >
            <span className="relative">
              <Bookmark
                className={`h-5 w-5 transition-transform duration-300 ${
                  libraryOpen ? 'scale-110' : ''
                }`}
              />
              {libraryCount > 0 && (
                <span className="absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 px-1 text-[9px] font-extrabold text-[#06140f] shadow-[0_0_10px_rgba(52,211,153,0.7)]">
                  {libraryCount}
                </span>
              )}
            </span>
            <span>Tủ phim</span>
          </button>

          <button
            type="button"
            onClick={() => setSourceDrawerOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10.5px] font-extrabold transition-all duration-300 active:scale-90 ${
              sourceDrawerOpen
                ? 'bg-emerald-400/15 text-emerald-300 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]'
                : 'text-zinc-400'
            }`}
          >
            <span className="relative">
              <Radio
                className={`h-5 w-5 transition-transform duration-300 ${
                  sourceDrawerOpen ? 'scale-110' : ''
                }`}
              />
              <span
                className={`absolute -top-0.5 -right-1 h-2 w-2 rounded-full ${
                  activeHealth?.status === 'online'
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]'
                    : activeHealth?.status === 'offline'
                      ? 'bg-rose-500'
                      : 'bg-emerald-300 animate-pulse'
                }`}
              />
            </span>
            <span>{totalActiveSources} nguồn</span>
          </button>
        </div>
      </nav>

      {/* Search Spotlight Modal */}
      {searchOpen && (
        <div
          onClick={() => setSearchOpen(false)}
          className="backdrop-enter fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[14vh] backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-enter w-full max-w-xl rounded-3xl border border-emerald-400/20 bg-[#10141c]/95 p-6 text-zinc-100 shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_40px_rgba(16,185,129,0.12)] backdrop-blur-2xl"
          >
            <div className="mb-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSearchMode('title')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold transition ${
                  searchMode === 'title'
                    ? 'bg-emerald-400 text-[#06140f]'
                    : 'bg-white/[0.06] text-zinc-300 hover:bg-white/12'
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                Tìm theo Tên phim
              </button>
              <button
                type="button"
                onClick={() => setSearchMode('person')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold transition ${
                  searchMode === 'person'
                    ? 'bg-emerald-400 text-[#06140f]'
                    : 'bg-white/[0.06] text-zinc-300 hover:bg-white/12'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Tìm theo Diễn viên / Đạo diễn
              </button>
            </div>

            <div className="flex items-center gap-3 border-b border-white/10 pb-3.5">
              <Search className="h-5 w-5 text-emerald-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value)
                  if (watchRoute) goHome()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setSearchOpen(false)
                }}
                placeholder={
                  searchMode === 'person'
                    ? 'VD: Andrew Garfield, Florence Pugh, Thành Long...'
                    : 'Nhập tên phim cần tìm...'
                }
                className="w-full bg-transparent text-lg font-bold text-white placeholder:text-zinc-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-400 hover:text-white"
              >
                ESC
              </button>
            </div>

            <div className="mt-3.5 flex items-center justify-between text-xs text-zinc-400">
              <span>
                {searchMode === 'person'
                  ? 'Tra cứu danh sách phim của nghệ sĩ & khớp kho phát'
                  : 'Tìm đồng thời trên tất cả kho API phim'}
              </span>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="shrink-0 font-bold text-emerald-400 hover:text-emerald-300"
              >
                Xem kết quả ↵
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Library Drawer */}
      <LibraryDrawer
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        history={history}
        favorites={favorites}
        onWatch={openWatchByIds}
        onRemoveHistory={(slug, pid) => setHistory(removeWatchProgress(slug, pid))}
        onClearHistory={() => {
          clearWatchHistory()
          setHistory([])
        }}
        onRemoveFavorite={(fav) => {
          const { favorites: next } = toggleFavoriteMovie({
            ...fav,
            time: '',
          })
          setFavorites(next)
        }}
      />

      {/* Source Drawer */}
      <SourceDrawer
        open={sourceDrawerOpen}
        onClose={() => setSourceDrawerOpen(false)}
        providers={providers}
        activeProviderId={activeProvider.id}
        healthMap={healthMap}
        isProbing={isProbing}
        disabledEmbedIds={disabledEmbedIds}
        zeroAdOnly={zeroAdOnly}
        onToggleZeroAdOnly={handleToggleZeroAdOnly}
        onToggleEmbedSource={handleToggleEmbedSource}
        onSelectProvider={handleSelectProvider}
        onAutoSelectFastest={handleAutoSelectFastest}
        onReprobe={() => runHealthProbe(false)}
        onAddCustomProvider={handleAddCustomProvider}
        onRemoveCustomProvider={handleRemoveCustomProvider}
      />
    </div>
  )
}
