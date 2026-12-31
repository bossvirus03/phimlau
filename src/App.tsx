import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Film,
  Layers,
  Play,
  Plus,
  Radio,
  Search,
  Sparkles,
  Star,
  Users,
  Wifi,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrandLogo } from './components/BrandLogo'
import { LibraryDrawer } from './components/LibraryDrawer'
import { MovieCard } from './components/MovieCard'
import { SourceDrawer } from './components/SourceDrawer'
import { useScrollMotion } from './hooks/useScrollMotion'
import { searchMoviesByPerson, type PersonSearchResult } from './services/actorSearch'
import { updatePageMeta } from './services/seo'
import {
  DEFAULT_GENRES,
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
  isFavoriteMovie,
  removeWatchProgress,
  saveCustomProviders,
  saveDisabledEmbedIds,
  savePreferredProviderId,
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

const CATEGORIES: Array<{ key: CategoryKey; label: string }> = [
  { key: 'moi-cap-nhat', label: 'Trang chủ' },
  { key: 'phim-le', label: 'Phim lẻ' },
  { key: 'phim-bo', label: 'Phim bộ' },
  { key: 'hoat-hinh', label: 'Hoạt hình' },
  { key: 'tv-shows', label: 'TV Shows' },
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
  const [providers, setProviders] = useState<ProviderConfig[]>(() => getAllProviders())
  const [activeProviderId, setActiveProviderId] = useState<string>(
    () => getPreferredProviderId() || getAllProviders()[0].id,
  )
  const [healthMap, setHealthMap] = useState<Record<string, ProviderHealth>>({})
  const [isProbing, setIsProbing] = useState(false)
  const [sourceDrawerOpen, setSourceDrawerOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [disabledEmbedIds, setDisabledEmbedIds] = useState<string[]>(() => getDisabledEmbedIds())
  const { scrollY, progress: scrollProgress } = useScrollMotion()
  const scrolled = scrollY > 30

  const [watchRoute, setWatchRoute] = useState<WatchRoute | null>(() =>
    parseHash(getPreferredProviderId() || getAllProviders()[0].id),
  )

  const [category, setCategory] = useState<CategoryKey>('moi-cap-nhat')
  const [selectedGenre, setSelectedGenre] = useState<string>('')
  const [genres, setGenres] = useState<GenreItem[]>(DEFAULT_GENRES)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [movies, setMovies] = useState<MovieSummary[]>([])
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

  const [history, setHistory] = useState<WatchProgress[]>(() => getWatchHistory())
  const [favorites, setFavorites] = useState<FavoriteMovie[]>(() => getFavorites())

  const refreshLibrary = useCallback(() => {
    setHistory(getWatchHistory())
    setFavorites(getFavorites())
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
  const heroMovies = useMemo(() => (showHero ? movies.slice(0, 5) : []), [showHero, movies])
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

  const heroParallaxY = Math.min(scrollY * 0.32, 220)
  const heroContentY = Math.min(scrollY * 0.16, 110)
  const heroContentOpacity = Math.max(0.15, 1 - scrollY / 560)

  return (
    <div className="emerald-aurora min-h-screen bg-[#0b0c10] text-zinc-100">
      {/* Top 60fps Emerald Scroll Progress Bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2.5px] bg-transparent">
        <div
          className="h-full origin-left bg-gradient-to-r from-emerald-500 via-emerald-300 to-teal-300 shadow-[0_0_12px_rgba(52,211,153,0.85)] transition-transform duration-75"
          style={{ transform: `scaleX(${scrollProgress})` }}
        />
      </div>

      {/* Transparent-to-Glass Cinema Header */}
      <header
        className={`fixed inset-x-0 top-0 z-40 transition-all duration-300 ${
          scrolled || watchRoute || !showHero
            ? 'border-b border-white/[0.07] bg-[#0b0c10]/88 backdrop-blur-xl'
            : 'bg-gradient-to-b from-[#0b0c10]/90 via-[#0b0c10]/40 to-transparent'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 sm:h-16 sm:px-8">
          <div className="flex items-center gap-7">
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

            <nav className="hidden items-center gap-5 lg:flex">
              {CATEGORIES.map((cat) => {
                const active =
                  !watchRoute && !debouncedQuery && !selectedGenre && category === cat.key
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
                      if (watchRoute) goHome()
                    }}
                    className={`whitespace-nowrap text-[14px] font-bold transition ${
                      active ? 'text-emerald-400' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setSearchOpen(true)
                window.setTimeout(() => searchInputRef.current?.focus(), 30)
              }}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-white/[0.08] px-3.5 text-xs font-medium text-zinc-200 backdrop-blur-md transition hover:bg-white/15 hover:text-white"
            >
              <Search className="h-3.5 w-3.5 text-emerald-400" />
              <span className="max-w-[130px] truncate">{debouncedQuery || 'Tìm phim, diễn viên...'}</span>
              <kbd className="hidden rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-400 sm:inline">
                /
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => {
                refreshLibrary()
                setLibraryOpen(true)
              }}
              className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white/[0.08] px-3 text-xs font-bold text-zinc-100 backdrop-blur-md transition hover:bg-white/15 lg:inline-flex"
            >
              <Bookmark className="h-3.5 w-3.5 text-emerald-400" />
              <span>Tủ phim</span>
              {libraryCount > 0 && (
                <span className="rounded-md bg-emerald-400 px-1.5 py-0.5 text-[10px] font-extrabold text-[#06140f]">
                  {libraryCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSourceDrawerOpen(true)}
              className="hidden h-9 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3 text-xs font-bold text-zinc-100 backdrop-blur-md transition hover:bg-white/15 lg:inline-flex"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  activeHealth?.status === 'online'
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                    : activeHealth?.status === 'offline'
                      ? 'bg-rose-500'
                      : 'bg-emerald-300 animate-pulse'
                }`}
              />
              <Radio className="h-3.5 w-3.5 text-zinc-400" />
              <span>{totalActiveSources}</span>
            </button>
          </div>
        </div>
      </header>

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
            onLibraryChanged={refreshLibrary}
          />
        </Suspense>
      ) : (
        <div key="home" className="screen-transition">
          {/* HERO BANNER: Crisp 16:9 zero-zoom banner on mobile · Full-screen 100vh parallax hero on desktop */}
          {showHero && (
            <>
              {/* Mobile Hero (< 640px): exact 16:9 framing so banner is never over-zoomed */}
              <section className="relative w-full overflow-hidden pt-14 sm:hidden">
                {featuredMovie ? (
                  <div className="relative">
                    {/* Crisp 16:9 landscape banner — 0% zoom distortion */}
                    <div className="relative aspect-video w-full overflow-hidden bg-[#0e1116]">
                      <img
                        key={`${featuredMovie.slug}-mobile`}
                        src={featuredMovie.thumbUrl || featuredMovie.posterUrl}
                        alt={featuredMovie.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover object-center"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#0b0c10] via-[#0b0c10]/60 to-transparent" />
                    </div>

                    {/* Compact Info & Controls directly below banner */}
                    <div className="relative z-10 -mt-5 space-y-3.5 px-4 pb-4">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                        {featuredMovie.tmdbScore && (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2 py-0.5 font-extrabold text-[#06140f]">
                            <Star className="h-3 w-3 fill-[#06140f]" />
                            {featuredMovie.tmdbScore.toFixed(1)}
                          </span>
                        )}
                        {featuredMovie.quality && (
                          <span className="rounded-lg bg-white/12 px-2 py-0.5 text-white">
                            {featuredMovie.quality}
                          </span>
                        )}
                        {featuredMovie.year && (
                          <span className="text-zinc-300">{featuredMovie.year}</span>
                        )}
                        {featuredMovie.lang && (
                          <span className="text-zinc-400">· {featuredMovie.lang}</span>
                        )}
                        {featuredMovie.episodeCurrent && (
                          <span className="text-emerald-300">· {featuredMovie.episodeCurrent}</span>
                        )}
                      </div>

                      <div className="space-y-0.5">
                        <h1 className="text-2xl font-black leading-tight tracking-tight text-white">
                          {featuredMovie.name}
                        </h1>
                        {featuredMovie.originName && (
                          <p className="truncate text-xs font-semibold text-zinc-400">
                            {featuredMovie.originName}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => openMovie(featuredMovie)}
                          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-5 text-sm font-extrabold text-[#06140f] shadow-[0_8px_24px_rgba(52,211,153,0.3)] active:scale-[0.98]"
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
                          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-4 text-xs font-bold text-white active:scale-[0.98]"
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
                        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pt-1">
                          {heroMovies.map((hm, idx) => (
                            <button
                              key={hm.slug}
                              type="button"
                              onClick={() => setHeroIndex(idx)}
                              title={hm.name}
                              className={`relative h-16 w-11 shrink-0 overflow-hidden rounded-lg transition-all ${
                                idx === heroIndex
                                  ? 'ring-2 ring-emerald-400 shadow-[0_6px_18px_rgba(16,185,129,0.4)]'
                                  : 'opacity-50 ring-1 ring-white/15'
                              }`}
                            >
                              <img
                                src={hm.posterUrl}
                                alt={hm.name}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="skeleton-shimmer aspect-video w-full" />
                )}
              </section>

              {/* Desktop / Tablet Full-Screen 100vh Parallax Hero (>= 640px) */}
              <section className="relative hidden h-screen min-h-[640px] w-full overflow-hidden sm:block">
                {featuredMovie ? (
                  <>
                    <img
                      key={`${featuredMovie.slug}-desktop`}
                      src={featuredMovie.thumbUrl || featuredMovie.posterUrl}
                      alt={featuredMovie.name}
                      referrerPolicy="no-referrer"
                      style={{
                        transform: `translate3d(0, ${heroParallaxY}px, 0) scale(${1 + scrollY * 0.00018})`,
                      }}
                      className="hero-fade h-full w-full object-cover object-center will-change-transform"
                    />

                    <div className="absolute inset-0 bg-gradient-to-t from-[#0b0c10] via-[#0b0c10]/45 to-transparent" />
                    <div className="absolute inset-0 bg-gradient-to-r from-[#0b0c10]/95 via-[#0b0c10]/45 to-transparent" />

                    <div
                      style={{
                        transform: `translate3d(0, -${heroContentY}px, 0)`,
                        opacity: heroContentOpacity,
                      }}
                      className="absolute inset-x-0 bottom-0 mx-auto flex max-w-[1440px] flex-col justify-between gap-8 px-8 pb-20 will-change-transform lg:flex-row lg:items-end"
                    >
                      <div key={featuredMovie.slug} className="screen-transition max-w-2xl space-y-5">
                        <div className="flex flex-wrap items-center gap-2.5 text-xs font-bold">
                          {featuredMovie.tmdbScore && (
                            <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-400 px-2.5 py-1 font-extrabold text-[#06140f]">
                              <Star className="h-3.5 w-3.5 fill-[#06140f]" />
                              {featuredMovie.tmdbScore.toFixed(1)}
                            </span>
                          )}
                          {featuredMovie.quality && (
                            <span className="rounded-xl bg-white/15 px-2.5 py-1 text-white backdrop-blur-md">
                              {featuredMovie.quality}
                            </span>
                          )}
                          {featuredMovie.year && (
                            <span className="text-zinc-200">{featuredMovie.year}</span>
                          )}
                          {featuredMovie.lang && (
                            <span className="text-zinc-300">· {featuredMovie.lang}</span>
                          )}
                          {featuredMovie.episodeCurrent && (
                            <span className="text-emerald-300">· {featuredMovie.episodeCurrent}</span>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <h1 className="text-5xl font-black leading-[1.08] tracking-tight text-white drop-shadow-md lg:text-6xl">
                            {featuredMovie.name}
                          </h1>
                          {featuredMovie.originName && (
                            <p className="text-base font-semibold text-zinc-300/85">
                              {featuredMovie.originName}
                            </p>
                          )}
                        </div>

                        {featuredMovie.categories && featuredMovie.categories.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            {featuredMovie.categories.slice(0, 4).map((c) => (
                              <button
                                key={c.slug}
                                type="button"
                                onClick={() => {
                                  setSelectedGenre(c.slug)
                                  setPage(1)
                                }}
                                className="rounded-xl bg-white/10 px-3.5 py-1 text-xs font-semibold text-zinc-100 backdrop-blur-md transition hover:bg-emerald-400 hover:text-[#06140f]"
                              >
                                {c.name}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => openMovie(featuredMovie)}
                            onMouseEnter={() =>
                              prefetchMovieDetail(activeProvider, featuredMovie.slug)
                            }
                            className="inline-flex h-12 items-center gap-2.5 rounded-2xl bg-emerald-400 px-8 text-sm font-extrabold text-[#06140f] shadow-[0_12px_36px_rgba(52,211,153,0.4)] transition hover:scale-[1.03] hover:bg-emerald-300"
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
                            className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white/12 px-6 text-sm font-bold text-white backdrop-blur-md transition hover:bg-white/20"
                          >
                            {isFavoriteMovie(featuredMovie.slug, featuredMovie.providerId) ? (
                              <>
                                <BookmarkCheck className="h-4 w-4 text-emerald-400" />
                                Đã lưu
                              </>
                            ) : (
                              <>
                                <Plus className="h-4 w-4" />
                                Lưu phim
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Floating Mini-Poster Rail */}
                      {heroMovies.length > 1 && (
                        <div className="flex shrink-0 items-center gap-2.5">
                          {heroMovies.map((hm, idx) => (
                            <button
                              key={hm.slug}
                              type="button"
                              onClick={() => setHeroIndex(idx)}
                              title={hm.name}
                              className={`relative h-24 w-16 overflow-hidden rounded-xl transition-all duration-300 ${
                                idx === heroIndex
                                  ? 'scale-108 ring-2 ring-emerald-400 shadow-[0_10px_30px_rgba(16,185,129,0.45)]'
                                  : 'opacity-50 ring-1 ring-white/15 hover:opacity-90'
                              }`}
                            >
                              <img
                                src={hm.posterUrl}
                                alt={hm.name}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Animated Scroll-Down Cue */}
                    <button
                      type="button"
                      onClick={() => window.scrollTo({ top: window.innerHeight - 64, behavior: 'smooth' })}
                      className={`animate-float-cue absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1 text-[11px] font-bold text-zinc-200 backdrop-blur-md transition-opacity duration-300 hover:bg-emerald-400 hover:text-[#06140f] ${
                        scrollY > 80 ? 'pointer-events-none opacity-0' : 'opacity-85'
                      }`}
                    >
                      <span>Cuộn để khám phá</span>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="skeleton-shimmer h-full w-full" />
                )}
              </section>
            </>
          )}

          {/* Main Content below full-screen Hero */}
          <main
            className={`relative z-10 mx-auto max-w-[1440px] space-y-12 px-4 pb-20 sm:px-8 ${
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
                    className={`shrink-0 rounded-xl px-4 py-2 text-xs font-bold transition ${
                      active ? 'bg-emerald-400 text-[#06140f]' : 'bg-white/[0.07] text-zinc-300'
                    }`}
                  >
                    {cat.label}
                  </button>
                )
              })}
            </div>

            {/* Continue Watching Shelf */}
            {showHero && history.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="inline-flex items-center gap-2 text-lg font-extrabold text-white">
                    <Clock className="h-4 w-4 text-emerald-400" />
                    Tiếp tục xem
                  </h2>
                  <button
                    type="button"
                    onClick={() => setLibraryOpen(true)}
                    className="text-xs font-bold text-zinc-400 hover:text-emerald-300"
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
                        className="group relative w-64 shrink-0"
                      >
                        <button
                          type="button"
                          onClick={() => openWatchByIds(item.providerId, item.slug)}
                          className="block w-full text-left"
                        >
                          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-[#14191b] ring-1 ring-white/[0.07] transition duration-300 group-hover:-translate-y-1 group-hover:ring-emerald-400/50">
                            <img
                              src={item.thumbUrl || item.posterUrl}
                              alt={item.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                            <div className="absolute inset-x-3 bottom-2.5 h-1 overflow-hidden rounded-full bg-white/25">
                              <div className="h-full rounded-full bg-emerald-400" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="mt-2 px-0.5">
                            <p className="truncate text-xs font-bold text-zinc-100 group-hover:text-emerald-300">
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
                          className="absolute top-2 right-2 rounded-full bg-black/75 p-1 text-zinc-300 opacity-0 transition hover:text-white group-hover:opacity-100"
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
                  <h2 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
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

      {/* Minimalist Cinema Footer (with bottom clearance for mobile thumb bar) */}
      <footer className="border-t border-white/[0.06] bg-[#08090d] pb-20 lg:pb-0">
        <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-6 px-4 py-10 sm:flex-row sm:items-center sm:px-8">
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

      {/* MOBILE THUMB-ZONE BOTTOM TAB BAR (Effortless One-Handed Navigation) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#0b0c10]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-2xl lg:hidden">
        <div className="grid h-15 grid-cols-4 items-center px-2">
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
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10.5px] font-bold transition ${
              !watchRoute && !debouncedQuery && !libraryOpen && !sourceDrawerOpen
                ? 'text-emerald-400'
                : 'text-zinc-400'
            }`}
          >
            <Compass className="h-5 w-5" />
            <span>Khám phá</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen(true)
              window.setTimeout(() => searchInputRef.current?.focus(), 30)
            }}
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10.5px] font-bold transition ${
              searchOpen || debouncedQuery ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          >
            <Search className="h-5 w-5" />
            <span>Tìm kiếm</span>
          </button>

          <button
            type="button"
            onClick={() => {
              refreshLibrary()
              setLibraryOpen(true)
            }}
            className={`relative flex flex-col items-center justify-center gap-1 py-1 text-[10.5px] font-bold transition ${
              libraryOpen ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          >
            <span className="relative">
              <Bookmark className="h-5 w-5" />
              {libraryCount > 0 && (
                <span className="absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 text-[9px] font-extrabold text-[#06140f]">
                  {libraryCount}
                </span>
              )}
            </span>
            <span>Tủ phim</span>
          </button>

          <button
            type="button"
            onClick={() => setSourceDrawerOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-1 py-1 text-[10.5px] font-bold transition ${
              sourceDrawerOpen ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          >
            <span className="relative">
              <Radio className="h-5 w-5" />
              <span
                className={`absolute -top-0.5 -right-1 h-2 w-2 rounded-full ${
                  activeHealth?.status === 'online'
                    ? 'bg-emerald-400'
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
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[14vh] backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-enter w-full max-w-xl rounded-2xl border border-white/12 bg-[#14161e] p-6 text-zinc-100 shadow-2xl"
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
