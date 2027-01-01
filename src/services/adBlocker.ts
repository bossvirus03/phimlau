import Hls, { type HlsConfig } from 'hls.js'

const AD_URL_PATTERNS = [
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /googleadservices\.com/i,
  /popads\.net/i,
  /popcash\.net/i,
  /exoclick\.com/i,
  /propellerads/i,
  /adsterra/i,
  /monetag/i,
  /hilltopads/i,
  /trafficjunky/i,
  /juicyads/i,
  /onclick/i,
  /adjump/i,
  /quangcao/i,
  /preroll/i,
  /midroll/i,
  /postroll/i,
  /\/tvc[-_/]/i,
  /\/ads?\//i,
  /\/ad[-_]/i,
  /\/banner/i,
  /\/sponsor/i,
  /\/promo\//i,
  /(8xbet|kubet|jun88|okvip|hi88|shbet|new88|mb66|f8bet|789bet|qq88|fb88|w88|188bet|fun88|bk8|go88|sunwin|hitclub|sv388|bong88)/i,
]

interface SegmentEntry {
  headerLines: string[]
  urlLine: string
  duration: number
}

interface DiscontinuityBlock {
  segments: SegmentEntry[]
  totalDuration: number
  dominantPrefix: string
  hasKey: boolean
}

function getSegmentPrefix(urlLine: string): string {
  const trimmed = urlLine.trim()
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const u = new URL(trimmed)
      const parts = u.pathname.split('/').filter(Boolean)
      return `${u.host}/${parts.slice(0, Math.max(1, parts.length - 1)).join('/')}`
    }
  } catch {
    // Fallback to relative path prefix
  }
  const parts = trimmed.split('/')
  if (parts.length <= 1) {
    // Group by filename prefix (e.g. "seg" vs "ad_")
    return trimmed.replace(/\d+.*$/, '')
  }
  return parts.slice(0, -1).join('/')
}

function matchesAdPattern(url: string): boolean {
  return AD_URL_PATTERNS.some((re) => re.test(url))
}

/**
 * Strips injected ad segments from an HLS media playlist (.m3u8).
 * Handles both direct ad URLs and #EXT-X-DISCONTINUITY spliced ad blocks
 * commonly inserted into Vietnamese movie HLS streams.
 */
export function stripAdsFromM3u8(manifestText: string): {
  cleaned: string
  removedSegments: number
} {
  if (!manifestText.includes('#EXTINF')) {
    return { cleaned: manifestText, removedSegments: 0 }
  }

  const lines = manifestText.split(/\r?\n/)
  const preamble: string[] = []
  const trailing: string[] = []
  const blocks: DiscontinuityBlock[] = []

  let currentBlock: DiscontinuityBlock = {
    segments: [],
    totalDuration: 0,
    dominantPrefix: '',
    hasKey: false,
  }
  let pendingHeaders: string[] = []
  let inSegments = false
  let inScteAd = false

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    // Strip SCTE-35 ad cue blocks (#EXT-X-CUE-OUT ... #EXT-X-CUE-IN)
    if (line.startsWith('#EXT-X-CUE-OUT')) {
      inScteAd = true
      continue
    }
    if (line.startsWith('#EXT-X-CUE-IN')) {
      inScteAd = false
      pendingHeaders = []
      continue
    }
    if (inScteAd || line.startsWith('#EXT-X-DATERANGE')) {
      continue
    }

    if (line === '#EXT-X-ENDLIST') {
      trailing.push(line)
      continue
    }

    if (line === '#EXT-X-DISCONTINUITY') {
      if (currentBlock.segments.length > 0) {
        blocks.push(currentBlock)
        currentBlock = { segments: [], totalDuration: 0, dominantPrefix: '', hasKey: false }
      }
      pendingHeaders = []
      inSegments = true
      continue
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      if (!line.includes('METHOD=NONE')) {
        currentBlock.hasKey = true
      }
      if (!inSegments) {
        preamble.push(line)
      } else {
        pendingHeaders.push(line)
      }
      continue
    }

    if (line.startsWith('#EXTINF:')) {
      inSegments = true
      pendingHeaders.push(line)
      continue
    }

    if (line.startsWith('#')) {
      if (!inSegments) {
        preamble.push(line)
      } else {
        pendingHeaders.push(line)
      }
      continue
    }

    // Segment URI line
    const extinf = pendingHeaders.find((h) => h.startsWith('#EXTINF:'))
    const durationMatch = extinf?.match(/#EXTINF:([\d.]+)/)
    const duration = durationMatch ? parseFloat(durationMatch[1]) : 0

    currentBlock.segments.push({
      headerLines: pendingHeaders,
      urlLine: line,
      duration,
    })
    currentBlock.totalDuration += duration
    pendingHeaders = []
  }

  if (currentBlock.segments.length > 0) {
    blocks.push(currentBlock)
  }

  if (blocks.length === 0) {
    return { cleaned: manifestText, removedSegments: 0 }
  }

  // Compute dominant prefix across all segments to identify main movie content
  const prefixCounts = new Map<string, number>()
  for (const block of blocks) {
    const localCounts = new Map<string, number>()
    for (const seg of block.segments) {
      const p = getSegmentPrefix(seg.urlLine)
      prefixCounts.set(p, (prefixCounts.get(p) ?? 0) + 1)
      localCounts.set(p, (localCounts.get(p) ?? 0) + 1)
    }
    let topPrefix = ''
    let topCount = 0
    for (const [p, c] of localCounts.entries()) {
      if (c > topCount) {
        topPrefix = p
        topCount = c
      }
    }
    block.dominantPrefix = topPrefix
  }

  let mainPrefix = ''
  let maxCount = 0
  for (const [p, c] of prefixCounts.entries()) {
    if (c > maxCount) {
      mainPrefix = p
      maxCount = c
    }
  }

  const mainMovieEncrypted =
    preamble.some((l) => l.startsWith('#EXT-X-KEY:') && !l.includes('METHOD=NONE')) ||
    blocks.some((b) => b.totalDuration > 120 && b.hasKey)

  let removedSegments = 0
  const keptBlocks: DiscontinuityBlock[] = []

  for (const block of blocks) {
    // Filter out any individual segments matching explicit ad patterns
    const filteredSegs = block.segments.filter((seg) => {
      if (matchesAdPattern(seg.urlLine)) {
        removedSegments += 1
        return false
      }
      return true
    })

    if (filteredSegs.length === 0) continue

    const blockDuration = filteredSegs.reduce((sum, s) => sum + s.duration, 0)

    // Detect spliced ad discontinuity blocks:
    // Multiple blocks exist, this block is short (<= 75s), and either its URL prefix differs
    // from the main movie OR it is an unencrypted clip spliced into an encrypted movie.
    const isSplicedAdBlock =
      blocks.length > 1 &&
      blockDuration > 0 &&
      blockDuration <= 75 &&
      ((mainPrefix !== '' && block.dominantPrefix !== mainPrefix) ||
        (mainMovieEncrypted && !block.hasKey))

    if (isSplicedAdBlock) {
      removedSegments += filteredSegs.length
      continue
    }

    keptBlocks.push({
      segments: filteredSegs,
      totalDuration: blockDuration,
      dominantPrefix: block.dominantPrefix,
      hasKey: block.hasKey,
    })
  }

  if (removedSegments === 0) {
    return { cleaned: manifestText, removedSegments: 0 }
  }

  const out: string[] = [...preamble]
  keptBlocks.forEach((block, idx) => {
    if (idx > 0) {
      out.push('#EXT-X-DISCONTINUITY')
    }
    for (const seg of block.segments) {
      out.push(...seg.headerLines, seg.urlLine)
    }
  })
  out.push(...trailing)

  return { cleaned: out.join('\n'), removedSegments }
}

/**
 * Creates a custom HLS.js loader class that strips ad segments from .m3u8 playlists
 * before HLS.js parses or downloads them.
 */
export function createAdBlockHlsLoader(
  onAdsBlocked?: (count: number) => void,
): NonNullable<HlsConfig['pLoader']> {
  const BaseLoader = Hls.DefaultConfig.loader

  class AdBlockPlaylistLoader extends BaseLoader {
    override load(
      context: Parameters<InstanceType<typeof BaseLoader>['load']>[0],
      config: Parameters<InstanceType<typeof BaseLoader>['load']>[1],
      callbacks: Parameters<InstanceType<typeof BaseLoader>['load']>[2],
    ) {
      const wrappedCallbacks: typeof callbacks = {
        ...callbacks,
        onSuccess: (response, stats, ctx, networkDetails) => {
          if (
            typeof response.data === 'string' &&
            (ctx.type === 'level' ||
              ctx.type === 'manifest' ||
              response.url.includes('.m3u8'))
          ) {
            const { cleaned, removedSegments } = stripAdsFromM3u8(response.data)
            if (removedSegments > 0) {
              onAdsBlocked?.(removedSegments)
              response = { ...response, data: cleaned }
            }
          }
          callbacks.onSuccess(response, stats, ctx, networkDetails)
        },
      }
      super.load(context, config, wrappedCallbacks)
    }
  }

  return AdBlockPlaylistLoader as unknown as NonNullable<HlsConfig['pLoader']>
}

/**
 * Installs a lightweight parent-window guard that prevents third-party scripts
 * from spawning unsolicited popup tabs.
 */
export function installPopupGuard(): void {
  if (typeof window === 'undefined') return
  const w = window as Window & { __phimlauPopupGuard?: boolean }
  if (w.__phimlauPopupGuard) return
  w.__phimlauPopupGuard = true

  const nativeOpen = window.open.bind(window)
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const href = typeof url === 'string' ? url : url?.toString() ?? ''
    // Allow same-origin navigation if ever triggered intentionally; block external ad popups
    if (!href || href.startsWith(window.location.origin) || href.startsWith('#')) {
      return nativeOpen(url, target, features)
    }
    return null
  }) as typeof window.open
}
