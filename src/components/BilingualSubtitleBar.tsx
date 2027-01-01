'use client'

import { useEffect, useRef, useState } from 'react'

export interface SubtitleCue {
  start: number
  end: number
  text: string
}

export type SubtitleMode = 'off' | 'bilingual'

export interface SubtitleStyle {
  scale: number // 0.7 - 1.6
  bottomPct: number // 5 - 35 (% from bottom)
  viColor: string
  enColor: string
  bgOpacity: number // 0 - 0.9
  enOffsetSec: number // -5 to +5 fine-tune English sync
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  scale: 1,
  bottomPct: 15,
  viColor: '#ffffff',
  enColor: '#a7f3d0',
  bgOpacity: 0.72,
  enOffsetSec: 0,
}

const SUB_STYLE_KEY = 'omnimovive:sub-style:v1'

export function getSubtitleStyle(): SubtitleStyle {
  if (typeof window === 'undefined') return DEFAULT_SUBTITLE_STYLE
  try {
    const raw = window.localStorage.getItem(SUB_STYLE_KEY)
    if (!raw) return DEFAULT_SUBTITLE_STYLE
    const parsed = JSON.parse(raw) as Partial<SubtitleStyle>
    return {
      scale: typeof parsed.scale === 'number' ? Math.min(1.6, Math.max(0.7, parsed.scale)) : 1,
      bottomPct:
        typeof parsed.bottomPct === 'number'
          ? Math.min(35, Math.max(5, parsed.bottomPct))
          : 15,
      viColor: typeof parsed.viColor === 'string' ? parsed.viColor : '#ffffff',
      enColor: typeof parsed.enColor === 'string' ? parsed.enColor : '#a7f3d0',
      bgOpacity:
        typeof parsed.bgOpacity === 'number'
          ? Math.min(0.9, Math.max(0, parsed.bgOpacity))
          : 0.72,
      enOffsetSec:
        typeof parsed.enOffsetSec === 'number'
          ? Math.min(5, Math.max(-5, parsed.enOffsetSec))
          : 0,
    }
  } catch {
    return DEFAULT_SUBTITLE_STYLE
  }
}

export function saveSubtitleStyle(style: SubtitleStyle): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SUB_STYLE_KEY, JSON.stringify(style))
  } catch {
    // Ignore
  }
}

export function findActiveCueObj(cues: SubtitleCue[], timeSec: number): SubtitleCue | null {
  if (cues.length === 0) return null
  let lo = 0
  let hi = cues.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = cues[mid]
    if (timeSec < c.start) {
      hi = mid - 1
    } else if (timeSec > c.end) {
      lo = mid + 1
    } else {
      return c
    }
  }
  return null
}

/**
 * Finds the English cue that best matches the active Vietnamese cue (by overlap or nearest midpoint
 * within +-1.4s) so both lines appear and disappear at the exact same moment!
 */
export function findPairedCueText(
  cues: SubtitleCue[],
  primary: SubtitleCue,
  offsetSec = 0,
): string | null {
  if (cues.length === 0) return null
  const pStart = primary.start + offsetSec
  const pEnd = primary.end + offsetSec
  const pMid = (pStart + pEnd) / 2

  // Binary search near pMid
  let lo = 0
  let hi = cues.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].end < pStart - 1.5) lo = mid + 1
    else hi = mid
  }

  let bestCue: SubtitleCue | null = null
  let bestScore = -Infinity

  for (let i = Math.max(0, lo - 2); i < Math.min(cues.length, lo + 6); i += 1) {
    const c = cues[i]
    const overlap = Math.min(pEnd, c.end) - Math.max(pStart, c.start)
    const midDist = Math.abs((c.start + c.end) / 2 - pMid)
    if (overlap > 0) {
      const score = 10 + overlap - midDist * 0.25
      if (score > bestScore) {
        bestScore = score
        bestCue = c
      }
    } else if (midDist <= 1.4) {
      const score = 2 - midDist
      if (score > bestScore) {
        bestScore = score
        bestCue = c
      }
    }
  }

  return bestCue?.text ?? null
}

export function useBilingualSubtitles(params: {
  imdbId?: string
  isTv?: boolean
  season?: number
  episodeNumber?: number
  enabled: boolean
}) {
  const { imdbId, isTv = false, season = 1, episodeNumber = 1, enabled } = params
  const [viCues, setViCues] = useState<SubtitleCue[]>([])
  const [enCues, setEnCues] = useState<SubtitleCue[]>([])
  const [loading, setLoading] = useState(false)
  const [loadedKey, setLoadedKey] = useState<string>('')

  const key = imdbId ? `${imdbId}-${isTv ? 1 : 0}-${season}-${episodeNumber}` : ''

  useEffect(() => {
    if (!enabled || !imdbId || loadedKey === key) return
    let cancelled = false
    setLoading(true)

    const url = `/api/subtitles?imdbId=${encodeURIComponent(imdbId)}&isTv=${isTv ? '1' : '0'}&season=${season}&episode=${episodeNumber}`
    fetch(url)
      .then((r) => (r.ok ? r.json() : { vi: [], en: [] }))
      .then((data: { vi?: SubtitleCue[]; en?: SubtitleCue[] }) => {
        if (cancelled) return
        setViCues(Array.isArray(data.vi) ? data.vi : [])
        setEnCues(Array.isArray(data.en) ? data.en : [])
        setLoadedKey(key)
      })
      .catch(() => {
        if (!cancelled) {
          setViCues([])
          setEnCues([])
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [enabled, imdbId, isTv, season, episodeNumber, key, loadedKey])

  return { viCues, enCues, loading, hasAny: viCues.length > 0 || enCues.length > 0 }
}

interface BilingualOverlayProps {
  mode: SubtitleMode
  currentTime: number
  offsetSec: number
  viCues: SubtitleCue[]
  enCues: SubtitleCue[]
  styleConfig?: SubtitleStyle
  loading?: boolean
  isFullscreen?: boolean
}

function clampNum(min: number, val: number, max: number): number {
  return Math.min(max, Math.max(min, val))
}

export function BilingualVideoOverlay({
  mode,
  currentTime,
  offsetSec,
  viCues,
  enCues,
  styleConfig = DEFAULT_SUBTITLE_STYLE,
  loading = false,
  isFullscreen = false,
}: BilingualOverlayProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  useEffect(() => {
    if (mode === 'off') return
    const el = stageRef.current
    if (!el) return

    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      setStageSize((prev) =>
        Math.abs(prev.w - rect.width) > 1 || Math.abs(prev.h - rect.height) > 1
          ? { w: rect.width, h: rect.height }
          : prev,
      )
    }

    updateSize()

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize)
      ro.observe(el)
      return () => ro.disconnect()
    }

    window.addEventListener('resize', updateSize)
    return () => window.removeEventListener('resize', updateSize)
  }, [mode, isFullscreen])

  if (mode === 'off') return null
  const t = currentTime + offsetSec
  const activeVi = findActiveCueObj(viCues, t)
  const viText = activeVi?.text ?? null
  // Lock English line to the active Vietnamese cue so both lines appear & vanish in perfect sync!
  const enText = activeVi
    ? findPairedCueText(enCues, activeVi, styleConfig.enOffsetSec)
    : viCues.length === 0
      ? (findActiveCueObj(enCues, t + styleConfig.enOffsetSec)?.text ?? null)
      : null

  const w = stageSize.w
  const h = stageSize.h
  const hasMeasured = w > 0 && h > 0
  const isCompactMobile = hasMeasured ? w < 640 && !isFullscreen : false
  const isMobileFullscreen = hasMeasured ? isFullscreen && Math.min(w, h) < 520 : false

  // Smart auto-shrink when a subtitle block is unusually long on mobile screens
  const maxLineLen = Math.max(viText?.length ?? 0, enText?.length ?? 0)
  const totalLines =
    (viText ? viText.split('\n').length : 0) + (enText ? enText.split('\n').length : 0)
  const mobileLengthFactor =
    (isCompactMobile || isMobileFullscreen) && (maxLineLen > 52 || totalLines >= 3)
      ? maxLineLen > 80 || totalLines >= 4
        ? 0.84
        : 0.91
      : 1

  let viFontSize: string
  let enFontSize: string

  if (hasMeasured) {
    let viBase: number
    let enBase: number

    if (isCompactMobile) {
      // Mobile portrait inline (e.g. 360-430px wide, ~200-240px tall)
      viBase = clampNum(10.5, Math.min(w * 0.031, h * 0.056), 13.5)
      enBase = clampNum(9.2, Math.min(w * 0.025, h * 0.046), 11.5)
    } else if (isMobileFullscreen) {
      // Mobile landscape or fullscreen (e.g. 844x390)
      viBase = clampNum(13, h * 0.043, 19)
      enBase = clampNum(11, h * 0.035, 15.5)
    } else if (isFullscreen) {
      // Tablet / Desktop fullscreen
      viBase = clampNum(17, h * 0.031, 28)
      enBase = clampNum(14, h * 0.025, 22)
    } else {
      // Tablet / Desktop inline
      viBase = clampNum(13.5, h * 0.034, 19)
      enBase = clampNum(11.5, h * 0.027, 15.5)
    }

    const viCap = isCompactMobile ? 17.5 : isMobileFullscreen ? 24 : 42
    const enCap = isCompactMobile ? 14.5 : isMobileFullscreen ? 20 : 34

    const finalVi = clampNum(9.5, viBase * styleConfig.scale * mobileLengthFactor, viCap)
    const finalEn = clampNum(8.5, enBase * styleConfig.scale * mobileLengthFactor, enCap)

    viFontSize = `${finalVi.toFixed(2)}px`
    enFontSize = `${finalEn.toFixed(2)}px`
  } else {
    viFontSize = isFullscreen
      ? `calc(clamp(14px, 2.8vw, 26px) * ${styleConfig.scale})`
      : `calc(clamp(11px, 3vw, 17px) * ${styleConfig.scale})`
    enFontSize = isFullscreen
      ? `calc(clamp(11.5px, 2.2vw, 21px) * ${styleConfig.scale})`
      : `calc(clamp(9.5px, 2.5vw, 14px) * ${styleConfig.scale})`
  }

  return (
    <div ref={stageRef} className="pointer-events-none absolute inset-0 z-20">
      {!viText && !enText ? (
        loading ? (
          <div
            style={{ bottom: `${styleConfig.bottomPct}%` }}
            className="absolute inset-x-3 flex justify-center sm:inset-x-4"
          >
            <span className="rounded-full bg-black/70 px-3 py-1 text-[10px] font-semibold text-emerald-300 backdrop-blur-xs sm:text-[11px]">
              Đang tải phụ đề song ngữ Việt + Anh...
            </span>
          </div>
        ) : null
      ) : (
        <div
          style={{
            bottom: `${styleConfig.bottomPct}%`,
          }}
          className={`absolute flex flex-col items-center text-center ${
            isCompactMobile ? 'inset-x-1.5' : 'inset-x-3 sm:inset-x-4'
          }`}
        >
          <div
            style={{
              backgroundColor: `rgba(0, 0, 0, ${styleConfig.bgOpacity})`,
            }}
            className={`flex w-fit flex-col items-center ${
              isCompactMobile
                ? 'max-w-[96%] gap-0.5 rounded-xl px-2.5 py-1'
                : 'max-w-[92%] gap-1 rounded-2xl px-4 py-1.5 sm:px-5 sm:py-2'
            }`}
          >
            {viText && (
              <p
                style={{ color: styleConfig.viColor, fontSize: viFontSize }}
                className="whitespace-pre-line font-extrabold leading-[1.28] drop-shadow-[0_2px_6px_rgba(0,0,0,0.98)]"
              >
                {viText}
              </p>
            )}
            {enText && (
              <p
                style={{ color: styleConfig.enColor, fontSize: enFontSize }}
                className="whitespace-pre-line font-bold leading-[1.28] drop-shadow-[0_2px_6px_rgba(0,0,0,0.98)]"
              >
                {enText}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
