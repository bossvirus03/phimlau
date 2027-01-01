'use client'

import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  Globe,
  Lamp,
  Loader2,
  Play,
  Search,
  Server,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchPersonAvatars } from '../services/actorSearch'
import {
  fetchMovieDetail,
  fetchMovieList,
  getAllProviders,
  getProviderById,
  searchAcrossProviders,
  searchMovies,
} from '../services/apiEngine'
import { buildExternalServers } from '../services/embedSources'
import { getServerLoadTime } from '../services/fastSwitch'
import { updatePageMeta } from '../services/seo'
import { extractMatchingParts, groupMovieList, parseSeriesTitle } from '../services/seriesGrouper'
import {
  getMovieProgress,
  isFavoriteMovie,
  parseDurationSeconds,
  saveWatchProgress,
  toggleFavoriteMovie,
} from '../services/storage'
import type { EpisodeServer, MovieDetail, MoviePartRef, MovieSummary } from '../types/movie'
import { VideoPlayer } from './VideoPlayer'

interface WatchViewProps {
  providerId: string
  slug: string
  disabledEmbedIds: string[]
  zeroAdOnly?: boolean
  onBack: () => void
  onSwitchMovie: (providerId: string, slug: string) => void
  onSelectGenre: (genreSlug: string) => void
  onSearchPerson: (personName: string) => void
  onOpenAdShield?: () => void
  onLibraryChanged?: () => void
}

function serverIsSafeZeroPopup(server: EpisodeServer): boolean {
  return !server.isExternal
}

function orderServersVidFastFirst(
  nativeServers: EpisodeServer[],
  externalServers: EpisodeServer[],
): EpisodeServer[] {
  // Put VidFast #1 when available, followed immediately by native 0%-QC Vietnamese servers (HLS first), then other external servers
  const isVidFast = (s: EpisodeServer) => s.serverName.toLowerCase().startsWith('vidfast')
  const vidFastServers = externalServers.filter(isVidFast)
  const otherExternal = externalServers.filter((s) => !isVidFast(s))
  const hlsFirst = nativeServers.filter((s) => s.items.some((ep) => Boolean(ep.m3u8Url)))
  const otherNative = nativeServers.filter((s) => !s.items.some((ep) => Boolean(ep.m3u8Url)))
  return [...vidFastServers, ...hlsFirst, ...otherNative, ...otherExternal]
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export default function WatchView({
  providerId,
  slug,
  disabledEmbedIds,
  zeroAdOnly = false,
  onBack,
  onSwitchMovie,
  onSelectGenre,
  onSearchPerson,
  onOpenAdShield,
  onLibraryChanged,
}: WatchViewProps) {
  const [movie, setMovie] = useState<MovieDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [serverIndex, setServerIndex] = useState(0)
  const [episodeSlug, setEpisodeSlug] = useState<string>('')
  const [initialTime, setInitialTime] = useState(0)
  const [episodeFilter, setEpisodeFilter] = useState('')
  const [lightsOut, setLightsOut] = useState(false)
  const [switchBanner, setSwitchBanner] = useState<string | null>(null)
  const [triedServers, setTriedServers] = useState<number[]>([])
  const [savedFavorite, setSavedFavorite] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [relatedMovies, setRelatedMovies] = useState<MovieSummary[]>([])
  const [personAvatars, setPersonAvatars] = useState<Record<string, string>>({})
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})
  const [seriesParts, setSeriesParts] = useState<MoviePartRef[]>([])

  const [altLoading, setAltLoading] = useState(false)
  const [altResults, setAltResults] = useState<MovieSummary[] | null>(null)

  const elapsedSecondsRef = useRef<number>(0)
  const provider = useMemo(() => getProviderById(providerId), [providerId])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setAltResults(null)
    setEpisodeFilter('')
    setTriedServers([])
    setSwitchBanner(null)
    setRelatedMovies([])
    setPersonAvatars({})
    setBrokenAvatars({})
    setSeriesParts([])

    const loadDetailWithFallback = async () => {
      try {
        return await fetchMovieDetail(provider, slug)
      } catch (primaryErr) {
        const others = getAllProviders().filter((p) => p.id !== provider.id)
        for (const altProvider of others) {
          try {
            return await fetchMovieDetail(altProvider, slug)
          } catch {
            // Try next provider
          }
        }
        throw primaryErr
      }
    }

    loadDetailWithFallback()
      .then(async (detail) => {
        if (cancelled) return

        // Always cross-enrich with clean native servers from ALL other Vietnamese providers
        // (e.g. KKPhim + NguonC combined) so every movie has multiple 0%-popup servers!
        let enrichedDetail = detail
        const otherNativeProviders = getAllProviders().filter((p) => p.id !== detail.providerId)
        if (otherNativeProviders.length > 0) {
          const extraServerGroups = await Promise.all(
            otherNativeProviders.map(async (altProv) => {
              try {
                const alt = await fetchMovieDetail(altProv, detail.slug)
                return alt.episodes.map((srv) => ({
                  ...srv,
                  serverName: `${altProv.name} · ${srv.serverName}`,
                }))
              } catch {
                return [] as EpisodeServer[]
              }
            }),
          )
          const flatExtra = extraServerGroups.flat()
          if (flatExtra.length > 0) {
            enrichedDetail = {
              ...detail,
              episodes: [...detail.episodes, ...flatExtra],
            }
          }
        }

        if (cancelled) return
        setMovie(enrichedDetail)
        setSavedFavorite(isFavoriteMovie(enrichedDetail.slug, enrichedDetail.providerId))

        const external = buildExternalServers(enrichedDetail, disabledEmbedIds)
        const hasSafeNative = enrichedDetail.episodes.length > 0
        const effectiveExternal = zeroAdOnly && hasSafeNative ? [] : external
        const combined = orderServersVidFastFirst(enrichedDetail.episodes, effectiveExternal)
        const saved = getMovieProgress(enrichedDetail.slug, enrichedDetail.providerId)

        let defaultServerIdx = 0
        if (saved?.serverName) {
          const matchedSrvIdx = combined.findIndex((s) => s.serverName === saved.serverName)
          if (matchedSrvIdx >= 0) {
            defaultServerIdx = matchedSrvIdx
          } else {
            const vidFastIdx = combined.findIndex((s) =>
              s.serverName.toLowerCase().startsWith('vidfast'),
            )
            defaultServerIdx = vidFastIdx >= 0 ? vidFastIdx : 0
          }
        } else {
          const vidFastIdx = combined.findIndex((s) =>
            s.serverName.toLowerCase().startsWith('vidfast'),
          )
          defaultServerIdx = vidFastIdx >= 0 ? vidFastIdx : 0
        }

        const items = combined[defaultServerIdx]?.items ?? []
        const matchedEp = saved
          ? items.find((ep) => ep.slug === saved.episodeSlug)
          : undefined

        setServerIndex(defaultServerIdx)
        setEpisodeSlug(matchedEp?.slug ?? items[0]?.slug ?? '')
        const startSec = matchedEp && saved ? saved.currentTime : 0
        setInitialTime(startSec)
        elapsedSecondsRef.current = startSec

        const allPeople = [...detail.director, ...detail.actors.slice(0, 20)]
        if (allPeople.length > 0) {
          fetchPersonAvatars(allPeople)
            .then((avatars) => {
              if (!cancelled) setPersonAvatars(avatars)
            })
            .catch(() => {})
        }

        const firstCat = detail.categories[0]?.slug
        if (firstCat) {
          fetchMovieList(provider, 'moi-cap-nhat', 1, firstCat)
            .then((res) => {
              if (!cancelled) {
                const grouped = groupMovieList(res.items)
                const curBaseKey = parseSeriesTitle(detail.name).baseKey
                setRelatedMovies(
                  grouped
                    .filter((m) => m.slug !== detail.slug && parseSeriesTitle(m.name).baseKey !== curBaseKey)
                    .slice(0, 8),
                )
              }
            })
            .catch(() => {})
        }

        // Auto-discover all parts / seasons of this movie (Phần 1, Phần 2, ...)
        const parsedTitle = parseSeriesTitle(detail.name)
        if (parsedTitle.baseTitle.length >= 2) {
          searchMovies(provider, parsedTitle.baseTitle, 1)
            .then((res) => {
              if (!cancelled) {
                const parts = extractMatchingParts(
                  {
                    slug: detail.slug,
                    providerId: detail.providerId,
                    name: detail.name,
                    year: detail.year,
                  },
                  res.items,
                )
                if (parts.length > 1) {
                  setSeriesParts(parts)
                }
              }
            })
            .catch(() => {})
        }
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu phim')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [provider, slug, disabledEmbedIds, zeroAdOnly])

  useEffect(() => {
    if (!movie) return
    const desc =
      movie.content?.slice(0, 160) ||
      `Xem phim ${movie.name}${movie.year ? ` (${movie.year})` : ''} ${movie.quality} ${movie.lang} tốc độ cao trên Omni Movie.`
    updatePageMeta({
      title: `${movie.name}${movie.year ? ` (${movie.year})` : ''}`,
      description: desc,
      image: movie.thumbUrl || movie.posterUrl,
      type: movie.type === 'series' ? 'video.tv_show' : 'video.movie',
    })
  }, [movie])

  const allServers = useMemo<EpisodeServer[]>(() => {
    if (!movie) return []
    const external = buildExternalServers(movie, disabledEmbedIds)
    const hasSafeNative = movie.episodes.length > 0
    const effectiveExternal = zeroAdOnly && hasSafeNative ? [] : external
    return orderServersVidFastFirst(movie.episodes, effectiveExternal)
  }, [movie, disabledEmbedIds, zeroAdOnly])

  const firstZeroAdHlsIndex = useMemo(
    () => allServers.findIndex(serverIsSafeZeroPopup),
    [allServers],
  )

  const currentServer = allServers[serverIndex] ?? allServers[0]
  const episodes = useMemo(() => currentServer?.items ?? [], [currentServer])

  const currentEpisodeIndex = useMemo(
    () => Math.max(0, episodes.findIndex((ep) => ep.slug === episodeSlug)),
    [episodes, episodeSlug],
  )
  const currentEpisode = episodes[currentEpisodeIndex]
  const hasNextEpisode = currentEpisodeIndex >= 0 && currentEpisodeIndex < episodes.length - 1

  const filteredEpisodes = useMemo(() => {
    const q = episodeFilter.trim().toLowerCase()
    if (!q) return episodes
    return episodes.filter(
      (ep) => ep.name.toLowerCase().includes(q) || ep.slug.toLowerCase().includes(q),
    )
  }, [episodes, episodeFilter])

  const persistProgress = useCallback(
    (currentTime: number, duration: number) => {
      if (!movie || !currentEpisode) return
      saveWatchProgress({
        slug: movie.slug,
        providerId: movie.providerId,
        name: movie.name,
        originName: movie.originName,
        posterUrl: movie.posterUrl,
        thumbUrl: movie.thumbUrl,
        episodeSlug: currentEpisode.slug,
        episodeName: currentEpisode.name,
        serverIndex,
        serverName: currentServer?.serverName,
        currentTime,
        duration,
        updatedAt: Date.now(),
      })
      onLibraryChanged?.()
    },
    [movie, currentEpisode, serverIndex, currentServer?.serverName, onLibraryChanged],
  )

  useEffect(() => {
    if (!movie || !currentEpisode) return
    const estDuration = parseDurationSeconds(movie.time)
    persistProgress(Math.max(10, elapsedSecondsRef.current), estDuration)

    const isEmbedOnly = !currentEpisode.m3u8Url
    if (!isEmbedOnly) return

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        elapsedSecondsRef.current = Math.min(estDuration, elapsedSecondsRef.current + 15)
        persistProgress(elapsedSecondsRef.current, estDuration)
      }
    }, 15000)

    return () => window.clearInterval(timer)
  }, [movie, currentEpisode, persistProgress])

  const handleSelectEpisode = useCallback((nextSlug: string) => {
    setEpisodeSlug(nextSlug)
    setInitialTime(0)
    elapsedSecondsRef.current = 0
    setTriedServers([])
    setSwitchBanner(null)
  }, [])

  const handleNextEpisode = useCallback(() => {
    if (!hasNextEpisode) return
    const nextEp = episodes[currentEpisodeIndex + 1]
    if (nextEp) {
      setEpisodeSlug(nextEp.slug)
      setInitialTime(0)
      elapsedSecondsRef.current = 0
      setTriedServers([])
      setSwitchBanner(null)
    }
  }, [hasNextEpisode, episodes, currentEpisodeIndex])

  const switchToNextServer = useCallback(
    (reason?: string) => {
      if (allServers.length <= 1) return
      const nextTried = triedServers.includes(serverIndex)
        ? triedServers
        : [...triedServers, serverIndex]

      let nextIdx = -1
      for (let offset = 1; offset < allServers.length; offset += 1) {
        const candidate = (serverIndex + offset) % allServers.length
        if (!reason || !nextTried.includes(candidate)) {
          nextIdx = candidate
          break
        }
      }

      if (nextIdx === -1) {
        setSwitchBanner('Đã thử hết các server — bạn có thể chọn thủ công bên dưới')
        return
      }

      const targetSrv = allServers[nextIdx]
      setTriedServers(reason ? nextTried : [])
      setServerIndex(nextIdx)
      const matching = targetSrv.items.find((ep) => ep.slug === episodeSlug)
      if (!matching && targetSrv.items[0]) {
        setEpisodeSlug(targetSrv.items[0].slug)
      }

      const msg = reason
        ? `${reason} → Đã chuyển sang ${targetSrv.serverName}`
        : `Đã chuyển sang ${targetSrv.serverName}`
      setSwitchBanner(msg)
      window.setTimeout(() => {
        setSwitchBanner((prev) => (prev === msg ? null : prev))
      }, 4500)
    },
    [allServers, serverIndex, triedServers, episodeSlug],
  )

  const handleToggleFavorite = () => {
    if (!movie) return
    const { saved } = toggleFavoriteMovie(movie)
    setSavedFavorite(saved)
    onLibraryChanged?.()
  }

  const handleShare = () => {
    navigator.clipboard?.writeText(window.location.href).catch(() => {})
    setCopiedLink(true)
    window.setTimeout(() => setCopiedLink(false), 2000)
  }

  const handleFindAlternatives = async () => {
    if (!movie) return
    setAltLoading(true)
    try {
      const otherProviders = getAllProviders().filter((p) => p.id !== movie.providerId)
      const results = await searchAcrossProviders(movie.name, otherProviders)
      setAltResults(results.slice(0, 8))
    } finally {
      setAltLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="screen-transition mx-auto max-w-[1320px] space-y-6 px-4 pt-20 pb-16 sm:px-8">
        <div className="aspect-video w-full rounded-xl skeleton-shimmer" />
        <div className="h-12 w-full rounded-xl skeleton-shimmer" />
      </div>
    )
  }

  if (error || !movie) {
    return (
      <div className="screen-transition mx-auto flex max-w-xl flex-col items-center justify-center gap-5 px-4 py-36 text-center">
        <p className="text-sm text-zinc-400">{error ?? 'Không tìm thấy phim này.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-6 py-2.5 text-sm font-extrabold text-[#06140f] transition hover:bg-emerald-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Quay lại trang chủ
        </button>
      </div>
    )
  }

  const castAndCrew = [
    ...movie.director.map((name) => ({ name, role: 'Đạo diễn' })),
    ...movie.actors.map((name) => ({ name, role: 'Diễn viên' })),
  ]

  return (
    <div className="fade-only min-h-screen pt-14 pb-24 sm:pt-16 lg:pb-20">
      {lightsOut && (
        <div
          onClick={() => setLightsOut(false)}
          className="fixed inset-0 z-30 bg-black/96 transition-opacity"
        />
      )}

      {/* Full-Bleed Dark Cinema Theater Band (Edge-to-edge on mobile!) */}
      <div className="relative border-b border-white/[0.06] bg-[#06070a] py-3 sm:py-6">
        {!lightsOut && (movie.thumbUrl || movie.posterUrl) && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <img
              src={movie.thumbUrl || movie.posterUrl}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="h-full w-full scale-110 object-cover opacity-15 blur-3xl"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#06070a]/70 via-[#06070a]/85 to-[#06070a]" />
          </div>
        )}

        <div className="relative z-10 mx-auto max-w-[1360px] space-y-4 px-4 sm:px-8">
          {/* Compact Top Title + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-zinc-200 transition hover:bg-white/15 hover:text-white"
                title="Quay lại"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-base font-bold text-white sm:text-lg">
                    {movie.name}
                  </h1>
                  {currentEpisode && currentEpisode.name !== 'Full' && (
                    <span className="shrink-0 rounded-md bg-emerald-400/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                      {currentEpisode.name}
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-zinc-400">
                  {movie.originName ? `${movie.originName} · ` : ''}
                  {currentServer?.serverName}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleFavorite}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-bold transition ${
                  savedFavorite
                    ? 'bg-gradient-to-r from-emerald-300 to-teal-300 text-[#05140e]'
                    : 'bg-white/[0.07] text-zinc-200 hover:bg-white/15'
                }`}
              >
                {savedFavorite ? (
                  <BookmarkCheck className="h-3.5 w-3.5" />
                ) : (
                  <Bookmark className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{savedFavorite ? 'Đã lưu' : 'Lưu phim'}</span>
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/[0.07] px-4 text-xs font-semibold text-zinc-200 transition hover:bg-white/15"
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{copiedLink ? 'Đã chép' : 'Chia sẻ'}</span>
              </button>

              <button
                type="button"
                onClick={() => setLightsOut((v) => !v)}
                className={`relative z-40 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-bold transition ${
                  lightsOut
                    ? 'bg-gradient-to-r from-emerald-300 to-teal-300 text-[#05140e]'
                    : 'bg-white/[0.07] text-zinc-200 hover:bg-white/15'
                }`}
              >
                <Lamp className="h-3.5 w-3.5" />
                {lightsOut ? 'Bật đèn' : 'Tắt đèn'}
              </button>
            </div>
          </div>

          {switchBanner && (
            <div className="flex items-center justify-between rounded-xl bg-emerald-400/15 px-4 py-2 text-xs font-semibold text-emerald-200">
              <span>⚡ {switchBanner}</span>
              <button
                type="button"
                onClick={() => setSwitchBanner(null)}
                className="ml-3 text-[11px] hover:underline"
              >
                Đóng
              </button>
            </div>
          )}

          {/* Video Player (Edge-to-edge on mobile for maximum screen size) */}
          <div className={`-mx-4 sm:mx-0 ${lightsOut ? 'relative z-40' : ''}`}>
            {currentEpisode ? (
              <VideoPlayer
                episode={currentEpisode}
                movieTitle={movie.name}
                imdbId={movie.imdbId}
                isTv={movie.tmdbType === 'tv' || movie.type === 'series' || episodes.length > 1}
                season={movie.tmdbSeason && movie.tmdbSeason > 0 ? movie.tmdbSeason : 1}
                episodeNumber={currentEpisodeIndex + 1}
                serverName={currentServer?.serverName ?? provider.name}
                poster={movie.thumbUrl || movie.posterUrl}
                initialTime={initialTime}
                hasNextEpisode={hasNextEpisode}
                canSwitchServer={allServers.length > 1}
                hasZeroAdHlsServer={firstZeroAdHlsIndex >= 0 && firstZeroAdHlsIndex !== serverIndex}
                onManualNextServer={() => switchToNextServer()}
                onSwitchToZeroAdHls={() => {
                  if (firstZeroAdHlsIndex < 0) return
                  const targetSrv = allServers[firstZeroAdHlsIndex]
                  setServerIndex(firstZeroAdHlsIndex)
                  const matching = targetSrv.items.find((ep) => ep.slug === episodeSlug)
                  if (!matching && targetSrv.items[0]) setEpisodeSlug(targetSrv.items[0].slug)
                  setSwitchBanner(`Đã chuyển sang ${targetSrv.serverName} (HLS 0% quảng cáo)`)
                }}
                onOpenAdShield={onOpenAdShield}
                onProgress={(cur, dur) => {
                  elapsedSecondsRef.current = cur
                  persistProgress(cur, dur)
                }}
                onNextEpisode={handleNextEpisode}
              />
            ) : (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-xl bg-[#11131a] text-center">
                <p className="text-sm text-zinc-400">Nguồn hiện tại chưa có tập phát cho phim này.</p>
                <button
                  type="button"
                  onClick={handleFindAlternatives}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-5 py-2.5 text-xs font-extrabold text-[#06140f]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Tìm trên nguồn khác
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Below-Theater 2-Column Content (70% Info/Cast/Episodes · 30% Related Movies Sidebar) */}
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 gap-10 px-4 pt-8 sm:px-8 lg:grid-cols-[1fr_320px]">
        {/* Left Main Column */}
        <div className="min-w-0 space-y-8">
          {/* Clean Horizontal Server Strip */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="no-scrollbar -my-2 flex flex-1 items-center gap-2 overflow-x-auto px-0.5 py-2 sm:flex-wrap sm:overflow-visible">
                <span className="inline-flex shrink-0 items-center gap-1.5 pr-1 text-xs font-semibold text-zinc-400">
                  <Server className="h-3.5 w-3.5 text-emerald-400" />
                  Server:
                </span>
                {allServers.map((srv, idx) => {
                  const active = idx === serverIndex
                  const ms = getServerLoadTime(srv.serverName)
                  const isZeroAd = serverIsSafeZeroPopup(srv)
                  return (
                    <button
                      key={`${srv.serverName}-${idx}`}
                      type="button"
                      onClick={() => {
                        setServerIndex(idx)
                        const matching = srv.items.find((ep) => ep.slug === episodeSlug)
                        if (!matching && srv.items[0]) setEpisodeSlug(srv.items[0].slug)
                      }}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold transition-all duration-200 active:scale-95 ${
                        active
                          ? 'bg-gradient-to-r from-emerald-300 to-teal-300 text-[#05140e]'
                          : 'border border-white/[0.07] bg-white/[0.05] text-zinc-300 hover:border-emerald-400/35 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {isZeroAd ? (
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        srv.isExternal && <Globe className="h-3 w-3 opacity-60" />
                      )}
                      <span>{srv.serverName}</span>
                      {isZeroAd && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                            active
                              ? 'bg-[#06140f]/15 text-[#06140f]'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          0% QC
                        </span>
                      )}
                      {ms && <span className="text-[10px] opacity-65">{ms}ms</span>}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                onClick={handleFindAlternatives}
                disabled={altLoading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/12 hover:text-white disabled:opacity-50"
              >
                {altLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                )}
                Kho khác
              </button>
            </div>

            {altResults !== null && (
              <div className="space-y-2 rounded-xl bg-white/[0.04] p-3.5">
                <p className="text-xs font-semibold text-zinc-300">
                  {altResults.length > 0
                    ? `Tìm thấy ${altResults.length} kết quả ở kho API khác:`
                    : 'Không tìm thấy phim này ở kho khác.'}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {altResults.map((alt) => (
                    <button
                      key={`${alt.providerId}-${alt.slug}`}
                      type="button"
                      onClick={() => onSwitchMovie(alt.providerId, alt.slug)}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.05] px-3 py-2 text-left text-xs text-white transition hover:bg-white/12"
                    >
                      <span className="truncate font-medium">{alt.name}</span>
                      <span className="shrink-0 rounded bg-emerald-400/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        {getProviderById(alt.providerId).name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Multi-Part / Season Switcher (Phần 1, Phần 2, Phần 3...) */}
          {seriesParts.length > 1 && (
            <section className="space-y-3 border-t border-white/[0.06] pt-6">
              <h2 className="text-sm font-bold text-white">
                Các phần phim <span className="font-normal text-zinc-500">({seriesParts.length} phần)</span>
              </h2>
              <div className="flex flex-wrap gap-2">
                {seriesParts.map((part) => {
                  const isCurrent = part.slug === movie.slug
                  return (
                    <button
                      key={`${part.providerId}-${part.slug}`}
                      type="button"
                      onClick={() => {
                        if (!isCurrent) onSwitchMovie(part.providerId, part.slug)
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                        isCurrent
                          ? 'bg-emerald-400 text-[#06140f] shadow-sm'
                          : 'bg-white/[0.06] text-zinc-200 hover:bg-white/14 hover:text-white'
                      }`}
                    >
                      <span>{part.label}</span>
                      {part.year && (
                        <span className="text-[11px] opacity-70">({part.year})</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* Episodes Grid */}
          {episodes.length > 1 && (
            <section className="space-y-3 border-t border-white/[0.06] pt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">
                  Danh sách tập <span className="font-normal text-zinc-500">({episodes.length})</span>
                </h2>
                {episodes.length > 24 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={episodeFilter}
                      onChange={(e) => setEpisodeFilter(e.target.value)}
                      placeholder="Tìm tập..."
                      className="w-40 rounded-lg bg-white/[0.06] py-1.5 pr-3 pl-8 text-xs text-white placeholder:text-zinc-500 focus:bg-white/10 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="grid max-h-60 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-6 md:grid-cols-8">
                {filteredEpisodes.map((ep) => {
                  const active = ep.slug === currentEpisode?.slug
                  return (
                    <button
                      key={ep.slug}
                      type="button"
                      onClick={() => handleSelectEpisode(ep.slug)}
                      className={`min-h-[42px] truncate rounded-full px-3 py-2.5 text-center text-xs font-extrabold transition-all duration-200 active:scale-95 ${
                        active
                          ? 'bg-gradient-to-r from-emerald-300 to-teal-300 text-[#05140e] shadow-[0_6px_18px_rgba(52,211,153,0.3)]'
                          : 'border border-white/[0.06] bg-white/[0.05] text-zinc-300 hover:border-emerald-400/35 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {ep.name}
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* Movie Info */}
          <section className="grid grid-cols-1 gap-6 border-t border-white/[0.06] pt-6 sm:grid-cols-[150px_1fr]">
            <div className="hidden overflow-hidden rounded-xl bg-[#151720] ring-1 ring-white/10 sm:block">
              <img
                src={movie.posterUrl}
                alt={movie.name}
                referrerPolicy="no-referrer"
                className="aspect-[2/3] h-full w-full object-cover"
              />
            </div>

            <div className="space-y-3.5">
              <div>
                <h2 className="text-2xl font-extrabold tracking-tight text-white">{movie.name}</h2>
                {movie.originName && (
                  <p className="mt-0.5 text-sm text-zinc-400">{movie.originName}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold">
                {movie.tmdbScore && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-400/15 px-2.5 py-0.5 text-emerald-300">
                    <Star className="h-3 w-3 fill-emerald-300" />
                    {movie.tmdbScore.toFixed(1)}
                  </span>
                )}
                {movie.year && <span className="text-zinc-300">{movie.year}</span>}
                {movie.time && <span className="text-zinc-400">· {movie.time}</span>}
                {movie.quality && (
                  <span className="rounded-md bg-white/10 px-2 py-0.5 text-white">
                    {movie.quality}
                  </span>
                )}
                {movie.lang && <span className="text-zinc-300">{movie.lang}</span>}
                {movie.countries.length > 0 && (
                  <span className="text-zinc-400">
                    · {movie.countries.map((c) => c.name).join(', ')}
                  </span>
                )}
              </div>

              {movie.content && (
                <p className="text-[14px] leading-relaxed text-zinc-300/90">{movie.content}</p>
              )}

              {movie.categories.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {movie.categories.map((cat) => (
                    <button
                      key={cat.slug}
                      type="button"
                      onClick={() => onSelectGenre(cat.slug)}
                      className="rounded-full bg-white/[0.06] px-3.5 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-emerald-400 hover:text-[#05140e]"
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Cast & Crew Row (Real Headshots!) */}
          {castAndCrew.length > 0 && (
            <section className="space-y-4 border-t border-white/[0.06] pt-6">
              <div className="flex items-baseline justify-between">
                <h3 className="text-base font-bold text-white">Diễn viên & Đạo diễn</h3>
                <span className="text-xs text-zinc-500">Bấm để tìm phim khác</span>
              </div>

              <div className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2">
                {castAndCrew.slice(0, 20).map((person) => {
                  const avatarUrl = personAvatars[person.name]
                  const isBroken = brokenAvatars[person.name]
                  return (
                    <button
                      key={`${person.role}-${person.name}`}
                      type="button"
                      onClick={() => onSearchPerson(person.name)}
                      className="group flex w-22 shrink-0 flex-col items-center text-center focus:outline-none"
                    >
                      <div className="h-18 w-18 overflow-hidden rounded-full bg-[#11161c] ring-1 ring-white/12 transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-translate-y-1 group-hover:scale-110 group-hover:shadow-[0_12px_28px_rgba(52,211,153,0.35)] group-hover:ring-2 group-hover:ring-emerald-400">
                        {avatarUrl && !isBroken ? (
                          <img
                            src={avatarUrl}
                            alt={person.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenAvatars((prev) => ({ ...prev, [person.name]: true }))
                            }
                            className="h-full w-full object-cover object-top"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-xs font-extrabold text-emerald-200">
                            {getInitials(person.name)}
                          </div>
                        )}
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs font-bold leading-snug text-zinc-200 group-hover:text-emerald-300">
                        {person.name}
                      </p>
                      <p className="text-[10.5px] text-zinc-500">{person.role}</p>
                    </button>
                  )
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Sidebar: Sleek Vertical Related Movies */}
        {relatedMovies.length > 0 && (
          <aside className="space-y-4">
            <h2 className="text-base font-bold text-white">Có thể bạn sẽ thích</h2>
            <div className="space-y-3">
              {relatedMovies.map((rel) => (
                <button
                  key={`${rel.providerId}-${rel.slug}`}
                  type="button"
                  onClick={() => onSwitchMovie(rel.providerId, rel.slug)}
                  className="group flex w-full items-center gap-3.5 rounded-xl bg-white/[0.03] p-2 text-left transition hover:bg-white/[0.08]"
                >
                  <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-[#151720]">
                    <img
                      src={rel.posterUrl}
                      alt={rel.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100">
                      <Play className="h-4 w-4 fill-emerald-400 text-emerald-400" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="line-clamp-2 text-xs font-bold leading-snug text-zinc-100 group-hover:text-emerald-300">
                      {rel.name}
                    </p>
                    <p className="truncate text-[11px] text-zinc-500">
                      {[rel.year, rel.episodeCurrent || rel.quality].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
