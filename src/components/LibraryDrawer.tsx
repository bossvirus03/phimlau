'use client'

import { Bookmark, Clock, Play, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import type { FavoriteMovie, WatchProgress } from '../types/movie'

interface LibraryDrawerProps {
  open: boolean
  onClose: () => void
  history: WatchProgress[]
  favorites: FavoriteMovie[]
  onWatch: (providerId: string, slug: string) => void
  onRemoveHistory: (slug: string, providerId: string) => void
  onClearHistory: () => void
  onRemoveFavorite: (movie: FavoriteMovie) => void
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0p'
  const mins = Math.floor(sec / 60)
  if (mins < 60) return `${mins}p`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}g ${m}p` : `${h}g`
}

export function LibraryDrawer({
  open,
  onClose,
  history,
  favorites,
  onWatch,
  onRemoveHistory,
  onClearHistory,
  onRemoveFavorite,
}: LibraryDrawerProps) {
  const [tab, setTab] = useState<'history' | 'favorites'>('history')

  if (!open) return null

  return (
    <div
      onClick={onClose}
      className="backdrop-enter fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-enter flex max-h-[85svh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-emerald-400/20 bg-[#10141c]/95 pb-[env(safe-area-inset-bottom)] text-zinc-100 shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_40px_rgba(16,185,129,0.1)] backdrop-blur-2xl sm:rounded-3xl"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/20 sm:hidden" />
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition ${
                tab === 'history'
                  ? 'bg-emerald-400 text-[#06140f]'
                  : 'bg-[#252938] text-slate-300 hover:bg-white/15 hover:text-white'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Đang xem dở ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('favorites')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition ${
                tab === 'favorites'
                  ? 'bg-emerald-400 text-[#06140f]'
                  : 'bg-[#252938] text-slate-300 hover:bg-white/15 hover:text-white'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              Đã lưu ({favorites.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {tab === 'history' && history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="rounded-full bg-[#252938] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-rose-500/20 hover:text-rose-300"
              >
                Xóa tất cả
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="rounded-full p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'history' ? (
            history.length === 0 ? (
              <div className="py-16 text-center text-sm text-zinc-500">
                Chưa có phim đang xem dở. Khi bạn mở xem bất kỳ phim nào, tiến độ sẽ tự động lưu tại đây.
              </div>
            ) : (
              <div className="space-y-2.5">
                {history.map((item) => {
                  const pct =
                    item.duration > 0
                      ? Math.min(100, Math.max(2, Math.round((item.currentTime / item.duration) * 100)))
                      : 5
                  return (
                    <div
                      key={`${item.providerId}-${item.slug}`}
                      className="group flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#252938] p-2.5 transition hover:border-white/20"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose()
                          onWatch(item.providerId, item.slug)
                        }}
                        className="relative h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-zinc-200"
                      >
                        <img
                          src={item.thumbUrl || item.posterUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition group-hover:opacity-100">
                          <Play className="h-4 w-4 fill-white text-white" />
                        </div>
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-black/25">
                          <div className="h-full bg-emerald-400" style={{ width: `${pct}%` }} />
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onClose()
                          onWatch(item.providerId, item.slug)
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-bold text-white">{item.name}</p>
                        <p className="mt-0.5 truncate text-xs text-slate-400">
                          {item.episodeName}
                          {item.serverName ? ` · ${item.serverName}` : ''}
                        </p>
                        <p className="mt-1 text-xs font-semibold text-emerald-400">
                          Đã xem {formatDuration(item.currentTime)} / {formatDuration(item.duration)} ({pct}%)
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemoveHistory(item.slug, item.providerId)}
                        title="Xóa khỏi lịch sử"
                        className="rounded-full p-2 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          ) : favorites.length === 0 ? (
            <div className="py-16 text-center text-sm text-zinc-500">
              Bạn chưa lưu phim nào. Bấm nút <strong>Lưu phim</strong> trong trang xem phim để thêm vào tủ phim yêu thích.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {favorites.map((fav) => (
                <div
                  key={`${fav.providerId}-${fav.slug}`}
                  className="group flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-[#252938] p-2.5 transition hover:border-white/20"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onWatch(fav.providerId, fav.slug)
                    }}
                    className="h-16 w-12 shrink-0 overflow-hidden rounded-xl bg-zinc-200"
                  >
                    <img
                      src={fav.posterUrl}
                      alt={fav.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onWatch(fav.providerId, fav.slug)
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-sm font-bold text-white">{fav.name}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-400">
                      {fav.year} {fav.episodeCurrent ? `· ${fav.episodeCurrent}` : ''}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveFavorite(fav)}
                    title="Bỏ lưu"
                    className="rounded-full p-2 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
