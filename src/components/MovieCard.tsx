import { Play, Star } from 'lucide-react'
import { memo, useState } from 'react'
import { getProviderById, prefetchMovieDetail } from '../services/apiEngine'
import type { MovieSummary } from '../types/movie'

interface MovieCardProps {
  movie: MovieSummary
  showProviderBadge?: boolean
  onSelect: (movie: MovieSummary) => void
}

export const MovieCard = memo(function MovieCard({
  movie,
  showProviderBadge = false,
  onSelect,
}: MovieCardProps) {
  const [imgLoaded, setImgLoaded] = useState(false)
  const [imgError, setImgError] = useState(false)

  const handlePrefetch = () => {
    const provider = getProviderById(movie.providerId)
    prefetchMovieDetail(provider, movie.slug)
  }

  const badge =
    movie.episodeCurrent && movie.episodeCurrent !== 'Full'
      ? movie.episodeCurrent
      : movie.quality

  return (
    <button
      type="button"
      onClick={() => onSelect(movie)}
      onMouseEnter={handlePrefetch}
      onFocus={handlePrefetch}
      className="group flex flex-col text-left focus:outline-none"
    >
      {/* Crisp Cinema Poster */}
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#151720] shadow-[0_10px_28px_-10px_rgba(0,0,0,0.8)] ring-1 ring-white/[0.06] transition-all duration-300 ease-out group-hover:-translate-y-1.5 group-hover:shadow-[0_24px_48px_-12px_rgba(0,0,0,0.95)] group-hover:ring-amber-400/50">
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

        {/* Hover Dim & Play */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity duration-250 group-hover:opacity-100">
          <span className="flex h-12 w-12 scale-85 items-center justify-center rounded-full bg-amber-400 text-[#0b0c10] shadow-[0_0_28px_rgba(251,191,36,0.55)] transition-transform duration-250 group-hover:scale-100">
            <Play className="h-5 w-5 translate-x-0.5 fill-[#0b0c10]" />
          </span>
        </div>

        {/* Single clean corner pill */}
        {badge && (
          <span className="absolute top-2 left-2 rounded-md bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-zinc-100 backdrop-blur-md">
            {badge}
          </span>
        )}

        {showProviderBadge ? (
          <span className="absolute top-2 right-2 rounded-md bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-[#0b0c10]">
            {getProviderById(movie.providerId).name}
          </span>
        ) : movie.tmdbScore ? (
          <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 opacity-0 backdrop-blur-md transition-opacity duration-200 group-hover:opacity-100">
            <Star className="h-2.5 w-2.5 fill-amber-300" />
            {movie.tmdbScore.toFixed(1)}
          </span>
        ) : null}
      </div>

      {/* Clean Title & Year */}
      <div className="mt-2.5 space-y-0.5 px-0.5">
        <h3 className="line-clamp-1 text-[13.5px] font-semibold text-zinc-100 transition-colors group-hover:text-amber-300">
          {movie.name}
        </h3>
        <p className="line-clamp-1 text-[11.5px] text-zinc-500">
          {[movie.year, movie.originName].filter(Boolean).join(' · ')}
        </p>
      </div>
    </button>
  )
})
