const failedHlsHosts = new Set<string>()
const serverLoadTimes = new Map<string, number>()

function extractHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Remembers an HLS host that returned CORS/404/timeout during this session
 * so subsequent episodes/movies skip directly to the working player in 0ms.
 */
export function markHlsHostFailed(m3u8Url: string | undefined): void {
  if (!m3u8Url) return
  const host = extractHost(m3u8Url)
  if (host) failedHlsHosts.add(host)
}

export function isHlsHostKnownFailed(m3u8Url: string | undefined): boolean {
  if (!m3u8Url) return false
  const host = extractHost(m3u8Url)
  return host ? failedHlsHosts.has(host) : false
}

export function recordServerLoadTime(serverName: string, ms: number): void {
  serverLoadTimes.set(serverName, Math.max(1, Math.round(ms)))
}

export function getServerLoadTime(serverName: string): number | undefined {
  return serverLoadTimes.get(serverName)
}
