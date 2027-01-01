import { gunzipSync } from 'node:zlib'
import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export interface SubtitleCue {
  start: number
  end: number
  text: string
}

function parseTimestamp(ts: string): number {
  const clean = ts.trim().replace(',', '.')
  const parts = clean.split(':')
  if (parts.length === 3) {
    return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2])
  }
  if (parts.length === 2) {
    return parseFloat(parts[0]) * 60 + parseFloat(parts[1])
  }
  return 0
}

function parseSrtOrVtt(raw: string): SubtitleCue[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const blocks = text.split(/\n{2,}/)
  const cues: SubtitleCue[] = []

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length < 2) continue

    const timeLineIdx = lines.findIndex((l) => l.includes('-->'))
    if (timeLineIdx < 0) continue

    const [startStr, endStrRaw] = lines[timeLineIdx].split('-->')
    const endStr = (endStrRaw ?? '').trim().split(/\s+/)[0]
    const start = parseTimestamp(startStr)
    const end = parseTimestamp(endStr)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue

    const rawBodyLines = lines
      .slice(timeLineIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').trim())
      .filter(Boolean)

    // Keep line breaks only for speaker dialogue dashes ("- ..."), otherwise join smoothly on one wide line
    const body = rawBodyLines
      .reduce((acc, line, idx) => {
        if (idx === 0) return line
        if (/^[-–—]/.test(line)) return `${acc}\n${line}`
        return `${acc} ${line}`
      }, '')
      .trim()

    if (!body) continue
    cues.push({ start, end, text: body })
  }

  return cues
}

async function fetchTextMaybeGzip(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'TemporaryUserAgent',
        Accept: '*/*',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
    })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    // Check gzip magic bytes (1f 8b)
    if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      return gunzipSync(buf).toString('utf8')
    }
    return buf.toString('utf8')
  } catch {
    return null
  }
}

interface StremioSubEntry {
  url?: string
  lang?: string
}

interface OpenSubRestEntry {
  SubDownloadLink?: string
  SubFormat?: string
}

export async function GET(request: NextRequest) {
  const imdbRaw = request.nextUrl.searchParams.get('imdbId')?.trim() || ''
  const isTv = request.nextUrl.searchParams.get('isTv') === '1'
  const season = parseInt(request.nextUrl.searchParams.get('season') || '1', 10) || 1
  const episode = parseInt(request.nextUrl.searchParams.get('episode') || '1', 10) || 1

  if (!/^tt\d+$/i.test(imdbRaw)) {
    return NextResponse.json({ vi: [], en: [] }, { status: 200 })
  }

  const imdbId = imdbRaw.toLowerCase()
  const numericImdb = imdbId.replace(/^tt/, '')

  let viUrl: string | null = null
  let enUrl: string | null = null

  // 1. Primary lookup: keyless OpenSubtitles v3 (Stremio)
  try {
    const stremioUrl = isTv
      ? `https://opensubtitles-v3.strem.io/subtitles/series/${imdbId}:${season}:${episode}.json`
      : `https://opensubtitles-v3.strem.io/subtitles/movie/${imdbId}.json`
    const res = await fetch(stremioUrl, { signal: AbortSignal.timeout(6000) })
    if (res.ok) {
      const data = (await res.json()) as { subtitles?: StremioSubEntry[] }
      const subs = data.subtitles ?? []
      viUrl = subs.find((s) => s.lang === 'vie' && s.url)?.url ?? null
      enUrl = subs.find((s) => s.lang === 'eng' && s.url)?.url ?? null
    }
  } catch {
    // Fallback below
  }

  // 2. Fallback for Vietnamese (and English if missing) via OpenSubtitles REST API
  const fallbackTasks: Promise<void>[] = []
  if (!viUrl) {
    fallbackTasks.push(
      (async () => {
        try {
          const restUrl = isTv
            ? `https://rest.opensubtitles.org/search/episode-${episode}/imdbid-${numericImdb}/season-${season}/sublanguageid-vie`
            : `https://rest.opensubtitles.org/search/imdbid-${numericImdb}/sublanguageid-vie`
          const res = await fetch(restUrl, {
            headers: { 'User-Agent': 'TemporaryUserAgent' },
            signal: AbortSignal.timeout(6000),
          })
          if (res.ok) {
            const list = (await res.json()) as OpenSubRestEntry[]
            const best = list.find((item) => item.SubDownloadLink)
            if (best?.SubDownloadLink) viUrl = best.SubDownloadLink
          }
        } catch {
          // Ignore
        }
      })(),
    )
  }

  if (!enUrl) {
    fallbackTasks.push(
      (async () => {
        try {
          const restUrl = isTv
            ? `https://rest.opensubtitles.org/search/episode-${episode}/imdbid-${numericImdb}/season-${season}/sublanguageid-eng`
            : `https://rest.opensubtitles.org/search/imdbid-${numericImdb}/sublanguageid-eng`
          const res = await fetch(restUrl, {
            headers: { 'User-Agent': 'TemporaryUserAgent' },
            signal: AbortSignal.timeout(6000),
          })
          if (res.ok) {
            const list = (await res.json()) as OpenSubRestEntry[]
            const best = list.find((item) => item.SubDownloadLink)
            if (best?.SubDownloadLink) enUrl = best.SubDownloadLink
          }
        } catch {
          // Ignore
        }
      })(),
    )
  }

  if (fallbackTasks.length > 0) {
    await Promise.all(fallbackTasks)
  }

  const [viText, enText] = await Promise.all([
    viUrl ? fetchTextMaybeGzip(viUrl) : Promise.resolve(null),
    enUrl ? fetchTextMaybeGzip(enUrl) : Promise.resolve(null),
  ])

  const vi = viText ? parseSrtOrVtt(viText) : []
  const rawEn = enText ? parseSrtOrVtt(enText) : []

  // Auto-align English subtitle track to Vietnamese track using median cue-start offset
  // so both languages appear at the exact same moment even if from different releases.
  let en = rawEn
  if (vi.length >= 10 && rawEn.length >= 10) {
    const sampleCount = Math.min(60, vi.length)
    const step = Math.max(1, Math.floor(vi.length / sampleCount))
    const deltas: number[] = []

    for (let i = 0; i < vi.length; i += step) {
      const target = vi[i].start
      // Find nearest English cue start within +-12s
      let bestDelta: number | null = null
      let bestAbs = 12
      let lo = 0
      let hi = rawEn.length - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const d = rawEn[mid].start - target
        if (Math.abs(d) < bestAbs) {
          bestAbs = Math.abs(d)
          bestDelta = d
        }
        if (d < 0) lo = mid + 1
        else hi = mid - 1
      }
      if (bestDelta !== null) deltas.push(bestDelta)
    }

    if (deltas.length >= 8) {
      deltas.sort((a, b) => a - b)
      const medianDelta = deltas[Math.floor(deltas.length / 2)]
      if (Math.abs(medianDelta) > 0.15 && Math.abs(medianDelta) <= 12) {
        en = rawEn.map((c) => ({
          start: Math.max(0, c.start - medianDelta),
          end: Math.max(0, c.end - medianDelta),
          text: c.text,
        }))
      }
    }
  }

  return NextResponse.json(
    { vi, en },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=7200',
      },
    },
  )
}
