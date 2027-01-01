'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * Zero-rerender 60fps scroll tracker:
 * - Updates the top progress bar directly via DOM ref (0 React re-renders while scrolling).
 * - Only flips `scrolled` boolean when crossing the 30px threshold.
 */
export function useScrollMotion() {
  const [scrolled, setScrolled] = useState(false)
  const progressBarRef = useRef<HTMLDivElement>(null)
  const scrolledRef = useRef(false)

  useEffect(() => {
    let ticking = false
    const update = () => {
      const y = window.scrollY || 0
      const nextScrolled = y > 30
      if (nextScrolled !== scrolledRef.current) {
        scrolledRef.current = nextScrolled
        setScrolled(nextScrolled)
      }

      const bar = progressBarRef.current
      if (bar) {
        const docHeight = document.documentElement.scrollHeight - window.innerHeight
        const pct = docHeight > 0 ? Math.min(1, Math.max(0, y / docHeight)) : 0
        bar.style.transform = `scaleX(${pct})`
      }
      ticking = false
    }

    const onScroll = () => {
      if (!ticking) {
        ticking = true
        window.requestAnimationFrame(update)
      }
    }

    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  return { scrolled, progressBarRef }
}

/**
 * Lightweight IntersectionObserver hook for silky GPU-only scroll reveals.
 */
export function useInViewReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true)
            observer.disconnect()
            break
          }
        }
      },
      { rootMargin: '40px 0px -10px 0px', threshold: 0.01 },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return { ref, visible }
}
