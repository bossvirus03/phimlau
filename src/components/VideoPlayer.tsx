'use client'

import Hls from 'hls.js'
import {
  FastForward,
  Gauge,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Shield,
  ShieldOff,
  SkipForward,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createAdBlockHlsLoader } from '../services/adBlocker'
import {
  isHlsHostKnownFailed,
  markHlsHostFailed,
  recordServerLoadTime,
} from '../services/fastSwitch'
import {
  getLowBandwidthPref,
  getNetworkLabel,
  isLowBandwidthActive,
  saveLowBandwidthPref,
  subscribeNetworkChange,
  type LowBandwidthPref,
} from '../services/networkQuality'
import type { EpisodeItem } from '../types/movie'

interface VideoPlayerProps {
  episode: EpisodeItem
  serverName?: string
  poster?: string
  initialTime?: number
  hasNextEpisode: boolean
  canSwitchServer?: boolean
  hasZeroAdHlsServer?: boolean
  autoSwitchEnabled?: boolean
  onToggleAutoSwitch?: () => void
  onAutoSwitchServer?: (reason: string) => void
  onManualNextServer?: () => void
  onSwitchToZeroAdHls?: () => void
  onOpenAdShield?: () => void
  onProgress?: (currentTime: number, duration: number) => void
  onNextEpisode?: () => void
}

interface QualityLevel {
  index: number
  label: string
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

export function VideoPlayer({
  episode,
  serverName = 'Server',
  poster,
  initialTime = 0,
  hasNextEpisode,
  canSwitchServer = false,
  hasZeroAdHlsServer = false,
  autoSwitchEnabled = true,
  onToggleAutoSwitch,
  onAutoSwitchServer,
  onManualNextServer,
  onSwitchToZeroAdHls,
  onOpenAdShield,
  onProgress,
  onNextEpisode,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const hideControlsTimer = useRef<number | null>(null)
  const lastSavedRef = useRef<number>(0)
  const appliedInitialTimeRef = useRef<boolean>(false)

  const canPlayHls = Boolean(episode.m3u8Url)
  const canPlayEmbed = Boolean(episode.embedUrl)
  // Only disable sandbox on hosts that actively enforce "Please Disable Sandbox"
  // Keep strict sandbox ON by default for KKPhim, NguonC, VidLink (HD/4K), and NontonGo!
  const isAntiSandboxEmbed = Boolean(
    episode.embedUrl && /(vidfast|vidsrc)/i.test(episode.embedUrl),
  )
  const shouldStartInEmbed =
    !canPlayHls || (canPlayEmbed && isHlsHostKnownFailed(episode.m3u8Url))

  const [mode, setMode] = useState<'hls' | 'embed'>(shouldStartInEmbed ? 'embed' : 'hls')
  const [hlsAdBlock, setHlsAdBlock] = useState(true)
  const [iframeSandbox, setIframeSandbox] = useState(true)
  const [backendEmbedShield, setBackendEmbedShield] = useState(false)
  const effectiveSandbox = iframeSandbox && !isAntiSandboxEmbed
  const effectiveEmbedSrc = episode.embedUrl
    ? backendEmbedShield && !isAntiSandboxEmbed
      ? `/api/clean-embed?url=${encodeURIComponent(episode.embedUrl)}`
      : episode.embedUrl
    : undefined
  const [lowBandwidthPref, setLowBandwidthPref] = useState<LowBandwidthPref>(() =>
    getLowBandwidthPref(),
  )
  const [lowBandwidth, setLowBandwidth] = useState<boolean>(() => isLowBandwidthActive())
  const [blockedAdSegments, setBlockedAdSegments] = useState(0)
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null)
  const [embedLoading, setEmbedLoading] = useState(false)
  const embedStartTimeRef = useRef<number>(0)
  const embedWatchdogRef = useRef<number | null>(null)
  const onAutoSwitchRef = useRef(onAutoSwitchServer)
  onAutoSwitchRef.current = onAutoSwitchServer

  const clearEmbedWatchdog = useCallback(() => {
    if (embedWatchdogRef.current !== null) {
      window.clearTimeout(embedWatchdogRef.current)
      embedWatchdogRef.current = null
    }
  }, [])
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false)
  const [showControls, setShowControls] = useState(true)
  const [showSettings, setShowSettings] = useState(false)
  const [levels, setLevels] = useState<QualityLevel[]>([])
  const [currentLevel, setCurrentLevel] = useState<number>(-1)
  const [hudMessage, setHudMessage] = useState<string | null>(null)
  const [nextCountdown, setNextCountdown] = useState<number | null>(null)
  const lastTapRef = useRef<{ time: number; x: number }>({ time: 0, x: 0 })

  const flashHud = useCallback((msg: string) => {
    setHudMessage(msg)
    window.setTimeout(() => {
      setHudMessage((prev) => (prev === msg ? null : prev))
    }, 900)
  }, [])

  // Reset mode when episode or server changes (0ms skip for known-failed HLS hosts)
  useEffect(() => {
    appliedInitialTimeRef.current = false
    setFallbackNotice(null)
    setBlockedAdSegments(0)
    setNextCountdown(null)
    setCurrentTime(0)
    setDuration(0)
    setBufferedEnd(0)
    setLevels([])
    setCurrentLevel(-1)
    setShowSettings(false)
    const skipHls =
      !episode.m3u8Url || (Boolean(episode.embedUrl) && isHlsHostKnownFailed(episode.m3u8Url))
    setMode(skipHls ? 'embed' : 'hls')
    setBackendEmbedShield(false)
  }, [episode.slug, episode.m3u8Url, episode.embedUrl])

  // Sync weak-network detection when user switches WiFi / 4G / 3G or toggles preference
  useEffect(() => {
    setLowBandwidth(isLowBandwidthActive(lowBandwidthPref))
    return subscribeNetworkChange(() => {
      setLowBandwidth(isLowBandwidthActive(lowBandwidthPref))
    })
  }, [lowBandwidthPref])

  const toggleLowBandwidth = useCallback(() => {
    setLowBandwidthPref((prev) => {
      const next: LowBandwidthPref = isLowBandwidthActive(prev) ? 'off' : 'on'
      saveLowBandwidthPref(next)
      setLowBandwidth(next === 'on')
      flashHud(
        next === 'on'
          ? 'Chế độ Mạng yếu: Bật (tải nhẹ, ít giật)'
          : 'Chế độ Mạng yếu: Tắt (ưu tiên HD/4K)',
      )
      return next
    })
  }, [flashHud])

  // Smart watchdog for Embed iframe: ONLY fires if iframe never completes onLoad within 9s (15s on weak net)
  useEffect(() => {
    clearEmbedWatchdog()
    if (mode !== 'embed' || !episode.embedUrl) {
      setEmbedLoading(false)
      return
    }
    setEmbedLoading(true)
    embedStartTimeRef.current = performance.now()

    if (!autoSwitchEnabled || !canSwitchServer) return

    embedWatchdogRef.current = window.setTimeout(() => {
      embedWatchdogRef.current = null
      onAutoSwitchRef.current?.(`${serverName} không phản hồi`)
    }, lowBandwidth ? 15000 : 9000)

    return () => {
      clearEmbedWatchdog()
    }
  }, [mode, episode.embedUrl, autoSwitchEnabled, canSwitchServer, serverName, clearEmbedWatchdog, lowBandwidth])

  // Setup HLS.js or native HLS
  useEffect(() => {
    if (mode !== 'hls' || !episode.m3u8Url) return
    const m3u8Url = episode.m3u8Url
    const video = videoRef.current
    if (!video) return

    setIsBuffering(true)
    let networkRetries = 0
    let mediaRetries = 0

    const applyInitialSeek = () => {
      if (!appliedInitialTimeRef.current && initialTime > 5 && video.duration > initialTime + 15) {
        video.currentTime = initialTime
        appliedInitialTimeRef.current = true
        flashHud(`Tiếp tục từ ${formatTime(initialTime)}`)
      }
    }

    const fallbackToEmbed = (reason: string) => {
      markHlsHostFailed(episode.m3u8Url)
      if (episode.embedUrl) {
        setFallbackNotice(reason)
        setMode('embed')
      } else if (autoSwitchEnabled && canSwitchServer) {
        onAutoSwitchRef.current?.(reason)
      }
    }

    if (Hls.isSupported()) {
      const loadStart = performance.now()
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: lowBandwidth ? 0 : -1,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: lowBandwidth ? 350_000 : 800_000,
        abrBandWidthFactor: lowBandwidth ? 0.7 : 0.9,
        abrBandWidthUpFactor: lowBandwidth ? 0.5 : 0.7,
        maxBufferLength: lowBandwidth ? 18 : 30,
        maxMaxBufferLength: lowBandwidth ? 36 : 60,
        backBufferLength: lowBandwidth ? 10 : 30,
        fragLoadingMaxRetry: lowBandwidth ? 5 : 2,
        fragLoadingRetryDelay: lowBandwidth ? 800 : 500,
        fragLoadingTimeOut: lowBandwidth ? 18000 : 10000,
        manifestLoadingMaxRetry: lowBandwidth ? 2 : 0,
        manifestLoadingTimeOut: lowBandwidth ? 10000 : 4000,
        levelLoadingMaxRetry: lowBandwidth ? 3 : 1,
        levelLoadingTimeOut: lowBandwidth ? 12000 : 6000,
        ...(hlsAdBlock
          ? {
              pLoader: createAdBlockHlsLoader((count) => {
                setBlockedAdSegments((prev) => prev + count)
              }),
            }
          : {}),
      })
      hlsRef.current = hls

      let manifestParsed = false
      const startupTimeoutMs = lowBandwidth ? 9500 : 4500
      const startupGuard = window.setTimeout(() => {
        if (!manifestParsed) {
          hls.destroy()
          fallbackToEmbed(`HLS phản hồi chậm (>${(startupTimeoutMs / 1000).toFixed(1)}s) — đã tự chuyển nhanh`)
        }
      }, startupTimeoutMs)

      // Load directly from browser first (avoids CDN fake-404 on datacenter/Node IPs)
      // Client-side createAdBlockHlsLoader strips all spliced ads before HLS.js parses!
      let triedServerProxy = false
      hls.loadSource(episode.m3u8Url)
      hls.attachMedia(video)

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        manifestParsed = true
        window.clearTimeout(startupGuard)
        recordServerLoadTime(serverName, performance.now() - loadStart)
        const parsedLevels: QualityLevel[] = data.levels
          .map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Mức ${idx + 1}`,
          }))
          .sort((a, b) => {
            const ha = parseInt(a.label, 10) || 0
            const hb = parseInt(b.label, 10) || 0
            return hb - ha
          })
        setLevels(parsedLevels)
        if (lowBandwidth && data.levels.length > 1) {
          hls.autoLevelCapping = Math.max(0, Math.floor((data.levels.length - 1) / 2))
        }
        applyInitialSeek()
        video.play().catch(() => {
          // Autoplay may be blocked until user interaction
          setIsBuffering(false)
        })
      })

      hls.on(Hls.Events.ERROR, (_event, data) => {
        // Non-fatal stall / timeout on weak network -> auto step down quality for smooth playback
        if (!data.fatal) {
          if (
            (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
              data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT) &&
            hls.currentLevel > 0
          ) {
            const lower = hls.currentLevel - 1
            hls.nextLevel = lower
            const lowerHeight = hls.levels[lower]?.height
            flashHud(
              lowerHeight
                ? `Mạng yếu · tự giảm xuống ${lowerHeight}p`
                : 'Mạng yếu · đang giảm chất lượng',
            )
          }
          return
        }

        const isManifestOrBlocked =
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
          data.response?.code === 0 ||
          data.response?.code === 403 ||
          data.response?.code === 404

        if (isManifestOrBlocked) {
          // If direct browser fetch failed with CORS (code 0), try our Next.js /api/m3u8 proxy once!
          if (!triedServerProxy && data.response?.code === 0) {
            triedServerProxy = true
            hls.loadSource(`/api/m3u8?url=${encodeURIComponent(m3u8Url)}`)
            hls.startLoad()
            return
          }
          window.clearTimeout(startupGuard)
          hls.destroy()
          setIsBuffering(false)
          fallbackToEmbed('Nguồn HLS bị chặn/không khả dụng — đã tự động chuyển sang trình phát dự phòng')
          return
        }

        const maxNetRetries = lowBandwidth ? 4 : 2
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < maxNetRetries) {
          networkRetries += 1
          hls.startLoad()
          return
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1
          hls.recoverMediaError()
          return
        }
        window.clearTimeout(startupGuard)
        hls.destroy()
        setIsBuffering(false)
        fallbackToEmbed('Nguồn HLS không phản hồi — đã tự động chuyển sang trình phát dự phòng')
      })

      return () => {
        window.clearTimeout(startupGuard)
        hls.destroy()
        hlsRef.current = null
      }
    }

    // Native HLS (Safari / iOS) — load directly first, fallback to /api/m3u8 proxy on error
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      let triedProxy = false
      video.src = episode.m3u8Url
      const onMeta = () => {
        applyInitialSeek()
        video.play().catch(() => setIsBuffering(false))
      }
      const onErr = () => {
        if (!triedProxy && hlsAdBlock) {
          triedProxy = true
          video.src = `/api/m3u8?url=${encodeURIComponent(m3u8Url)}`
          video.load()
          return
        }
        fallbackToEmbed('Không phát được HLS trực tiếp — đã chuyển sang trình phát dự phòng')
      }
      video.addEventListener('loadedmetadata', onMeta)
      video.addEventListener('error', onErr)
      return () => {
        video.removeEventListener('loadedmetadata', onMeta)
        video.removeEventListener('error', onErr)
      }
    }

    fallbackToEmbed('Trình duyệt không hỗ trợ HLS — đang dùng trình phát dự phòng')
  }, [
    mode,
    episode.m3u8Url,
    episode.embedUrl,
    initialTime,
    flashHud,
    hlsAdBlock,
    lowBandwidth,
    autoSwitchEnabled,
    canSwitchServer,
    serverName,
  ])

  // Auto-hide controls while playing
  const scheduleHideControls = useCallback(() => {
    setShowControls(true)
    if (hideControlsTimer.current) {
      window.clearTimeout(hideControlsTimer.current)
    }
    if (isPlaying && !showSettings) {
      hideControlsTimer.current = window.setTimeout(() => {
        setShowControls(false)
      }, 2500)
    }
  }, [isPlaying, showSettings])

  useEffect(() => {
    scheduleHideControls()
    return () => {
      if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current)
    }
  }, [isPlaying, showSettings, scheduleHideControls])

  // Track fullscreen state across standard, WebKit, and iOS Safari video fullscreen
  useEffect(() => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null
    }
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement)
      setIsFullscreen(active)
      if (!active) {
        try {
          ;(screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.()
        } catch {
          // Ignore
        }
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)

    const v = videoRef.current
    const onWebkitBegin = () => setIsFullscreen(true)
    const onWebkitEnd = () => setIsFullscreen(false)
    v?.addEventListener('webkitbeginfullscreen', onWebkitBegin)
    v?.addEventListener('webkitendfullscreen', onWebkitEnd)

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
      v?.removeEventListener('webkitbeginfullscreen', onWebkitBegin)
      v?.removeEventListener('webkitendfullscreen', onWebkitEnd)
    }
  }, [mode])

  // Escape exits CSS fallback fullscreen
  useEffect(() => {
    if (!pseudoFullscreen) return
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPseudoFullscreen(false)
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [pseudoFullscreen])

  // Auto-next episode countdown
  useEffect(() => {
    if (nextCountdown === null) return
    if (nextCountdown <= 0) {
      setNextCountdown(null)
      onNextEpisode?.()
      return
    }
    const timer = window.setTimeout(() => {
      setNextCountdown((c) => (c !== null ? c - 1 : null))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [nextCountdown, onNextEpisode])

  // Control actions
  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.play().catch(() => {})
    } else {
      v.pause()
    }
  }, [])

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current
      if (!v || !Number.isFinite(v.duration)) return
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta))
      flashHud(delta > 0 ? `+${delta}s` : `${delta}s`)
    },
    [flashHud],
  )

  const toggleMute = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    v.muted = !v.muted
    setIsMuted(v.muted)
    flashHud(v.muted ? 'Đã tắt tiếng' : `Âm lượng ${Math.round(v.volume * 100)}%`)
  }, [flashHud])

  const changeVolume = useCallback(
    (nextVol: number) => {
      const v = videoRef.current
      if (!v) return
      const clamped = Math.max(0, Math.min(1, nextVol))
      v.volume = clamped
      v.muted = clamped === 0
      setVolume(clamped)
      setIsMuted(clamped === 0)
    },
    [],
  )

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null
    const v = videoRef.current as
      | (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void
          webkitExitFullscreen?: () => void
          webkitDisplayingFullscreen?: boolean
        })
      | null
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null
      webkitExitFullscreen?: () => Promise<void> | void
    }

    if (pseudoFullscreen) {
      setPseudoFullscreen(false)
      return
    }

    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {})
      } else if (doc.webkitExitFullscreen) {
        doc.webkitExitFullscreen()
      }
      return
    }

    if (v?.webkitDisplayingFullscreen && v.webkitExitFullscreen) {
      v.webkitExitFullscreen()
      return
    }

    const tryLockLandscape = () => {
      try {
        const ori = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>
        }
        ori?.lock?.('landscape')?.catch?.(() => {})
      } catch {
        // Ignore on unsupported browsers
      }
    }

    const fallbackToVideoOrCss = () => {
      if (v && typeof v.webkitEnterFullscreen === 'function') {
        try {
          v.webkitEnterFullscreen()
          return
        } catch {
          // Fall through to CSS fullscreen
        }
      }
      setPseudoFullscreen(true)
    }

    // iOS Safari does not support Element.requestFullscreen on <div>; prefer native video fullscreen
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    if (isIOS && v && typeof v.webkitEnterFullscreen === 'function') {
      try {
        v.webkitEnterFullscreen()
        return
      } catch {
        // Fall through
      }
    }

    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen()
        .then(tryLockLandscape)
        .catch(() => fallbackToVideoOrCss())
      return
    }

    if (el && typeof el.webkitRequestFullscreen === 'function') {
      try {
        el.webkitRequestFullscreen()
        tryLockLandscape()
        return
      } catch {
        // Fall through
      }
    }

    fallbackToVideoOrCss()
  }, [pseudoFullscreen])

  const togglePiP = useCallback(() => {
    const v = videoRef.current
    if (!v || !document.pictureInPictureEnabled) return
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {})
    } else {
      v.requestPictureInPicture().catch(() => {})
    }
  }, [])

  const setQuality = (levelIndex: number) => {
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex
    }
    setCurrentLevel(levelIndex)
    setShowSettings(false)
    flashHud(levelIndex === -1 ? 'Chất lượng: Tự động' : `Chất lượng: ${levels.find((l) => l.index === levelIndex)?.label ?? ''}`)
  }

  const setSpeed = (rate: number) => {
    const v = videoRef.current
    if (v) v.playbackRate = rate
    setPlaybackRate(rate)
    setShowSettings(false)
    flashHud(`Tốc độ ${rate}x`)
  }

  // Keyboard shortcuts (cinema ergonomics)
  useEffect(() => {
    if (mode !== 'hls') return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault()
          togglePlay()
          break
        case 'arrowright':
        case 'l':
          e.preventDefault()
          seekBy(10)
          break
        case 'arrowleft':
        case 'j':
          e.preventDefault()
          seekBy(-10)
          break
        case 'arrowup':
          e.preventDefault()
          changeVolume(volume + 0.1)
          flashHud(`Âm lượng ${Math.round(Math.min(1, volume + 0.1) * 100)}%`)
          break
        case 'arrowdown':
          e.preventDefault()
          changeVolume(volume - 0.1)
          flashHud(`Âm lượng ${Math.round(Math.max(0, volume - 0.1) * 100)}%`)
          break
        case 'm':
          e.preventDefault()
          toggleMute()
          break
        case 'f':
          e.preventDefault()
          toggleFullscreen()
          break
        case 'p':
          e.preventDefault()
          togglePiP()
          break
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mode, togglePlay, seekBy, changeVolume, volume, toggleMute, toggleFullscreen, togglePiP, flashHud])

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0

  return (
    <div className="space-y-2.5">
      {/* Player Stage */}
      <div
        ref={containerRef}
        onMouseMove={scheduleHideControls}
        onTouchStart={scheduleHideControls}
        onMouseLeave={() => isPlaying && !showSettings && setShowControls(false)}
        className={`${
          pseudoFullscreen
            ? 'fixed inset-0 z-[100] h-dvh w-screen rounded-none'
            : 'relative aspect-video w-full rounded-none sm:rounded-xl'
        } overflow-hidden bg-black shadow-[0_24px_70px_rgba(0,0,0,0.85)] ring-1 ring-white/10 select-none ${
          mode === 'hls' && !showControls && isPlaying ? 'cursor-none' : ''
        }`}
      >
        {mode === 'embed' && episode.embedUrl ? (
          <div className="absolute inset-0 h-full w-full">
            {pseudoFullscreen && (
              <button
                type="button"
                onClick={() => setPseudoFullscreen(false)}
                className="fixed top-3 right-3 z-[110] inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/80 px-3.5 py-2 text-xs font-bold text-white backdrop-blur-md transition hover:bg-emerald-400 hover:text-[#06140f]"
              >
                <Minimize className="h-3.5 w-3.5" />
                Thoát toàn màn hình
              </button>
            )}
            {embedLoading && (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#07080c]/85 backdrop-blur-sm">
                <div className="h-9 w-9 animate-spin rounded-full border-2 border-emerald-400/25 border-t-emerald-400" />
                <p className="text-xs font-semibold text-zinc-300">
                  Đang kết nối {serverName}...
                </p>
              </div>
            )}
            <iframe
              key={`${effectiveEmbedSrc}-${effectiveSandbox ? 'sb' : 'open'}`}
              src={effectiveEmbedSrc}
              title={episode.name}
              width="100%"
              height="100%"
              style={{ width: '100%', height: '100%', border: 0 }}
              sandbox={
                effectiveSandbox
                  ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
                  : undefined
              }
              allowFullScreen
              allow="autoplay *; fullscreen *; picture-in-picture *; encrypted-media *"
              referrerPolicy="no-referrer"
              onLoad={() => {
                clearEmbedWatchdog()
                setEmbedLoading(false)
                recordServerLoadTime(serverName, performance.now() - embedStartTimeRef.current)
              }}
              onError={() => {
                clearEmbedWatchdog()
                setEmbedLoading(false)
                if (autoSwitchEnabled && canSwitchServer) {
                  onAutoSwitchRef.current?.(`${serverName} lỗi kết nối`)
                }
              }}
              className="absolute inset-0 block h-full w-full border-0"
            />
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              poster={poster}
              playsInline
              preload="metadata"
              onClick={togglePlay}
              onDoubleClick={toggleFullscreen}
              onTouchEnd={(e) => {
                const touch = e.changedTouches[0]
                if (!touch) return
                const now = Date.now()
                const rect = e.currentTarget.getBoundingClientRect()
                const relX = (touch.clientX - rect.left) / rect.width
                if (now - lastTapRef.current.time < 280 && Math.abs(touch.clientX - lastTapRef.current.x) < 90) {
                  e.preventDefault()
                  if (relX < 0.38) {
                    seekBy(-10)
                  } else if (relX > 0.62) {
                    seekBy(10)
                  } else {
                    togglePlay()
                  }
                  lastTapRef.current = { time: 0, x: 0 }
                } else {
                  lastTapRef.current = { time: now, x: touch.clientX }
                }
              }}
              onPlay={() => {
                setIsPlaying(true)
                setIsBuffering(false)
              }}
              onPause={() => setIsPlaying(false)}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => setIsBuffering(false)}
              onCanPlay={() => setIsBuffering(false)}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                setDuration(v.duration || 0)
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget
                setCurrentTime(v.currentTime)
                if (v.buffered.length > 0) {
                  setBufferedEnd(v.buffered.end(v.buffered.length - 1))
                }
                const now = Date.now()
                if (onProgress && v.duration > 0 && now - lastSavedRef.current > 4000) {
                  lastSavedRef.current = now
                  onProgress(v.currentTime, v.duration)
                }
              }}
              onEnded={() => {
                setIsPlaying(false)
                if (hasNextEpisode && onNextEpisode) {
                  setNextCountdown(5)
                }
              }}
              className="absolute inset-0 h-full w-full bg-black object-contain"
            />

            {/* Buffering Spinner */}
            {isBuffering && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white" />
              </div>
            )}

            {/* Center Play Button when paused */}
            {!isPlaying && !isBuffering && nextCountdown === null && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Phát phim"
                className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:scale-105 hover:bg-white/25"
              >
                <Play className="h-7 w-7 translate-x-0.5 fill-white" />
              </button>
            )}

            {/* Transient HUD Feedback */}
            {hudMessage && (
              <div className="pointer-events-none absolute top-5 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-md ring-1 ring-white/10">
                {hudMessage}
              </div>
            )}

            {/* Auto-Next Episode Overlay */}
            {nextCountdown !== null && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/80 backdrop-blur-sm">
                <p className="text-sm text-zinc-300">
                  Tự động chuyển tập tiếp theo sau <span className="font-semibold text-white">{nextCountdown}s</span>
                </p>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNextCountdown(null)
                      onNextEpisode?.()
                    }}
                    className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-zinc-200"
                  >
                    <SkipForward className="h-4 w-4" />
                    Xem tập tiếp theo
                  </button>
                  <button
                    type="button"
                    onClick={() => setNextCountdown(null)}
                    className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/20"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Controls Gradient */}
            <div
              className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pt-10 pb-3 transition-opacity duration-200 sm:px-4 ${
                showControls || !isPlaying ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              {/* Seek Bar */}
              <div
                className="group relative mb-2.5 flex h-4 cursor-pointer items-center"
                onClick={(e) => {
                  const v = videoRef.current
                  if (!v || !duration) return
                  const rect = e.currentTarget.getBoundingClientRect()
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  v.currentTime = ratio * duration
                }}
              >
                <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-all group-hover:h-1.5">
                  <div
                    className="absolute inset-y-0 left-0 bg-white/35"
                    style={{ width: `${Math.min(100, bufferedPct)}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 bg-emerald-400"
                    style={{ width: `${Math.min(100, progressPct)}%` }}
                  />
                </div>
              </div>

              {/* Control Row */}
              <div className="flex items-center justify-between gap-2 text-zinc-200">
                <div className="flex items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    title={isPlaying ? 'Tạm dừng (Space)' : 'Phát (Space)'}
                    className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => seekBy(-10)}
                    title="Lùi 10 giây (←)"
                    className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => seekBy(10)}
                    title="Tua 10 giây (→)"
                    className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                  >
                    <RotateCw className="h-4 w-4" />
                  </button>

                  {hasNextEpisode && onNextEpisode && (
                    <button
                      type="button"
                      onClick={onNextEpisode}
                      title="Tập tiếp theo"
                      className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                    >
                      <SkipForward className="h-4 w-4" />
                    </button>
                  )}

                  {/* Volume */}
                  <div className="hidden items-center gap-1.5 sm:flex">
                    <button
                      type="button"
                      onClick={toggleMute}
                      title="Tắt/Bật tiếng (M)"
                      className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="h-4 w-4" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => changeVolume(parseFloat(e.target.value))}
                      aria-label="Âm lượng"
                      className="h-1 w-16 cursor-pointer accent-white"
                    />
                  </div>

                  {/* Time */}
                  <span className="ml-1 text-xs tabular-nums text-zinc-300">
                    {formatTime(currentTime)} <span className="text-zinc-500">/</span> {formatTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => seekBy(85)}
                    title="Bỏ qua đoạn giới thiệu (+85s)"
                    className="hidden items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/20 hover:text-white sm:inline-flex"
                  >
                    <FastForward className="h-3 w-3" />
                    +85s
                  </button>

                  {/* Settings Popover */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowSettings((s) => !s)}
                      title="Chất lượng & Tốc độ"
                      className="rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white"
                    >
                      <Settings className="h-4 w-4" />
                    </button>

                    {showSettings && (
                      <div className="absolute right-0 bottom-10 z-20 w-52 rounded-xl border border-white/10 bg-zinc-950/95 p-3 text-xs shadow-2xl backdrop-blur-xl">
                        <div className="mb-2.5">
                          <p className="mb-1.5 font-medium text-zinc-400">Tốc độ phát</p>
                          <div className="grid grid-cols-5 gap-1">
                            {SPEEDS.map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => setSpeed(s)}
                                className={`rounded-md py-1 text-center transition ${
                                  playbackRate === s
                                    ? 'bg-white font-semibold text-black'
                                    : 'bg-white/5 text-zinc-300 hover:bg-white/15'
                                }`}
                              >
                                {s}x
                              </button>
                            ))}
                          </div>
                        </div>

                        {levels.length > 0 && (
                          <div>
                            <p className="mb-1.5 font-medium text-zinc-400">Chất lượng</p>
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() => setQuality(-1)}
                                className={`rounded-md px-2 py-1 transition ${
                                  currentLevel === -1
                                    ? 'bg-white font-semibold text-black'
                                    : 'bg-white/5 text-zinc-300 hover:bg-white/15'
                                }`}
                              >
                                Tự động
                              </button>
                              {levels.map((lvl) => (
                                <button
                                  key={lvl.index}
                                  type="button"
                                  onClick={() => setQuality(lvl.index)}
                                  className={`rounded-md px-2 py-1 transition ${
                                    currentLevel === lvl.index
                                      ? 'bg-white font-semibold text-black'
                                      : 'bg-white/5 text-zinc-300 hover:bg-white/15'
                                  }`}
                                >
                                  {lvl.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                    <button
                      type="button"
                      onClick={togglePiP}
                      title="Hình trong hình (P)"
                      className="hidden rounded-lg p-1.5 transition hover:bg-white/10 hover:text-white sm:inline-flex"
                    >
                      <PictureInPicture2 className="h-4 w-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    title="Toàn màn hình (F)"
                    className="rounded-lg p-2 transition hover:bg-white/10 hover:text-white"
                  >
                    {isFullscreen || pseudoFullscreen ? (
                      <Minimize className="h-4 w-4" />
                    ) : (
                      <Maximize className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Clean Player Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 text-xs text-zinc-400 sm:px-0">
        <div className="flex flex-wrap items-center gap-2">
          {canPlayHls && canPlayEmbed && (
            <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setFallbackNotice(null)
                  setMode('hls')
                }}
                className={`rounded-md px-3 py-1 text-[11px] font-bold transition ${
                  mode === 'hls' ? 'bg-emerald-400 text-[#06140f]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                HLS Trực tiếp
              </button>
              <button
                type="button"
                onClick={() => setMode('embed')}
                className={`rounded-md px-3 py-1 text-[11px] font-bold transition ${
                  mode === 'embed' ? 'bg-emerald-400 text-[#06140f]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Embed
              </button>
            </div>
          )}

          {mode === 'hls' ? (
            <button
              type="button"
              onClick={() => setHlsAdBlock((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                hlsAdBlock
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-white/[0.06] text-zinc-400 hover:text-white'
              }`}
            >
              {hlsAdBlock ? <Shield className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
              <span>
                {hlsAdBlock
                  ? blockedAdSegments > 0
                    ? `Chặn QC (${blockedAdSegments})`
                    : 'Chặn QC: Bật'
                  : 'Chặn QC: Tắt'}
              </span>
            </button>
          ) : (
            <>
              {!isAntiSandboxEmbed ? (
                <>
                  <button
                    type="button"
                    onClick={() => setBackendEmbedShield((v) => !v)}
                    title="Lọc bỏ script quảng cáo & popup trên Next.js Backend trước khi tải trình phát"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                      backendEmbedShield
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/35'
                        : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>{backendEmbedShield ? 'Lọc QC Backend: Bật' : 'Lọc QC Backend: Tắt'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIframeSandbox((v) => !v)}
                    title="Chặn quảng cáo tự mở tab hoặc chuyển sang app khác"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                      iframeSandbox
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30'
                        : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {iframeSandbox ? <Shield className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
                    <span>{iframeSandbox ? 'Chặn mở app: Bật' : 'Chặn mở app: Tắt'}</span>
                  </button>
                </>
              ) : (
                onOpenAdShield && (
                  <button
                    type="button"
                    onClick={onOpenAdShield}
                    title="Server này không cho phép Sandbox — dùng AdGuard DNS để chặn sạch 100% quảng cáo"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-400/30 transition hover:bg-emerald-400 hover:text-[#06140f]"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>Chặn QC bằng DNS</span>
                  </button>
                )
              )}

              {hasZeroAdHlsServer && onSwitchToZeroAdHls && (
                <button
                  type="button"
                  onClick={onSwitchToZeroAdHls}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-[11px] font-extrabold text-emerald-300 ring-1 ring-emerald-400/35 transition hover:bg-emerald-400 hover:text-[#06140f]"
                >
                  <Shield className="h-3.5 w-3.5" />
                  <span>HLS 0% QC</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-3 py-1.5 text-[11px] font-bold text-zinc-200 transition hover:bg-white/15 hover:text-white"
              >
                {isFullscreen || pseudoFullscreen ? (
                  <Minimize className="h-3.5 w-3.5" />
                ) : (
                  <Maximize className="h-3.5 w-3.5" />
                )}
                <span>Toàn màn hình</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={toggleLowBandwidth}
            title="Giảm bitrate khởi đầu, tăng chịu lỗi mạng chập chờn và tự hạ độ phân giải khi buffer đứng"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
              lowBandwidth
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/35'
                : 'bg-white/[0.06] text-zinc-400 hover:text-white'
            }`}
          >
            <Gauge className="h-3.5 w-3.5" />
            <span>
              {lowBandwidth
                ? `Mạng yếu: Bật${getNetworkLabel() && lowBandwidthPref === 'auto' ? ` (${getNetworkLabel()})` : ''}`
                : 'Mạng yếu: Tắt'}
            </span>
          </button>

          {canSwitchServer && (
            <>
              {onManualNextServer && (
                <button
                  type="button"
                  onClick={onManualNextServer}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 px-3.5 py-1.5 text-[11px] font-extrabold text-[#06140f] transition hover:bg-emerald-300"
                >
                  <RefreshCw className="h-3 w-3" />
                  Đổi server nhanh
                </button>
              )}

              {onToggleAutoSwitch && (
                <button
                  type="button"
                  onClick={onToggleAutoSwitch}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                    autoSwitchEnabled
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  {autoSwitchEnabled ? 'Tự chuyển: Bật' : 'Tự chuyển: Tắt'}
                </button>
              )}
            </>
          )}

          {fallbackNotice && <span className="font-semibold text-emerald-300">{fallbackNotice}</span>}
        </div>

        {mode === 'hls' && (
          <p className="hidden text-[11px] text-zinc-500 md:block">
            <span className="text-zinc-300">Space</span> Phát/Dừng ·{' '}
            <span className="text-zinc-300">←/→</span> Tua 10s ·{' '}
            <span className="text-zinc-300">F</span> Toàn màn hình
          </p>
        )}
      </div>
    </div>
  )
}
