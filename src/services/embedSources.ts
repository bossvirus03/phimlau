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
        ? `https://player.vidfast.vc/tv/${id}/${season}/${episode}?autoPlay=true&theme=34d399&sub=vi&nextButton=true&autoNext=true`
        : `https://player.vidfast.vc/movie/${id}?autoPlay=true&theme=34d399&sub=vi`
    },
  },
  {
    id: 'vidlink',
    name: 'VidLink',
    badge: 'HD/4K · Ít QC',
    description: 'Trình phát HD/4K hiện đại, hỗ trợ Sandbox chặn mở app & popup',
    buildUrl: ({ tmdbId, isTv, season, episode }) => {
      if (!tmdbId) return null
      return isTv
        ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?autoplay=true`
        : `https://vidlink.pro/movie/${tmdbId}?autoplay=true`
    },
  },
  {
    id: 'nontongo',
    name: 'NontonGo',
    badge: 'HD · Multi-Sub',
    description: 'Nguồn phát ổn định khu vực châu Á, hỗ trợ phụ đề Việt/Anh & Sandbox',
    buildUrl: ({ tmdbId, isTv, season, episode }) => {
      if (!tmdbId) return null
      return isTv
        ? `https://www.nontongo.win/embed/tv/${tmdbId}/${season}/${episode}`
        : `https://www.nontongo.win/embed/movie/${tmdbId}`
    },
  },
  {
    id: 'vidsrcto',
    name: 'VidSrc.to',
    badge: 'Multi-Server',
    description: 'Kho phim quốc tế lớn, có nhiều server dự phòng bên trong',
    buildUrl: ({ tmdbId, imdbId, isTv, season, episode }) => {
      const id = tmdbId || imdbId
      if (!id) return null
      return isTv
        ? `https://vidsrc.to/embed/tv/${id}/${season}/${episode}`
        : `https://vidsrc.to/embed/movie/${id}`
    },
  },
  {
    id: 'vidsrcme',
    name: 'VidSrc.me',
    badge: 'Ổn định',
    description: 'Nguồn dự phòng lâu đời, hỗ trợ cả TMDB & IMDb',
    buildUrl: ({ tmdbId, imdbId, isTv, season, episode }) => {
      if (tmdbId) {
        return isTv
          ? `https://vidsrc.me/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}`
          : `https://vidsrc.me/embed/movie?tmdb=${tmdbId}`
      }
      if (imdbId) {
        return isTv
          ? `https://vidsrc.me/embed/tv?imdb=${imdbId}&season=${season}&episode=${episode}`
          : `https://vidsrc.me/embed/movie?imdb=${imdbId}`
      }
      return null
    },
  },
  {
    id: 'vidsrccc',
    name: 'VidSrc.cc',
    badge: 'HD',
    description: 'Trình phát chất lượng cao, hỗ trợ chuyển tập nhanh',
    buildUrl: ({ tmdbId, imdbId, isTv, season, episode }) => {
      const id = tmdbId || imdbId
      if (!id) return null
      return isTv
        ? `https://vidsrc.cc/v2/embed/tv/${id}/${season}/${episode}`
        : `https://vidsrc.cc/v2/embed/movie/${id}`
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
