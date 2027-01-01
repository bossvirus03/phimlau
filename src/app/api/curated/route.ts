import { NextResponse } from 'next/server'
import { groupMovieList } from '@/services/seriesGrouper'
import type { MovieSummary } from '@/types/movie'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface KkRawItem {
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
  category?: Array<{ name: string; slug: string }>
  tmdb?: {
    id?: string | number | null
    type?: string | null
    season?: number | null
    vote_average?: number
    vote_count?: number
  }
  imdb?: { id?: string | null }
}

function normalizeImg(url: string | undefined, cdn: string): string {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  return `${cdn.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`
}

function toMovieSummary(item: KkRawItem, cdn: string): MovieSummary & { _votes: number } {
  const poster = normalizeImg(item.poster_url || item.thumb_url, cdn)
  const thumb = normalizeImg(item.thumb_url || item.poster_url, cdn)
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
    providerId: 'kkphim',
    tmdbScore:
      item.tmdb?.vote_average && item.tmdb.vote_average > 0 ? item.tmdb.vote_average : undefined,
    tmdbId: item.tmdb?.id ? String(item.tmdb.id).trim() || undefined : undefined,
    tmdbType:
      item.tmdb?.type === 'tv' ? 'tv' : item.tmdb?.type === 'movie' ? 'movie' : undefined,
    tmdbSeason: item.tmdb?.season ?? undefined,
    imdbId: item.imdb?.id ? String(item.imdb.id).trim() || undefined : undefined,
    categories: item.category?.map((c) => ({ name: c.name, slug: c.slug })),
    _votes: item.tmdb?.vote_count ?? 0,
  }
}

async function fetchKkEndpoint(url: string): Promise<Array<MovieSummary & { _votes: number }>> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) })
    if (!res.ok) return []
    const json = (await res.json()) as {
      items?: KkRawItem[]
      data?: { APP_DOMAIN_CDN_IMAGE?: string; items?: KkRawItem[] }
    }
    const cdn = json.data?.APP_DOMAIN_CDN_IMAGE ?? 'https://phimimg.com'
    const items = json.data?.items ?? json.items ?? []
    return items.map((item) => toMovieSummary(item, cdn))
  } catch {
    return []
  }
}

export async function GET() {
  const currentYear = new Date().getFullYear()
  const prevYear = currentYear - 1

  // Fetch latest releases from current year, previous year, movies, and series in parallel
  const [yCur, yPrev, phimLe, phimBo] = await Promise.all([
    fetchKkEndpoint(`https://phimapi.com/v1/api/nam/${currentYear}?page=1&limit=40`),
    fetchKkEndpoint(`https://phimapi.com/v1/api/nam/${prevYear}?page=1&limit=40`),
    fetchKkEndpoint(`https://phimapi.com/v1/api/danh-sach/phim-le?page=1&limit=36`),
    fetchKkEndpoint(`https://phimapi.com/v1/api/danh-sach/phim-bo?page=1&limit=36`),
  ])

  const pool = [...yCur, ...yPrev, ...phimLe, ...phimBo]
  const bySlug = new Map<string, MovieSummary & { _votes: number }>()
  for (const m of pool) {
    if (!m.slug) continue
    const existing = bySlug.get(m.slug)
    if (!existing || m._votes > existing._votes) {
      bySlug.set(m.slug, m)
    }
  }

  const allUnique = [...bySlug.values()]

  // 1. REAL TOP 10 TRENDING: recent releases (prevYear..currentYear) ranked by real TMDB popularity (vote_count + recency)
  const trendingRaw = [...allUnique]
    .filter((m) => Number(m.year) >= prevYear && m._votes >= 8)
    .sort((a, b) => {
      const recencyA = Number(a.year) >= currentYear ? 1.35 : 1
      const recencyB = Number(b.year) >= currentYear ? 1.35 : 1
      const scoreA = a._votes * recencyA * (0.7 + (a.tmdbScore ?? 6) / 20)
      const scoreB = b._votes * recencyB * (0.7 + (b.tmdbScore ?? 6) / 20)
      return scoreB - scoreA
    })

  const trending = groupMovieList(trendingRaw).slice(0, 10)
  const trendingHeroSlugs = new Set(trending.slice(0, 5).map((m) => m.slug))

  // 2. CURATED "ĐÁNG XEM HÔM NAY" (NOT random): highest-rated modern films (year >= 2020, TMDB >= 7.0, votes >= 40)
  const mustWatchRaw = [...allUnique]
    .filter(
      (m) =>
        !trendingHeroSlugs.has(m.slug) &&
        Number(m.year) >= 2020 &&
        (m.tmdbScore ?? 0) >= 7.0 &&
        m._votes >= 40,
    )
    .sort((a, b) => {
      const bayesianA = (a.tmdbScore ?? 0) * 0.78 + Math.log10(Math.max(10, a._votes)) * 0.55
      const bayesianB = (b.tmdbScore ?? 0) * 0.78 + Math.log10(Math.max(10, b._votes)) * 0.55
      return bayesianB - bayesianA
    })

  const mustWatch = groupMovieList(mustWatchRaw).slice(0, 5)

  return NextResponse.json(
    {
      trending,
      mustWatch,
      updatedAt: Date.now(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=600, s-maxage=1800',
      },
    },
  )
}
