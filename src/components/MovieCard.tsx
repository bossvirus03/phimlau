'use client'

import { Play, Star } from 'lucide-react'
import { memo, useState } from 'react'
import { useInViewReveal } from '../hooks/useScrollMotion'
import { getProviderById, prefetchMovieDetail } from '../services/apiEngine'
import { isLowBandwidthActive } from '../services/networkQuality'
import type { MovieSummary } from '../types/movie'

interface MovieCardProps {
  movie: MovieSummary
  index?: number
  showProviderBadge?: boolean
  onSelect: (movie: MovieSummary) => void
}

export const MovieCard = memo(function MovieCard({
  movie,
  index = 0,
  showProviderBadge = false,
  onSelect,
}: MovieCardProps) {
  const [imgLoaded, setImgLoaded] = useState(false)
  const [imgError, setImgError] = useState(false)
  const { ref, visible } = useInViewReveal<HTMLButtonElement>()

  const handlePrefetch = () => {
    if (isLowBandwidthActive()) return
    const provider = getProviderById(movie.providerId)
    prefetchMovieDetail(provider, movie.slug)
  }

  const partCount = movie.parts && movie.parts.length > 1 ? movie.parts.length : 0
  const badge = partCount
    ? `${partCount} phần`
    : movie.episodeCurrent && movie.episodeCurrent !== 'Full'
      ? movie.episodeCurrent
      : movie.quality

  const staggerMs = (index % 6) * 35

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => onSelect(movie)}
      onMouseEnter={handlePrefetch}
      onFocus={handlePrefetch}
      style={{ transitionDelay: visible ? `${staggerMs}ms` : '0ms' }}
      className={`scroll-reveal group flex flex-col text-left active:scale-[0.97] focus:outline-none ${
        visible ? 'scroll-reveal-visible' : ''
      }`}
    >
      {/* Pure Art-First Frameless Cinema Poster */}
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#10141d] shadow-[0_12px_28px_-10px_rgba(0,0,0,0.85)] ring-1 ring-white/[0.07] transition-all duration-300 ease-out group-hover:-translate-y-1.5 group-hover:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.92),0_0_0_1px_rgba(52,211,153,0.55)] group-hover:ring-emerald-400/60">
        {!imgLoaded && !imgError && <div className="skeleton-shimmer absolute inset-0" />}

        {!imgError && movie.posterUrl ? (
          <img
            src={movie.posterUrl}
            alt={movie.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgError(true)}
            className={`h-full w-full object-cover saturate-[1.06] transition-transform duration-500 ease-out group-hover:scale-106 ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-zinc-500">
            {movie.name}
          </div>
        )}

        {/* Subtle Bottom Vignette */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />

        {/* Clean Frosted Center Play Button on Hover */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity duration-250 group-hover:opacity-100">
          <span className="flex h-12 w-12 scale-80 items-center justify-center rounded-full bg-emerald-400 text-[#05140e] shadow-[0_8px_28px_rgba(52,211,153,0.65)] transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-100">
            <Play className="h-5 w-5 translate-x-0.5 fill-[#05140e]" />
          </span>
        </div>

        {/* Minimal Top-Left Tag */}
        {badge && (
          <span
            className={`absolute top-2 left-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold tracking-wide ${
              partCount
                ? 'bg-emerald-400 text-[#05140e]'
                : 'bg-black/72 text-zinc-100 backdrop-blur-md'
            }`}
          >
            {badge}
          </span>
        )}

        {/* Minimal Top-Right Score / Provider */}
        {showProviderBadge ? (
          <span className="absolute top-2 right-2 z-10 rounded-md bg-emerald-400 px-2 py-0.5 text-[10px] font-extrabold text-[#05140e]">
            {getProviderById(movie.providerId).name}
          </span>
        ) : movie.tmdbScore ? (
          <span className="absolute top-2 right-2 z-10 inline-flex items-center gap-0.5 rounded-md bg-black/72 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300 backdrop-blur-md">
            <Star className="h-2.5 w-2.5 fill-amber-300" />
            {movie.tmdbScore.toFixed(1)}
          </span>
        ) : null}

        {/* Bottom Subtle Lang + Year on Hover */}
        {(movie.lang || movie.year) && (
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2 z-10 flex items-center justify-between text-[10px] font-bold text-zinc-200/90">
            <span className="truncate">{movie.lang || 'Vietsub'}</span>
            {movie.year && <span className="shrink-0 text-emerald-300">{movie.year}</span>}
          </div>
        )}
      </div>

      {/* Crisp Typography Below Poster */}
      <div className="mt-2.5 space-y-0.5 px-0.5">
        <h3 className="line-clamp-1 text-[13.5px] font-bold text-zinc-100 transition-colors duration-200 group-hover:text-emerald-300">
          {movie.name}
        </h3>
        <p className="line-clamp-1 text-[11.5px] font-medium text-zinc-500">
          {movie.originName || (movie.year ? `${movie.year}` : '')}
        </p>
      </div>
    </button>
  )
})
