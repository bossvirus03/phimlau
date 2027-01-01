import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Block unsolicited external ad popups & mobile app-redirect schemes from third-party scripts
const BLOCKED_SCHEMES = /^(intent|market|itms-apps|itms-appss|shopee|lazada|tiktok|snssdk|fb|tg|whatsapp|tel|sms):/i

const nativeOpen = window.open.bind(window)
window.open = ((url?: string | URL, target?: string, features?: string) => {
  const href = typeof url === 'string' ? url : url?.toString() ?? ''
  if (!href || href.startsWith(window.location.origin) || href.startsWith('#')) {
    return nativeOpen(url, target, features)
  }
  return null
}) as typeof window.open

document.addEventListener(
  'click',
  (e) => {
    const anchor = (e.target as HTMLElement | null)?.closest?.('a')
    if (!anchor) return
    const href = anchor.getAttribute('href') ?? ''
    if (BLOCKED_SCHEMES.test(href)) {
      e.preventDefault()
      e.stopPropagation()
    }
  },
  true,
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
