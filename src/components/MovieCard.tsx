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
      {/* Vivid High-Contrast Poster with Specular Rim & Gold/Emerald Accents */}
      <div className="card-sheen relative aspect-[2/3] w-full overflow-hidden rounded-[22px] bg-[#111824] shadow-[0_14px_34px_-10px_rgba(0,0,0,0.9)] ring-1 ring-white/12 transition-all duration-300 ease-out group-hover:-translate-y-2 group-hover:shadow-[0_24px_50px_-10px_rgba(16,185,129,0.38),0_16px_32px_rgba(0,0,0,0.92)] group-hover:ring-emerald-400/80">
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
            className={`h-full w-full object-cover saturate-[1.08] transition-transform duration-500 ease-out group-hover:scale-106 ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-zinc-500">
            {movie.name}
          </div>
        )}

        {/* Bottom Cinema Vignette */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#05070a]/90 via-[#05070a]/30 to-transparent" />

        {/* Hover Dim & Spring Emerald Play Orb */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity duration-250 group-hover:opacity-100">
          <span className="flex h-12 w-12 scale-75 items-center justify-center rounded-full bg-gradient-to-br from-emerald-300 via-emerald-400 to-teal-400 text-[#06140f] shadow-[0_0_24px_rgba(52,211,153,0.65)] transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-100">
            <Play className="h-5 w-5 translate-x-0.5 fill-[#06140f]" />
          </span>
        </div>

        {/* Top-Left Badge */}
        {badge && (
          <span
            className={`absolute top-2.5 left-2.5 z-10 rounded-xl px-2.5 py-0.5 text-[10.5px] font-extrabold ${
              partCount
                ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#06140f]'
                : 'bg-black/75 text-zinc-100 ring-1 ring-white/10'
            }`}
          >
            {badge}
          </span>
        )}

        {/* Top-Right Warm Gold Score / Provider Pill */}
        {showProviderBadge ? (
          <span className="absolute top-2.5 right-2.5 z-10 rounded-xl bg-emerald-400 px-2 py-0.5 text-[10px] font-extrabold text-[#06140f]">
            {getProviderById(movie.providerId).name}
          </span>
        ) : movie.tmdbScore ? (
          <span className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-0.5 rounded-xl bg-black/78 px-2 py-0.5 text-[10.5px] font-black text-amber-300 ring-1 ring-amber-400/40 transition-colors duration-200 group-hover:bg-amber-400 group-hover:text-[#161004]">
            <Star className="h-2.5 w-2.5 fill-current" />
            {movie.tmdbScore.toFixed(1)}
          </span>
        ) : null}

        {/* Slide-Up Quick Meta Strip on Hover */}
        {(movie.lang || movie.year) && (
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-10 flex translate-y-2 items-center justify-between text-[10px] font-bold text-zinc-200 opacity-0 transition-all duration-250 group-hover:translate-y-0 group-hover:opacity-100">
            <span className="rounded-lg bg-black/75 px-2 py-0.5">
              {movie.lang || 'Vietsub'}
            </span>
            {movie.year && (
              <span className="rounded-lg bg-emerald-400/25 px-2 py-0.5 text-emerald-200">
                {movie.year}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Title & Subtitle */}
      <div className="mt-3 space-y-0.5 px-1">
        <h3 className="line-clamp-1 text-[14px] font-extrabold text-zinc-100 transition-colors duration-200 group-hover:text-emerald-300">
          {movie.name}
        </h3>
        <p className="line-clamp-1 text-[12px] font-medium text-zinc-500">
          {[movie.year, movie.originName].filter(Boolean).join(' · ')}
        </p>
      </div>
    </button>
  )
})
