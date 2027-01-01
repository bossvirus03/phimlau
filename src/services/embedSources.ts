import type { EpisodeItem, EpisodeServer, MovieDetail } from '../types/movie'

export interface EmbedSourceConfig {
  id: string
  name: string
  badge: string
  description: string
  buildUrl: (params: {
    tmdbId?: string
    imdbId?: string
    isTv: boolean
    season: number
    episode: number
  }) => string | null
}

export const EXTERNAL_EMBED_SOURCES: EmbedSourceConfig[] = [
  {
    id: 'vidfast',
    name: 'VidFast',
    badge: 'HD/4K · Đề xuất',
    description:
      'Trình phát HD/4K mặc định, giao diện Emerald & phụ đề Việt (bật AdGuard DNS để chặn QC)',
    buildUrl: ({ tmdbId, imdbId, isTv, season, episode }) => {
      const id = tmdbId || imdbId
      if (!id) return null
      return isTv
        ? `https://player.vidfast.vc/tv/${id}/${season}/${episode}?autoPlay=true&theme=34d399&sub=vi&nextButton=true&autoNext=true&fullscreenBehavior=external`
        : `https://player.vidfast.vc/movie/${id}?autoPlay=true&theme=34d399&sub=vi&fullscreenBehavior=external`
    },
  },
  {
    id: 'vidlink',
    name: 'VidLink',
    badge: 'HD/4K',
    description: 'Trình phát HD/4K hiện đại, mặc định phụ đề Việt & giao diện xanh ngọc',
    buildUrl: ({ tmdbId, isTv, season, episode }) => {
      if (!tmdbId) return null
      return isTv
        ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?autoplay=true&primaryColor=34d399&secondaryColor=10b981&sub=vi`
        : `https://vidlink.pro/movie/${tmdbId}?autoplay=true&primaryColor=34d399&secondaryColor=10b981&sub=vi`
    },
  },
  {
    id: 'vidsrcto',
    name: 'VidSrc.to',
    badge: 'Multi-Server',
    description: 'Kho phim quốc tế lớn, mặc định phụ đề Việt, nhiều server dự phòng',
    buildUrl: ({ tmdbId, imdbId, isTv, season, episode }) => {
      const id = tmdbId || imdbId
      if (!id) return null
      return isTv
        ? `https://vidsrc.to/embed/tv/${id}/${season}/${episode}?ds_lang=vi`
        : `https://vidsrc.to/embed/movie/${id}?ds_lang=vi`
    },
  },
]

function extractEpisodeNumber(ep: EpisodeItem, fallbackIndex: number): number {
  const fromName = ep.name.match(/\d+/)
  if (fromName) {
    const n = parseInt(fromName[0], 10)
    if (n > 0) return n
  }
  const fromSlug = ep.slug.match(/\d+/)
  if (fromSlug) {
    const n = parseInt(fromSlug[0], 10)
    if (n > 0) return n
  }
  return fallbackIndex + 1
}

export function buildExternalServers(
  movie: MovieDetail,
  disabledIds: string[] = [],
): EpisodeServer[] {
  if (!movie.tmdbId && !movie.imdbId) return []

  const baseEpisodes = movie.episodes[0]?.items ?? []
  const isTv =
    movie.tmdbType === 'tv' ||
    movie.type === 'series' ||
    baseEpisodes.length > 1
  const season = movie.tmdbSeason && movie.tmdbSeason > 0 ? movie.tmdbSeason : 1

  const templateEpisodes: EpisodeItem[] =
    baseEpisodes.length > 0
      ? baseEpisodes
      : [{ name: 'Full', slug: 'full' }]

  const servers: EpisodeServer[] = []

  for (const src of EXTERNAL_EMBED_SOURCES) {
    if (disabledIds.includes(src.id)) continue

    const items: EpisodeItem[] = []
    for (let i = 0; i < templateEpisodes.length; i += 1) {
      const tpl = templateEpisodes[i]
      const epNum = extractEpisodeNumber(tpl, i)
      const embedUrl = src.buildUrl({
        tmdbId: movie.tmdbId,
        imdbId: movie.imdbId,
        isTv,
        season,
        episode: epNum,
      })
      if (embedUrl) {
        items.push({
          name: tpl.name,
          slug: tpl.slug,
          embedUrl,
        })
      }
    }

    if (items.length > 0) {
      servers.push({
        serverName: `${src.name} (${src.badge})`,
        isExternal: true,
        items,
      })
    }
  }

  return servers
}
