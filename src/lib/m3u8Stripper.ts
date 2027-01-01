export const AD_URL_PATTERNS = [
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
    // Fallback
  }
  const parts = trimmed.split('/')
  if (parts.length <= 1) {
    return trimmed.replace(/\d+.*$/, '')
  }
  return parts.slice(0, -1).join('/')
}

export function matchesAdPattern(url: string): boolean {
  return AD_URL_PATTERNS.some((re) => re.test(url))
}

/**
 * Strips injected ad segments from an HLS media playlist (.m3u8).
 * Pure function — runs identically on Next.js server routes and in the browser.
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
    const filteredSegs = block.segments.filter((seg) => {
      if (matchesAdPattern(seg.urlLine)) {
        removedSegments += 1
        return false
      }
      return true
    })

    if (filteredSegs.length === 0) continue

    const blockDuration = filteredSegs.reduce((sum, s) => sum + s.duration, 0)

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

export function isSafePublicUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return null
    }
    return u
  } catch {
    return null
  }
}
