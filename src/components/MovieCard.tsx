import { Play, Star } from 'lucide-react'
import { memo, useState } from 'react'
import { useInViewReveal } from '../hooks/useScrollMotion'
import { getProviderById, prefetchMovieDetail } from '../services/apiEngine'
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
    const provider = getProviderById(movie.providerId)
    prefetchMovieDetail(provider, movie.slug)
  }

  const partCount = movie.parts && movie.parts.length > 1 ? movie.parts.length : 0
  const badge = partCount
    ? `${partCount} phần`
    : movie.episodeCurrent && movie.episodeCurrent !== 'Full'
      ? movie.episodeCurrent
      : movie.quality

  // Subtle column stagger delay (max 240ms) when cards scroll into view
  const staggerMs = (index % 6) * 45

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => onSelect(movie)}
      onMouseEnter={handlePrefetch}
      onFocus={handlePrefetch}
      style={{ transitionDelay: visible ? `${staggerMs}ms` : '0ms' }}
      className={`scroll-reveal group flex flex-col text-left focus:outline-none ${
        visible ? 'scroll-reveal-visible' : ''
      }`}
    >
      {/* Crisp Cinema Poster with Emerald Hover Aura */}
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#14191b] shadow-[0_12px_30px_-10px_rgba(0,0,0,0.85)] ring-1 ring-white/[0.07] transition-all duration-300 ease-out group-hover:-translate-y-2 group-hover:shadow-[0_24px_48px_-12px_rgba(16,185,129,0.28),0_18px_36px_rgba(0,0,0,0.9)] group-hover:ring-emerald-400/60">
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
            className={`h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.06] ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-zinc-500">
            {movie.name}
          </div>
        )}

        {/* Hover Dim & Emerald Play Button */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          <span className="flex h-12 w-12 scale-80 items-center justify-center rounded-full bg-emerald-400 text-[#06140f] shadow-[0_0_28px_rgba(52,211,153,0.65)] transition-transform duration-300 group-hover:scale-100">
            <Play className="h-5 w-5 translate-x-0.5 fill-[#06140f]" />
          </span>
        </div>

        {/* Single clean corner pill */}
        {badge && (
          <span
            className={`absolute top-2.5 left-2.5 rounded-lg px-2 py-0.5 text-[10.5px] font-bold backdrop-blur-md ${
              partCount
                ? 'bg-emerald-400 text-[#06140f]'
                : 'bg-black/70 text-zinc-100'
            }`}
          >
            {badge}
          </span>
        )}

        {showProviderBadge ? (
          <span className="absolute top-2.5 right-2.5 rounded-lg bg-emerald-400 px-1.5 py-0.5 text-[10px] font-bold text-[#06140f]">
            {getProviderById(movie.providerId).name}
          </span>
        ) : movie.tmdbScore ? (
          <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-0.5 rounded-lg bg-black/70 px-1.5 py-0.5 text-[10.5px] font-bold text-emerald-300 opacity-0 backdrop-blur-md transition-opacity duration-200 group-hover:opacity-100">
            <Star className="h-2.5 w-2.5 fill-emerald-300" />
            {movie.tmdbScore.toFixed(1)}
          </span>
        ) : null}
      </div>

      {/* Clean Rounded Title & Year */}
      <div className="mt-2.5 space-y-0.5 px-0.5">
        <h3 className="line-clamp-1 text-[14px] font-bold text-zinc-100 transition-colors group-hover:text-emerald-300">
          {movie.name}
        </h3>
        <p className="line-clamp-1 text-[12px] text-zinc-500">
          {[movie.year, movie.originName].filter(Boolean).join(' · ')}
        </p>
      </div>
    </button>
  )
})
