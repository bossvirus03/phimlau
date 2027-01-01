'use client'

import { useEffect, useRef } from 'react'

/**
 * Interactive Background-Only Emerald Dot-Grid Reveal (z-0, strictly behind all content).
 * Illuminates the obsidian background dot matrix softly around the mouse cursor
 * using a pure CSS radial mask updated via rAF (0 React re-renders, desktop mouse only).
 */
export function CursorSpotlight() {
  const layerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!window.matchMedia('(pointer: fine)').matches) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const el = layerRef.current
    if (!el) return

    let targetX = -500
    let targetY = -500
    let curX = -500
    let curY = -500
    let visible = false
    let rafId = 0

    const animate = () => {
      curX += (targetX - curX) * 0.16
      curY += (targetY - curY) * 0.16
      el.style.setProperty('--mx', `${curX}px`)
      el.style.setProperty('--my', `${curY}px`)

      if (Math.abs(targetX - curX) > 0.5 || Math.abs(targetY - curY) > 0.5) {
        rafId = window.requestAnimationFrame(animate)
      } else {
        rafId = 0
      }
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      targetX = e.clientX
      targetY = e.clientY
      if (!visible) {
        visible = true
        curX = targetX
        curY = targetY
        el.style.opacity = '1'
      }
      if (!rafId) {
        rafId = window.requestAnimationFrame(animate)
      }
    }

    const onLeave = () => {
      visible = false
      el.style.opacity = '0'
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('mouseleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('mouseleave', onLeave)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      style={{
        opacity: 0,
        backgroundImage: 'radial-gradient(rgba(52, 211, 153, 0.55) 1.25px, transparent 1.25px)',
        backgroundSize: '28px 28px',
        maskImage:
          'radial-gradient(320px circle at var(--mx, -500px) var(--my, -500px), black 0%, transparent 72%)',
        WebkitMaskImage:
          'radial-gradient(320px circle at var(--mx, -500px) var(--my, -500px), black 0%, transparent 72%)',
        transition: 'opacity 0.3s ease',
      }}
      className="pointer-events-none fixed inset-0 z-0 hidden sm:block"
    />
  )
}
