import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Block unsolicited external ad popups from third-party scripts
const nativeOpen = window.open.bind(window)
window.open = ((url?: string | URL, target?: string, features?: string) => {
  const href = typeof url === 'string' ? url : url?.toString() ?? ''
  if (!href || href.startsWith(window.location.origin) || href.startsWith('#')) {
    return nativeOpen(url, target, features)
  }
  return null
}) as typeof window.open

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
