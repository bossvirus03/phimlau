const STORAGE_KEY = 'omnimovive:low-bandwidth:v1'

export type LowBandwidthPref = 'auto' | 'on' | 'off'

interface NetworkInformationLike extends EventTarget {
  effectiveType?: string
  downlink?: number
  saveData?: boolean
}

function getConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike
    mozConnection?: NetworkInformationLike
    webkitConnection?: NetworkInformationLike
  }
  return nav.connection || nav.mozConnection || nav.webkitConnection
}

export function getLowBandwidthPref(): LowBandwidthPref {
  try {
    const val = localStorage.getItem(STORAGE_KEY)
    if (val === 'on' || val === 'off' || val === 'auto') return val
  } catch {
    // Ignore
  }
  return 'auto'
}

export function saveLowBandwidthPref(pref: LowBandwidthPref): void {
  try {
    localStorage.setItem(STORAGE_KEY, pref)
  } catch {
    // Ignore
  }
}

export function detectWeakConnection(): boolean {
  const conn = getConnection()
  if (!conn) return false
  if (conn.saveData) return true
  if (conn.effectiveType && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) {
    return true
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 2.2) {
    return true
  }
  return false
}

export function isLowBandwidthActive(pref: LowBandwidthPref = getLowBandwidthPref()): boolean {
  if (pref === 'on') return true
  if (pref === 'off') return false
  return detectWeakConnection()
}

export function getNetworkLabel(): string | null {
  const conn = getConnection()
  if (!conn) return null
  if (conn.saveData) return 'Tiết kiệm dữ liệu'
  if (conn.effectiveType) return conn.effectiveType.toUpperCase()
  return null
}

export function subscribeNetworkChange(callback: () => void): () => void {
  const conn = getConnection()
  if (!conn || typeof conn.addEventListener !== 'function') return () => {}
  conn.addEventListener('change', callback)
  return () => conn.removeEventListener('change', callback)
}
