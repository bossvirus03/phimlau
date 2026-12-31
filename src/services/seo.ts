export const DEFAULT_META = {
  title: 'Omni Movive — Xem Phim Trực Tuyến Tối Giản, Tốc Độ Cao',
  description:
    'Omni Movive — Xem phim lẻ, phim bộ, hoạt hình HD/4K Vietsub & Thuyết minh siêu mượt. Tự động dò tìm & chuyển nhanh giữa 8 nguồn phát phim, hỗ trợ tìm theo diễn viên và lưu tiến độ xem.',
  image: '/favicon.svg',
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

export function updatePageMeta(meta: {
  title?: string
  description?: string
  image?: string
  type?: 'website' | 'video.movie' | 'video.tv_show'
}): void {
  if (typeof document === 'undefined') return
  const title = meta.title ? `${meta.title} — Omni Movive` : DEFAULT_META.title
  const description = meta.description?.trim() || DEFAULT_META.description
  const image = meta.image || DEFAULT_META.image
  const type = meta.type || 'website'

  document.title = title
  upsertMeta('name', 'description', description)
  upsertMeta('property', 'og:type', type)
  upsertMeta('property', 'og:title', title)
  upsertMeta('property', 'og:description', description)
  upsertMeta('property', 'og:image', image)
  upsertMeta('name', 'twitter:title', title)
  upsertMeta('name', 'twitter:description', description)
  upsertMeta('name', 'twitter:image', image)
}
