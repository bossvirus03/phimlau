import { NextRequest, NextResponse } from 'next/server'
import { isSafePublicUrl, stripAdsFromM3u8 } from '@/lib/m3u8Stripper'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function resolveUri(line: string, baseUrl: string): string {
  try {
    return new URL(line, baseUrl).toString()
  } catch {
    return line
  }
}

function rewritePlaylistUrls(manifest: string, baseUrl: string): string {
  const lines = manifest.split(/\r?\n/)
  const out: string[] = []

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue

    // Rewrite URI="..." attributes inside tags like #EXT-X-KEY or #EXT-X-MEDIA
    if (line.startsWith('#')) {
      const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
        const abs = resolveUri(uri, baseUrl)
        if (/\.m3u8(\?|$)/i.test(abs)) {
          return `URI="/api/m3u8?url=${encodeURIComponent(abs)}"`
        }
        return `URI="${abs}"`
      })
      out.push(rewrittenTag)
      continue
    }

    const abs = resolveUri(line, baseUrl)
    // Route nested variant .m3u8 playlists back through our server-side ad-stripper
    if (/\.m3u8(\?|$)/i.test(abs)) {
      out.push(`/api/m3u8?url=${encodeURIComponent(abs)}`)
    } else {
      out.push(abs)
    }
  }

  return out.join('\n')
}

export async function GET(request: NextRequest) {
  const target = request.nextUrl.searchParams.get('url')
  if (!target) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })
  }

  const parsed = isSafePublicUrl(target)
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid or blocked URL' }, { status: 400 })
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, text/plain, */*',
        Referer: `${parsed.origin}/`,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    })

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Upstream HTTP ${upstream.status}` },
        { status: upstream.status },
      )
    }

    const finalUrl = upstream.url || parsed.toString()
    const rawText = await upstream.text()
    const { cleaned, removedSegments } = stripAdsFromM3u8(rawText)
    const rewritten = rewritePlaylistUrls(cleaned, finalUrl)

    return new NextResponse(rewritten, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'public, max-age=120, s-maxage=300',
        'Access-Control-Allow-Origin': '*',
        'X-Omni-Ads-Blocked': String(removedSegments),
      },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch m3u8'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
