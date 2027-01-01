'use client'

import Hls from 'hls.js'
import {
  FastForward,
  Gauge,
  Languages,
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
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
import {
  BilingualVideoOverlay,
  DEFAULT_SUBTITLE_STYLE,
  getSubtitleStyle,
  saveSubtitleStyle,
  useBilingualSubtitles,
  type SubtitleMode,
  type SubtitleStyle,
} from './BilingualSubtitleBar'

interface VideoPlayerProps {
  episode: EpisodeItem
  movieTitle?: string
  imdbId?: string
  isTv?: boolean
  season?: number
  episodeNumber?: number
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
  movieTitle = 'Phim',
  imdbId,
  isTv = false,
  season = 1,
  episodeNumber = 1,
  serverName = 'Server',
  poster,
  initialTime = 0,
  hasNextEpisode,
  canSwitchServer = false,
  hasZeroAdHlsServer = false,
  autoSwitchEnabled = false,
  onToggleAutoSwitch,
  onAutoSwitchServer,
  onManualNextServer,
  onSwitchToZeroAdHls,
  onOpenAdShield,
  onProgress,
  onNextEpisode,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const hideControlsTimer = useRef<number | null>(null)
  const lastSavedRef = useRef<number>(0)
  const appliedInitialTimeRef = useRef<boolean>(false)

  const canPlayHls = Boolean(episode.m3u8Url)
  const canPlayEmbed = Boolean(episode.embedUrl)
  // Only disable sandbox on hosts that actively enforce "Please Disable Sandbox"
  // Keep strict sandbox ON by default for native KKPhim players!
  const isAntiSandboxEmbed = Boolean(
    episode.embedUrl && /(vidfast|vidsrc|vidlink)/i.test(episode.embedUrl),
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
  const [showMoreOptions, setShowMoreOptions] = useState(false)
  const [levels, setLevels] = useState<QualityLevel[]>([])
  const [currentLevel, setCurrentLevel] = useState<number>(-1)
  const [hudMessage, setHudMessage] = useState<string | null>(null)
  const [nextCountdown, setNextCountdown] = useState<number | null>(null)
  const [subMode, setSubMode] = useState<SubtitleMode>('bilingual')
  const [subStyle, setSubStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE)
  const [showSubCustomizer, setShowSubCustomizer] = useState(false)
  const [embedSubSec, setEmbedSubSec] = useState(0)

  useEffect(() => {
    setSubStyle(getSubtitleStyle())
  }, [])

  const updateSubStyle = useCallback((patch: Partial<SubtitleStyle>) => {
    setSubStyle((prev) => {
      const next = { ...prev, ...patch }
      saveSubtitleStyle(next)
      return next
    })
  }, [])
  const [embedSubRunning, setEmbedSubRunning] = useState(true)
  const embedSyncedByPostMessageRef = useRef(false)
  const vidFastStyleSentRef = useRef(false)
  const toggleFullscreenRef = useRef<() => void>(() => {})
  const lastTapRef = useRef<{ time: number; x: number }>({ time: 0, x: 0 })

  const { viCues, enCues, loading: subLoading } = useBilingualSubtitles({
    imdbId,
    isTv,
    season,
    episodeNumber,
    enabled: subMode !== 'off',
  })

  // Hide VidFast's built-in .vf-subtitles (including its black text-shadow!) via official setStyle command
  // with ZERO iframe reload!
  const syncVidFastSubtitleStyle = useCallback(
    (nextSubMode: SubtitleMode) => {
      if (mode !== 'embed' || !episode.embedUrl?.includes('vidfast.vc')) return
      try {
        if (nextSubMode === 'bilingual') {
          iframeRef.current?.contentWindow?.postMessage(
            {
              command: 'setStyle',
              variables: {
                'subtitle-color': 'transparent',
                'subtitle-background': 'transparent',
              },
              css: '.vf-subtitles { opacity: 0 !important; visibility: hidden !important; display: none !important; text-shadow: none !important; }',
            },
            'https://player.vidfast.vc',
          )
        } else {
          iframeRef.current?.contentWindow?.postMessage(
            { command: 'setStyle' },
            'https://player.vidfast.vc',
          )
        }
      } catch {
        // Ignore
      }
    },
    [mode, episode.embedUrl],
  )

  useEffect(() => {
    syncVidFastSubtitleStyle(subMode)
  }, [subMode, syncVidFastSubtitleStyle])

  // Auto-sync embed playback time from VidFast / VidLink postMessage events
  useEffect(() => {
    if (mode !== 'embed') return
    embedSyncedByPostMessageRef.current = false
    vidFastStyleSentRef.current = false
    setEmbedSubSec(0)

    const onMessage = (e: MessageEvent) => {
      if (!/(vidfast|vidlink|vidsrc|nontongo)/i.test(e.origin || '')) return
      let payload = e.data
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload)
        } catch {
          return
        }
      }
      if (!payload || typeof payload !== 'object') return

      // Ensure VidFast's built-in sub is hidden as soon as its postMessage bridge wakes up
      if (!vidFastStyleSentRef.current && e.origin.includes('vidfast.vc')) {
        vidFastStyleSentRef.current = true
        syncVidFastSubtitleStyle(subMode)
      }

      // Handle VidFast External Fullscreen button & double-click so BOTH iframe + Bilingual overlay enter fullscreen together!
      if (
        (payload as { type?: string }).type === 'vidfast:fullscreen-click' &&
        (!iframeRef.current || e.source === iframeRef.current.contentWindow)
      ) {
        toggleFullscreenRef.current()
        return
      }

      const data =
        (payload as { data?: Record<string, unknown> }).data ??
        (payload as Record<string, unknown>)

      const ct =
        typeof data.currentTime === 'number'
          ? data.currentTime
          : typeof data.time === 'number'
            ? data.time
            : null

      if (ct !== null && Number.isFinite(ct) && ct >= 0) {
        embedSyncedByPostMessageRef.current = true
        setEmbedSubSec(ct)
      }

      const evt = typeof data.event === 'string' ? data.event.toLowerCase() : ''
      if (evt === 'play' || evt === 'playing') {
        setEmbedSubRunning(true)
      } else if (evt === 'pause' || evt === 'ended') {
        setEmbedSubRunning(false)
      }
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [mode, episode.embedUrl, subMode, syncVidFastSubtitleStyle])

  // Fallback gentle clock only if the embed player does not emit postMessage timeupdate
  useEffect(() => {
    if (mode !== 'embed' || subMode === 'off' || !embedSubRunning) return
    const timer = window.setInterval(() => {
      if (!embedSyncedByPostMessageRef.current) {
        setEmbedSubSec((s) => s + 0.25)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [mode, subMode, embedSubRunning])

  const cycleSubMode = useCallback(() => {
    setSubMode((prev) => {
      const next: SubtitleMode = prev === 'off' ? 'bilingual' : 'off'
      if (next === 'bilingual' && mode === 'embed') {
        setEmbedSubRunning(true)
      }
      if (next === 'off') {
        setEmbedSubRunning(false)
      }
      const label =
        next === 'bilingual'
          ? 'Song ngữ: Bật (Việt + Anh)'
          : 'Song ngữ: Tắt (chỉ Tiếng Việt)'
      setHudMessage(label)
      window.setTimeout(() => {
        setHudMessage((cur) => (cur === label ? null : cur))
      }, 1200)
      return next
    })
  }, [mode])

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

  toggleFullscreenRef.current = toggleFullscreen

  // Keep VidFast's internal fullscreen icon synced with our container's fullscreen state
  useEffect(() => {
    if (mode !== 'embed' || !episode.embedUrl?.includes('vidfast.vc')) return
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'vidfast:fullscreen-state', fullscreen: Boolean(isFullscreen || pseudoFullscreen) },
        'https://player.vidfast.vc',
      )
    } catch {
      // Ignore
    }
  }, [mode, episode.embedUrl, isFullscreen, pseudoFullscreen])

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

  // Keyboard shortcuts (F fullscreen works in BOTH HLS and Embed so bilingual overlay stays visible!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key.toLowerCase() === 'f') {
        e.preventDefault()
        toggleFullscreen()
        return
      }

      if (mode !== 'hls') return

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
            : 'relative aspect-video w-full rounded-none sm:rounded-[26px]'
        } overflow-hidden bg-black shadow-[0_24px_70px_rgba(0,0,0,0.82)] ring-1 ring-white/[0.09] select-none ${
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
              ref={iframeRef}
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
              referrerPolicy={
                episode.embedUrl?.includes('vidfast.vc')
                  ? 'strict-origin-when-cross-origin'
                  : 'no-referrer'
              }
              onLoad={() => {
                clearEmbedWatchdog()
                setEmbedLoading(false)
                recordServerLoadTime(serverName, performance.now() - embedStartTimeRef.current)
                if (episode.embedUrl?.includes('vidfast.vc')) {
                  syncVidFastSubtitleStyle(subMode)
                  try {
                    iframeRef.current?.contentWindow?.postMessage(
                      {
                        type: 'vidfast:fullscreen-state',
                        fullscreen: Boolean(isFullscreen || pseudoFullscreen),
                      },
                      'https://player.vidfast.vc',
                    )
                  } catch {
                    // Ignore
                  }
                }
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
            {/* Bilingual Subtitle Overlay directly on top of Embed player */}
            <BilingualVideoOverlay
              mode={subMode}
              currentTime={embedSubSec}
              offsetSec={0}
              viCues={viCues}
              enCues={enCues}
              styleConfig={subStyle}
              loading={subLoading}
              isFullscreen={isFullscreen || pseudoFullscreen}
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

            {/* Bilingual Subtitle Overlay for HLS Video */}
            <BilingualVideoOverlay
              mode={subMode}
              currentTime={currentTime}
              offsetSec={0}
              viCues={viCues}
              enCues={enCues}
              styleConfig={subStyle}
              loading={subLoading}
              isFullscreen={isFullscreen || pseudoFullscreen}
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

      {/* Ultra-Clean 1-Row Player Control Strip (Mobile-Safe: never overflows!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 text-xs text-zinc-400 sm:px-0">
        <div className="flex w-full items-center gap-1.5 sm:w-auto sm:gap-2">
          {/* 1. Bilingual Subtitles Toggle */}
          <button
            type="button"
            onClick={cycleSubMode}
            title="Bật phụ đề Song ngữ (Việt + Anh) đè trực tiếp lên khung phim"
            className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[11.5px] font-bold transition sm:flex-none sm:px-4 sm:text-xs ${
              subMode === 'bilingual'
                ? 'bg-gradient-to-r from-emerald-300 to-teal-300 text-[#05140e] shadow-[0_6px_18px_rgba(52,211,153,0.3)] hover:brightness-105'
                : 'bg-white/[0.07] text-zinc-200 hover:bg-white/14 hover:text-white'
            }`}
          >
            <Languages className="h-3.5 w-3.5 shrink-0" />
            <span>{subMode === 'bilingual' ? 'Song ngữ: Bật' : 'Song ngữ'}</span>
          </button>

          {/* 2. Quick Server Switch */}
          {canSwitchServer && onManualNextServer && (
            <button
              type="button"
              onClick={onManualNextServer}
              className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/[0.07] px-3 py-2 text-[11.5px] font-bold text-zinc-200 transition hover:bg-emerald-400 hover:text-[#05140e] sm:flex-none sm:px-4 sm:text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>Đổi server</span>
            </button>
          )}

          {/* 3. Compact "Tùy chọn" — Bottom Sheet on Mobile, Popover on Desktop (never clips off-screen!) */}
          <div className="relative flex-1 sm:flex-none">
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              className={`inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[11.5px] font-bold transition sm:w-auto sm:px-4 sm:text-xs ${
                showMoreOptions
                  ? 'bg-white/15 text-white'
                  : 'bg-white/[0.07] text-zinc-300 hover:bg-white/14 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>Tùy chọn</span>
              {lowBandwidth && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </button>

            {showMoreOptions &&
              typeof document !== 'undefined' &&
              (() => {
                const optionsBody = (
                  <>
                    <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
                    {canPlayHls && canPlayEmbed && (
                      <div className="space-y-1 rounded-xl bg-white/[0.04] p-1.5">
                        <p className="px-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Kiểu trình phát
                        </p>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setFallbackNotice(null)
                              setMode('hls')
                              setShowMoreOptions(false)
                            }}
                            className={`rounded-lg px-2 py-1.5 text-left transition ${
                              mode === 'hls'
                                ? 'bg-emerald-400 text-[#06140f]'
                                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <p className="text-[11px] font-extrabold">Trực tiếp (HLS)</p>
                            <p className={`text-[9.5px] leading-tight ${mode === 'hls' ? 'text-[#06140f]/80' : 'text-zinc-500'}`}>
                              Tự cắt QC, mượt hơn
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMode('embed')
                              setShowMoreOptions(false)
                            }}
                            className={`rounded-lg px-2 py-1.5 text-left transition ${
                              mode === 'embed'
                                ? 'bg-emerald-400 text-[#06140f]'
                                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <p className="text-[11px] font-extrabold">Nhúng (Embed)</p>
                            <p className={`text-[9.5px] leading-tight ${mode === 'embed' ? 'text-[#06140f]/80' : 'text-zinc-500'}`}>
                              Dự phòng khi HLS lỗi
                            </p>
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowSubCustomizer((v) => !v)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Languages className="h-3.5 w-3.5 text-emerald-400" />
                        Chỉnh phụ đề (Cỡ, màu, vị trí)
                      </span>
                      <span className="text-[11px] font-extrabold text-emerald-400">
                        {showSubCustomizer ? 'Ẩn' : 'Mở'}
                      </span>
                    </button>

                    {showSubCustomizer && (
                      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-black/35 p-3">
                        {/* Size */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Kích thước chữ</span>
                            <span className="font-bold text-emerald-300">{Math.round(subStyle.scale * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0.7}
                            max={1.6}
                            step={0.05}
                            value={subStyle.scale}
                            onChange={(e) => updateSubStyle({ scale: parseFloat(e.target.value) })}
                            className="h-1.5 w-full cursor-pointer accent-emerald-400"
                          />
                        </div>

                        {/* Height / bottom position */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Độ cao phụ đề</span>
                            <span className="font-bold text-emerald-300">{subStyle.bottomPct}%</span>
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={35}
                            step={1}
                            value={subStyle.bottomPct}
                            onChange={(e) => updateSubStyle({ bottomPct: parseInt(e.target.value, 10) })}
                            className="h-1.5 w-full cursor-pointer accent-emerald-400"
                          />
                        </div>

                        {/* Background opacity */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Độ đậm nền đen</span>
                            <span className="font-bold text-emerald-300">{Math.round(subStyle.bgOpacity * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.9}
                            step={0.05}
                            value={subStyle.bgOpacity}
                            onChange={(e) => updateSubStyle({ bgOpacity: parseFloat(e.target.value) })}
                            className="h-1.5 w-full cursor-pointer accent-emerald-400"
                          />
                        </div>

                        {/* Fine-tune English sync */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Khớp sub Anh</span>
                            <span className="font-bold text-emerald-300">
                              {subStyle.enOffsetSec >= 0
                                ? `+${subStyle.enOffsetSec.toFixed(1)}s`
                                : `${subStyle.enOffsetSec.toFixed(1)}s`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-5}
                            max={5}
                            step={0.2}
                            value={subStyle.enOffsetSec}
                            onChange={(e) => updateSubStyle({ enOffsetSec: parseFloat(e.target.value) })}
                            className="h-1.5 w-full cursor-pointer accent-emerald-400"
                          />
                        </div>

                        {/* Vietnamese text color */}
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">Màu chữ Việt</span>
                          <div className="flex items-center gap-1.5">
                            {['#ffffff', '#fde047', '#6ee7b7', '#7dd3fc', '#fda4af'].map((c) => (
                              <button
                                key={`vi-${c}`}
                                type="button"
                                onClick={() => updateSubStyle({ viColor: c })}
                                style={{ backgroundColor: c }}
                                aria-label={c}
                                className={`h-4 w-4 rounded-full transition ${
                                  subStyle.viColor === c ? 'scale-115 ring-2 ring-emerald-400 ring-offset-1 ring-offset-[#10151d]' : 'opacity-75 hover:opacity-100'
                                }`}
                              />
                            ))}
                          </div>
                        </div>

                        {/* English text color */}
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">Màu chữ Anh</span>
                          <div className="flex items-center gap-1.5">
                            {['#a7f3d0', '#ffffff', '#fde047', '#93c5fd', '#d4d4d8'].map((c) => (
                              <button
                                key={`en-${c}`}
                                type="button"
                                onClick={() => updateSubStyle({ enColor: c })}
                                style={{ backgroundColor: c }}
                                aria-label={c}
                                className={`h-4 w-4 rounded-full transition ${
                                  subStyle.enColor === c ? 'scale-115 ring-2 ring-emerald-400 ring-offset-1 ring-offset-[#10151d]' : 'opacity-75 hover:opacity-100'
                                }`}
                              />
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setSubStyle(DEFAULT_SUBTITLE_STYLE)
                            saveSubtitleStyle(DEFAULT_SUBTITLE_STYLE)
                          }}
                          className="w-full rounded-full bg-white/[0.06] py-1.5 text-[11px] font-bold text-zinc-300 transition hover:bg-white/12 hover:text-white"
                        >
                          Đặt lại mặc định
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={toggleLowBandwidth}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                        Chế độ mạng yếu
                      </span>
                      <span className={`text-[11px] font-extrabold ${lowBandwidth ? 'text-emerald-400' : 'text-zinc-500'}`}>
                        {lowBandwidth ? (getNetworkLabel() && lowBandwidthPref === 'auto' ? getNetworkLabel() : 'Bật') : 'Tắt'}
                      </span>
                    </button>

                    {mode === 'hls' ? (
                      <button
                        type="button"
                        onClick={() => setHlsAdBlock((v) => !v)}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                      >
                        <span className="inline-flex items-center gap-2">
                          {hlsAdBlock ? <Shield className="h-3.5 w-3.5 text-emerald-400" /> : <ShieldOff className="h-3.5 w-3.5 text-zinc-500" />}
                          Chặn QC HLS {blockedAdSegments > 0 ? `(${blockedAdSegments})` : ''}
                        </span>
                        <span className={`text-[11px] font-extrabold ${hlsAdBlock ? 'text-emerald-400' : 'text-zinc-500'}`}>
                          {hlsAdBlock ? 'Bật' : 'Tắt'}
                        </span>
                      </button>
                    ) : !isAntiSandboxEmbed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setIframeSandbox((v) => !v)}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                        >
                          <span className="inline-flex items-center gap-2">
                            {iframeSandbox ? <Shield className="h-3.5 w-3.5 text-emerald-400" /> : <ShieldOff className="h-3.5 w-3.5 text-zinc-500" />}
                            Chặn mở app
                          </span>
                          <span className={`text-[11px] font-extrabold ${iframeSandbox ? 'text-emerald-400' : 'text-zinc-500'}`}>
                            {iframeSandbox ? 'Bật' : 'Tắt'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setBackendEmbedShield((v) => !v)}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Shield className="h-3.5 w-3.5 text-emerald-400" />
                            Lọc QC Backend
                          </span>
                          <span className={`text-[11px] font-extrabold ${backendEmbedShield ? 'text-emerald-400' : 'text-zinc-500'}`}>
                            {backendEmbedShield ? 'Bật' : 'Tắt'}
                          </span>
                        </button>
                      </>
                    ) : (
                      onOpenAdShield && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreOptions(false)
                            onOpenAdShield()
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-semibold text-emerald-300 transition hover:bg-emerald-500/15"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Shield className="h-3.5 w-3.5" />
                            Chặn QC bằng DNS
                          </span>
                          <span className="text-[11px]">Mở →</span>
                        </button>
                      )
                    )}

                    {mode === 'embed' && hasZeroAdHlsServer && onSwitchToZeroAdHls && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreOptions(false)
                          onSwitchToZeroAdHls()
                        }}
                        className="flex w-full items-center justify-between rounded-xl bg-emerald-500/15 px-3 py-2 text-left font-bold text-emerald-300 transition hover:bg-emerald-400 hover:text-[#06140f]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Shield className="h-3.5 w-3.5" />
                          Chuyển nguồn 0% QC
                        </span>
                        <span className="text-[11px]">→</span>
                      </button>
                    )}
                  </>
                )

                const isMobileSheet = window.matchMedia('(max-width: 639px)').matches
                if (isMobileSheet) {
                  return createPortal(
                    <div
                      onClick={() => setShowMoreOptions(false)}
                      className="backdrop-enter fixed inset-0 z-[120] flex items-end justify-center bg-black/65 backdrop-blur-xs"
                    >
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="modal-enter max-h-[82svh] w-full space-y-2 overflow-y-auto rounded-t-[32px] border-t border-white/12 bg-[#0e141e]/98 p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-xs text-zinc-100 shadow-[0_-18px_60px_rgba(0,0,0,0.9)] backdrop-blur-xl"
                      >
                        {optionsBody}
                      </div>
                    </div>,
                    document.body,
                  )
                }

                return (
                  <>
                    <div
                      onClick={() => setShowMoreOptions(false)}
                      className="fixed inset-0 z-40"
                    />
                    <div className="modal-enter absolute right-0 bottom-12 z-50 max-h-[70vh] w-76 space-y-1.5 overflow-y-auto rounded-3xl border border-white/12 bg-[#0e141e]/96 p-2.5 text-xs shadow-[0_20px_50px_rgba(0,0,0,0.85)] backdrop-blur-xl">
                      {optionsBody}
                    </div>
                  </>
                )
              })()}
          </div>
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
