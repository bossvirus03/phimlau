import type { Metadata, Viewport } from 'next'
import { Nunito } from 'next/font/google'
import '../index.css'

const nunito = Nunito({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800', '900'],
  variable: '--font-nunito',
  display: 'swap',
})

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#05070a',
  colorScheme: 'dark',
}

export const metadata: Metadata = {
  title: {
    default: 'Omni Movive — Xem Phim Trực Tuyến Tối Giản, Tốc Độ Cao',
    template: '%s · Omni Movive',
  },
  description:
    'Omni Movive — Xem phim lẻ, phim bộ, hoạt hình HD/4K Vietsub & Thuyết minh siêu mượt. Tích hợp Backend lọc quảng cáo HLS/Embed, tự động chuyển nhanh giữa 8 nguồn phát phim, tìm phim theo diễn viên và lưu tiến độ xem.',
  keywords: [
    'omni movive',
    'xem phim online',
    'phim lẻ',
    'phim bộ',
    'hoạt hình',
    'vietsub',
    'thuyết minh',
    'phim hd',
    'phim 4k',
  ],
  authors: [{ name: 'Omni Movive' }],
  robots: { index: true, follow: true },
  referrer: 'no-referrer',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/favicon.svg',
    apple: '/favicon.svg',
  },
  openGraph: {
    type: 'website',
    locale: 'vi_VN',
    siteName: 'Omni Movive',
    title: 'Omni Movive — Xem Phim Trực Tuyến Tối Giản, Tốc Độ Cao',
    description:
      'Kho phim HD/4K đa nguồn tốc độ cao, tích hợp backend chặn quảng cáo, giao diện tối giản siêu mượt.',
    images: ['/favicon.svg'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Omni Movive — Xem Phim Trực Tuyến Tối Giản, Tốc Độ Cao',
    description:
      'Kho phim HD/4K đa nguồn tốc độ cao, tích hợp backend chặn quảng cáo, giao diện tối giản siêu mượt.',
    images: ['/favicon.svg'],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Omni Movive',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="vi" className={`dark ${nunito.variable}`} suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="bg-[#05070a] font-sans text-zinc-100 antialiased selection:bg-emerald-400/30 selection:text-white"
      >
        {children}
      </body>
    </html>
  )
}
